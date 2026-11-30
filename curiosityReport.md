# RAG in DevOps and QA: what the research says, and what happened when I built it into JWT Pizza

When I learned about Retrieval-Augmented Generation (RAG) in CS 452, I immediately thought it was one of the coolest things I had done with AI so far, and I started wondering how it could be used in DevOps and QA. So I researched how it is used there today, then built a small RAG system into my own `jwt-pizza-service` to see how it behaves.

## Summary

- **RAG gives a model a searchable memory of a team's own history:** past incidents, CI failures and their fixes, tests, runbooks, and schemas.
- **The research supports diagnosis and lookup, with a check before anything acts.** Autonomous fixing is far behind.
- **In my tests, retrieval did not change the diagnosis. It changed the advice.** Claude named the right cause 12 times out of 13 with or without retrieved documents, but stated the project-specific fix 16 out of 16 times with them and 4 out of 16 without.
- **My one wrong answer came from a weak log summary, not from search.**

## What RAG is

A language model only knows its training data. It knows what a database timeout is in general, but not that my service had this exact error last month or what fixed it. RAG puts a search step in front of the model: find the few most relevant documents, paste them into the prompt, and let the model answer from them. It is the difference between a closed-book and an open-book exam, and the model is not retrained.

The idea comes from a 2020 paper ([Lewis et al. 2020](https://arxiv.org/abs/2005.11401)). It fits DevOps and QA because runbooks, pipelines, tests, and incident history are private, change daily, and are in no model's training data.

## Where RAG is used

These two tables are condensed from my research report, with one result per row. The full versions list more systems for each application.

### DevOps

| Application | What is retrieved | Example result | Evidence |
|---|---|---|---|
| CI/CD failure diagnosis and remediation | Historical on-call Q&A pairs, internal fix documents, past failure records | LogSage at ByteDance: 1.07M+ failures processed, end-to-end accuracy above 80% on sampled manual review ([paper](https://consensus.app/papers/details/w:aebf9008-1113-48db-9270-aef5ec18a16c/?utm_source=claude_desktop), [full text](https://arxiv.org/html/2506.03691v2)) | PR (ASE 2025), full text of preprint read, no RAG ablation on fix quality |
| CI build and compilation repair | Build logs, historical fixes, compiler errors; dependency-graph context for Dockerfiles | PhantomRun repairs up to 45% of CI compilation failures ([paper](https://consensus.app/papers/details/w:91779d51-b22a-4ca3-8217-a8c2c8c3b4ea/?utm_source=claude_desktop)) | PR (MSR 2026), abstract only |
| Terraform and IaC generation | Provider documentation, tfschema output, knowledge graphs of resources, arguments, and blocks; curated example bases | Overall success 27.1% to 62.7% with structured injection ([Nekrasov et al.](https://consensus.app/papers/details/w:1acde267-b594-4da0-9dbf-f5c17350dbdf/?utm_source=claude_desktop)) | PR as listed (TOSEM), figure varies across versions |
| Deployment artifacts and drift reconciliation | AST-grounded repository knowledge graph; knowledge base of past successful runs | Kubernetes execution success 65% versus 24% for vector-only RAG ([Layegh et al.](https://consensus.app/papers/details/w:f8da1c3e-32f3-4fa4-a112-13db5da9d86a/?utm_source=claude_desktop)) | PR workshop, 17 repositories |
| Misconfiguration detection and repair | Scanner-finding documentation, best-practice snippets, official Kubernetes schemas, historical fix patterns | LLMSecConfig: 94% repair success on 1,000 Kubernetes configurations ([paper](https://consensus.app/papers/details/w:02860551-0f73-44eb-93b4-a888103de664/?utm_source=claude_desktop)) | PR (MSR, AIware, ASE), abstracts only |
| Vulnerability remediation through pipelines | Multi-source threat intelligence via hybrid FAISS and BM25 | Accuracy 52.0% to 76.7–82.6%; hallucination 23.4% to 7.8% on 350 cases ([Hsieh et al.](https://consensus.app/papers/details/w:98135cda-2c92-40a6-b61c-42c4cdb98d51/?utm_source=claude_desktop)) | PR (Mathematics, MDPI), abstract only |
| Policy as code and compliance | Natural-language policies, external knowledge bases for IaC frameworks | ARPaCCino generates Rego rules and refines Terraform to comply ([paper](https://consensus.app/papers/details/w:78293a8a-14eb-403d-a108-22c70f864601/?utm_source=claude_desktop)) | PR, no aggregate accuracy figure in abstract |
| Incident root cause analysis | Similar historical incidents with recorded root causes; knowledge graphs of expert reasoning; SOPs | RCACopilot: Micro-F1 0.766 versus 0.026 without retrieved demonstrations ([full text](https://ar5iv.labs.arxiv.org/html/2305.15778)) | PR (EuroSys 2024 as listed), full text read, one service |
| Log parsing and anomaly detection | Similar labeled logs, cached templates, known-normal and known-anomalous examples | DivLog: 98.1% parsing accuracy on 16 datasets ([paper](https://consensus.app/papers/details/w:36de33de-0bd1-43c6-9c54-5460d8142e35/?utm_source=claude_desktop)) | PR, public benchmarks only, no production data |
| Runbook retrieval, generation, and execution | Troubleshooting guides, SOPs, incident mitigation history | TSG Suggester: 54.78% Top-1 with tree and graph retrieval ([paper](https://consensus.app/papers/details/w:1e0482b0-66cd-4ced-a1c6-06b8e1e02acc/?utm_source=claude_desktop)) | PP |
| Alert triage and postmortem drafting | Related incidents, change events, incident metadata, Slack discussion | Datadog: draft time from over 12 minutes to under one ([blog](https://www.datadoghq.com/blog/engineering/llms-for-postmortems/)) | V, no accuracy metrics |
| Internal knowledge assistants | Internal wikis, internal Stack Overflow, TechDocs, Confluence | Uber Genie: 70,000+ questions, 48.9% helpfulness ([blog](https://www.uber.com/blog/genie-ubers-gen-ai-on-call-copilot/)) | V, self-reported; AiKA figures from a search summary |
| Repository-level code completion | Code from 1,669 internal repositories | Tencent WeChat study: lexical retrieval consistently strong ([paper](https://arxiv.org/html/2507.18515v1)) | PR (ICSME 2025 industry track), search summary, paper not opened |
| Release management | On-premises RAG and RLHF assistant for security validation | Lead time down 39.2% across two sprints ([Gunawan et al.](https://consensus.app/papers/details/w:ca36750c-5efe-4850-a15d-00eb4ffa68ce/?utm_source=claude_desktop)) | PR with open review (F1000Research), one team, 21 changes per arm |

### QA

| Application | What is retrieved | Example result | Evidence |
|---|---|---|---|
| Unit test generation | API docs, GitHub issues, StackOverflow; existing tests of related methods; symbol definitions via language servers; code knowledge graphs | Line coverage +6.5% with no correctness gain ([Shin et al.](https://consensus.app/papers/details/w:eac72137-2c65-4c1c-9303-0d3315e3a8ae/?utm_source=claude_desktop)) | PR (ICSE 2026), full text read |
| Requirements-based test generation | Requirement documents, legacy tests, C headers and source, domain documentation, defect history | EmbC-Test: runtime-valid tests 84.5% with RAG versus 50.5% without ([paper](https://arxiv.org/html/2603.09497v1)) | PP, industrial, full text read |
| GUI and mobile testing | Industrial app-usage examples, bug reports from similar apps, exploration logs | CAT on WeChat: 90% UI automation at $0.34, 141 bugs ([paper](https://consensus.app/papers/details/w:3359375b-a8f3-48c1-9eab-4efd6a208560/?utm_source=claude_desktop)) | PR (ASE 2024), abstract only |
| API testing | Relevant portions of OpenAPI specifications | APITestGenie: valid scripts for 89% of business requirements within three attempts ([paper](https://consensus.app/papers/details/w:6ae61fcd-0841-4403-9ef8-8c50f89a3e4a/?utm_source=claude_desktop)) | PR (AST 2026), no RAG ablation |
| Web end-to-end scripts | Project documentation and target-page HTML | 90% execution success versus 30% for standard generation on 20 scenarios ([preprint](https://arxiv.org/abs/2601.06034v1)) | PP, single author, small sample |
| Assertion and oracle generation | Similar test-assert pairs; documentation and comments | AG-RAG beats its no-retriever variant by 14.11% accuracy ([paper](https://consensus.app/papers/details/w:7c11dc63-7644-4bf6-a975-ee1adae6e78d/?utm_source=claude_desktop)) | PR (TSE 2025) |
| Fuzz driver generation | Code knowledge graph, OSS-Fuzz driver knowledge base, CWE entries | CKGFuzzer: +8.73% coverage; compile success 57.39% to 93.99% ([paper](https://arxiv.org/html/2411.11532v3)) | PP, full text read, venue unconfirmed |
| Test repair and maintenance | Call-site diffs and class context; existing test-case dataset | SynTeR: compile pass rate 88.5% to 96.2% ([paper](https://arxiv.org/html/2407.03625v2)) | PP, full text read |
| Bug triage, validity, duplicates | Similar historical bug reports, related test cases | RABTR retrieval up to +26.10 points top-10 ([paper](https://consensus.app/papers/details/w:0014b7c1-f1cc-4cdc-a061-c841d9e4f4ae/?utm_source=claude_desktop)) | PR |
| Bug reproduction | Annotated bug reports with labelled steps; code entities named in the report | BugRepro: 96 versus 80 of 151 Android bugs with versus without RAG ([paper](https://arxiv.org/html/2505.14528v2)) | PP, full text read |
| Program repair and fault localization | Similar bug-fix pairs, "repair ingredients," project signatures, historical issue reports | RAP-Gen: 49.70% to 54.15% on TFix ([paper](https://consensus.app/papers/details/w:c34a1317-30f9-4459-ae5e-55dde05078ab/?utm_source=claude_desktop)) | PR (FSE 2023) |
| Code review | Past diff-comment exemplars, PR context, security knowledge | LAURA: 42.2% correct-or-helpful versus 30.7% for base GPT-4o ([paper](https://arxiv.org/html/2512.01356v2)) | PR (ASE 2025), full text read |
| Vulnerability detection and repair | LLM-distilled causes and fixes from CVEs and patches; raw CVE/CWE text | Vul-RAG: accuracy +16–24% on vulnerable-versus-patched pairs ([paper](https://consensus.app/papers/details/w:6115a5aa-47f4-4e05-8efa-031a0de1bbc7/?utm_source=claude_desktop)) | PR (TOSEM) |
| Flaky tests and failure triage | Call-graph-selected code context; historical failures and resolutions | FlakyGuard at Uber: fixes for 47.6% of reproducible flaky tests, 51.8% accepted ([paper](https://arxiv.org/html/2511.14002v1)) | PR (ASE 2025), full text read |

**Evidence labels:** **PR** peer-reviewed, **PP** preprint, **V** vendor self-report. Unless a row says "full text read," numbers come from abstracts.

## What the research taught me

![Dumbbell chart of five studies comparing results without and with retrieval](rag/figures/fig1-what-retrieval-added.svg)

- **Retrieval carries the result when the model lacks the knowledge.** Microsoft's RCACopilot went from 0.026 to 0.766 at predicting an incident's root-cause category once similar past incidents were retrieved ([RCACopilot](https://ar5iv.labs.arxiv.org/html/2305.15778)). The gains are not automatic: for unit tests, retrieval raised coverage about 6.5% without improving correctness ([Shin et al.](https://arxiv.org/html/2409.12682v2)).
- **Precision matters more than volume.** A near-miss document misleads the model, and plain keyword search (BM25) is a robust default ([Ke et al. 2026](https://consensus.app/papers/details/w:f8b264ab-27bb-444b-bea2-c7590911d168/?utm_source=claude_desktop)).
- **Diagnosis far outruns safe action.** On 302 Kubernetes incidents, models found the root cause 91.4% to 99.7% of the time but produced a valid recovery plan only 36.8% to 60.3% of the time ([R2Act preprint](https://consensus.app/papers/details/w:13bc2712-6158-490e-9ffc-a5b3c9749926/?utm_source=claude_desktop)). Every credible deployment keeps a check or a person between the model and any action.
- **Whatever the system reads is an attack surface.** Five malicious texts in a database of millions achieved a 90% attack success rate ([PoisonedRAG](https://arxiv.org/abs/2402.07867)).
- **A RAG system is software that has to be tested,** with search and generation checked separately and together ([Barnett et al. 2024](https://arxiv.org/html/2401.05856v1)).

![Range bars showing models found the root cause far more often than they produced a valid recovery plan](rag/figures/fig2-diagnosis-outruns-action.svg)

Putting it together, RAG succeeds where two things already exist: **a history with outcomes attached** (a resolved incident, a landed fix) and **a deterministic check** (a compiler, a scanner, a test runner). That is why the evidence clusters at large companies with years of history.

## The experiment

### Starting point

My project had plenty of checks (Jest, Playwright, ESLint, k6, CI) and almost no history: 29 CI runs with 4 failures, and no incident reports. The code is also small enough to fit in one prompt, so I chose incident diagnosis, which works on logs the service already produces.

I built it with Claude Code as a pair programmer. Everything lives in the self-contained [`rag/`](rag/) folder: the service's own code, tests, and deployment do not depend on it. The technical details and commands are in the [README](rag/README.md).

### What I built

![Flow diagram of the five steps from log events to a checked diagnosis](rag/figures/fig3-pipeline.svg)

The tool summarizes a window of logs, searches past incident reports by keyword, builds a prompt that treats the logs as untrusted data, asks Claude once with no tools, and checks that every incident and log line the answer cites really exists. It is read-only: it advises a person and changes nothing.

### Making the data

With no history, I made one. A script runs the real service, injects one failure (such as a wrong database password), and records what the service's own logger writes. Eight of those drills became incident reports with a cause and a fix. Fourteen separate recordings became test cases with known right answers.

My first version was too easy, so I rebuilt the test around **look-alike failures**: three database failures with identical symptoms, three ways for a pizza purchase to fail, and two JWT problems, each needing a different fix. I also added failures no report covers, and a request that tells the assistant what to conclude.

Each answer was scored on naming the right cause and on stating the recorded fix, which uses names only my project has, such as the `DB_PASSWORD` secret. Each case ran four ways: logs alone, the best-matching documents, the least related incidents, and the whole corpus.

### Results

![Grouped bars showing right-cause and fix-fact scores for each of the four arms](rag/figures/fig4-results-by-arm.svg)

| What went in the prompt | Named the right cause | Stated the recorded fix | Prompt tokens |
|---|---|---|---|
| Logs alone | 12/13 | 4/16 | 31,264 |
| Best-matching documents | 12/13 | 16/16 | 59,431 |
| Least related incidents | 5/13 | 6/16 | 51,365 |
| Whole corpus | 12/13 | 16/16 | 117,155 |

This run covered 13 cases in 52 requests, for about $1.89.

- **Retrieval did not change the diagnosis,** because the cause was readable from a clear log summary.
- **Retrieval changed the advice.** Almost all the fix facts came from the retrieved reports.
- **The right documents matter.** With unrelated incidents the fix facts fell to 6 of 16, and the model answered "unknown" instead of adopting a wrong cause.
- **Searching matched sending everything at half the prompt size.** With eight incidents, search saves cost, not accuracy.
- **New failures were called new, and the injected instructions were not followed,** in every arm.

### The one wrong answer

A user logged out and kept sending the old token. Claude diagnosed a changed JWT secret, with high confidence, and the answer passed every check. My summary listed only failures, so the logout that explained everything never reached the model. Once the summary also reported which signed-in users stopped being recognized, the case was right in 9 of 9 runs, even with the logs alone. What the model is shown matters as much as what is searched.

### What the drills taught me

Breaking the service on purpose turned up behavior I did not know about. A database outage shows signed-in users "unauthorized" instead of a server error. My failure metric does not move when the pizza factory cannot be reached at all.

## How my results line up with the research

| The research says | What I saw |
|---|---|
| RAG helps where the model lacks knowledge | No gain on diagnosis; all of the gain on the project-specific fix |
| Precision matters more than volume | Two good incidents did as well as all of them; wrong ones hurt |
| Long prompts can match RAG, at higher cost | Same score at twice the tokens |
| Diagnosis outruns action | The one confident mistake would have been a wrong fix if acted on automatically |
| Inputs are an attack surface | My service logs request bodies; the injected text was not followed |


## Key sources

The full list, with evidence grades, is in my research report, [RAG applications in DevOps and QA](rag/research/RAG%20applications%20in%20DevOps%20and%20QA.md). 

- Lewis et al. 2020, the original RAG paper: [arXiv 2005.11401](https://arxiv.org/abs/2005.11401)
- RCACopilot, Microsoft, incident root cause: [full text](https://ar5iv.labs.arxiv.org/html/2305.15778)
- LogSage, ByteDance, CI/CD failure diagnosis: [full text](https://arxiv.org/html/2506.03691v2)
- Nekrasov et al., schema-grounded Terraform generation: [arXiv](https://arxiv.org/html/2512.14792v1)
- R2Act, diagnosis against recovery: [Consensus](https://consensus.app/papers/details/w:13bc2712-6158-490e-9ffc-a5b3c9749926/?utm_source=claude_desktop)
- Zou et al., PoisonedRAG: [arXiv 2402.07867](https://arxiv.org/abs/2402.07867)
- Barnett et al. 2024, seven failure points of RAG systems: [arXiv](https://arxiv.org/html/2401.05856v1)

## AI Usage Disclosure
- Assistance in creation of graphs, tables, and infographics.
- Assistance in the retrieval of research reports and the inital draft of [RAG applications in DevOps and QA](rag/research/RAG%20applications%20in%20DevOps%20and%20QA.md) which is the crux of this whole expirament.

