# Curiosity report: RAG in DevOps and QA

## The topic and why I find it interesting

When I learned about Retrieval-Augmented Generation (RAG) in CS 452, I immediately thought it was one of the coolest things I had done with AI so far, and I started wondering how it could be used in DevOps and QA. So I researched how it is used there today, then built a small RAG system into my `jwt-pizza-service` to see how it behaves.

A language model only knows its training data, not what broke in my service last month or what fixed it. RAG puts a search step in front of the model: find the few most relevant documents, paste them into the prompt, and let the model answer from them ([Lewis et al. 2020](https://arxiv.org/abs/2005.11401)). That fits DevOps and QA because runbooks, tests, and incident history are private, change daily, and are in no model's training data.

## What I did to research it

The research is written up in [RAG applications in DevOps and QA](rag/research/RAG%20applications%20in%20DevOps%20and%20QA.md). It covers how RAG works and is evaluated, CI/CD and infrastructure as code, incident response, test generation, and defect repair and code review.

- **Sources:** peer-reviewed papers, preprints, and engineering blogs from companies running these systems.
- **Grading the evidence:** every claim is labelled peer-reviewed, preprint, or vendor self-report.
- **What I looked for:** studies that switch retrieval off inside one system and measure the difference, and negative results that bound the claims.

## The current state of the art

Two tables cataloging 28 applications, from CI failure diagnosis to flaky-test repair, are in [Where RAG is used today](rag/research/where-rag-is-used.md). Five findings stood out.

![Five studies with and without retrieval](rag/figures/fig1-what-retrieval-added.svg)

- **Retrieval carries the result when the model lacks the knowledge.** Microsoft's RCACopilot went from 0.026 to 0.766 at predicting an incident's root-cause category once similar past incidents were retrieved ([RCACopilot](https://ar5iv.labs.arxiv.org/html/2305.15778)). Gains are not automatic: for unit tests, retrieval raised coverage about 6.5% without improving correctness.
- **Precision matters more than volume.** A near-miss document misleads the model, and plain keyword search (BM25) is a robust default.
- **Diagnosis far outruns safe action.** On 302 Kubernetes incidents, models found the root cause 91.4% to 99.7% of the time but produced a valid recovery plan only 36.8% to 60.3% of the time (R2Act preprint). Every credible deployment keeps a check or a person between the model and any action.
- **Whatever the system reads is an attack surface.** Five malicious texts in a database of millions achieved a 90% attack success rate ([PoisonedRAG](https://arxiv.org/abs/2402.07867)).
- **A RAG system is software that has to be tested,** with search and generation checked separately and together ([Barnett et al. 2024](https://arxiv.org/html/2401.05856v1)).

![Diagnosis versus valid recovery plans](rag/figures/fig2-diagnosis-outruns-action.svg)

So RAG succeeds where two things already exist: **a history with outcomes attached** and **a deterministic check**. That is why the evidence clusters at large companies with years of history.

## The experiment

My project had plenty of checks (Jest, Playwright, ESLint, k6, CI) and almost no history: 29 CI runs with 4 failures, and no incident reports. So I chose incident diagnosis, which works on logs the service already produces, and created the history myself.

I built it with Claude Code as a pair programmer. Everything lives in the self-contained [`rag/`](rag/) folder; the service's code, tests, and deployment do not depend on it.

![The five-step pipeline](rag/figures/fig3-pipeline.svg)

The tool summarizes a window of logs, searches past incident reports by keyword, builds a prompt that treats the logs as untrusted data, asks Claude once with no tools, and checks that every incident and log line the answer cites really exists. It is read-only.

- **Making the data:** a script runs the real service, injects one failure (such as a wrong database password), and records what the service's logger writes. Eight drills became incident reports with a cause and a fix. Fourteen separate recordings became test cases with known right answers.
- **Look-alike failures:** three database failures, three ways for a pizza purchase to fail, and two JWT problems, each with identical symptoms and a different fix. I also added failures no report covers and a request that tells the assistant what to conclude.
- **Scoring:** each answer was scored on naming the right cause and on stating the recorded fix, which uses names only my project has, such as the `DB_PASSWORD` secret. Each case ran four ways.

![Scores for each of the four arms](rag/figures/fig4-results-by-arm.svg)

| What went in the prompt | Named the right cause | Stated the recorded fix | Prompt tokens |
|---|---|---|---|
| Logs alone | 12/13 | 4/16 | 31,264 |
| Best-matching documents | 12/13 | 16/16 | 59,431 |
| Least related incidents | 5/13 | 6/16 | 51,365 |
| Whole corpus | 12/13 | 16/16 | 117,155 |

- **Retrieval did not change the diagnosis,** which was readable from a clear log summary. **It changed the advice:** almost all the fix facts came from the retrieved reports.
- **The right documents matter.** With unrelated incidents the fix facts fell to 6 of 16, and the model answered "unknown" instead of adopting a wrong cause.
- **Searching matched sending everything at half the prompt size.**
- **New failures were called new, and the injected instructions were not followed,** in every arm.

**The one wrong answer.** A user logged out and kept sending the old token. Claude diagnosed a changed JWT secret, with high confidence, and the answer passed every check. My summary listed only failures, so the logout never reached the model. Once the summary also reported which signed-in users stopped being recognized, the case was right in 9 of 9 runs.

## How to reproduce it

There are three levels, each building on the one before. I checked Levels 1 and 2 from a fresh clone of this repository.

### Level 1: run the pipeline on the recorded failures

Needs Git and Node.js 24. No accounts, no database, no cost.

```bash
git clone https://github.com/bwilliams0303/jwt-pizza-service.git
cd jwt-pizza-service/rag
npm install
npm test
npm run eval
npm run diagnose -- --logs eval/cases/db-host-unresolvable.json --dry-run
```

Expected: `npm test` reports 55 passing tests. `npm run eval` lists the 14 cases and reports `recall@1 100%`, meaning search ranked the right past incident first. The last command prints the log summary, the incident ranking with `INC-003` first, and the prompt that would be sent; `--dry-run` stops before the model call.

### Level 2: repeat the Claude results

Needs an Anthropic API key. The full comparison costs about $2.

1. Create a file named `.env` in the repository root containing `ANTHROPIC_API_KEY=` followed by your key.
2. From `rag/`, diagnose one case. It should name `database-credentials-rejected`, cite `INC-005`, and pass its checks.

```bash
npm run diagnose -- --logs eval/cases/db-access-denied.json
```

3. Run the four-way comparison behind the results table: 56 requests (14 cases, 4 arms), printing scores by case and by arm, then the cost.

```bash
npm run eval -- --generate
```

Add `--cases db-timeout --arms none,retrieved` for a subset, or `--runs 3` to repeat. Answers vary between runs, so expect the same pattern, not identical numbers.

### Level 3: stage a failure yourself

Needs Docker, `curl`, and `jq`.

1. From the repository root, install the service's dependencies with `npm ci`.
2. Add four lines to `.env`: `MYSQL_ROOT_PASSWORD` and `DB_PASSWORD` with the same value, and `JWT_SECRET` and `FACTORY_API_KEY` with any text (the factory is never called).
3. Start MySQL with `npm run db:up`.
4. Seed the database: run `npm start`, run `bash scripts/generateData.sh http://localhost:3000` in a second terminal, then stop the service. Ignore Grafana errors in its output.
5. Break the service and record what it logs. It prints the events recorded and `recovered after restore: true`. With no arguments it lists the 14 failures it can inject.

```bash
node rag/eval/capture.js db-access-denied my-case.json 4
```

6. Diagnose your recording with `cd rag && npm run diagnose -- --logs ../my-case.json`.

To add a new kind of failure, follow "Adding a failure, start to finish" in the [README](rag/README.md).

## What I learned

- **RAG's value depends on what the model is missing.** It added nothing to diagnosis, which the logs already showed, and nearly everything to the fix, which only my project's history holds. That matches the research.
- **What the model is shown matters as much as what is searched.** My one failure was fixed by improving the log summary; retrieval could not have fixed it.
- **The checks do not catch a confident wrong answer,** so a person has to stay between the tool and any action.
- **Staging failures taught me about my own service.** A database outage shows signed-in users "unauthorized" instead of a server error, and my failure metric misses a factory that cannot be reached.
- **You can test RAG without years of data** by causing failures on purpose, since then the right answer is known.

## AI Usage Disclosure
- Assistance in creation of graphs, tables, and infographics.
- Assistance in the retrieval of research reports and the inital draft of [RAG applications in DevOps and QA](rag/research/RAG%20applications%20in%20DevOps%20and%20QA.md) which is the crux of this whole expirament.
