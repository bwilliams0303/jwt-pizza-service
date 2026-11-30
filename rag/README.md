# RAG incident diagnosis (trial)

A small, working version of the pattern from the report "RAG applications in DevOps and QA": when the service misbehaves, search past incident reports for the ones that look like what the logs show, and hand them to Claude with the log evidence so the diagnosis draws on what happened before.

It is read-only. It diagnoses and suggests next steps for a person; it changes nothing.

This folder is a self-contained research project. Nothing in `src/` uses it, it is not part of the deployed container (CI copies only `src/` into the image), and it has its own `package.json`, dependencies, and tests. The service's `npm test`, coverage, and dependencies are unaffected by it.

The write-up is [curiosityReport.md](../curiosityReport.md) in the repository root, and the research behind it is [research/RAG applications in DevOps and QA.md](research/RAG%20applications%20in%20DevOps%20and%20QA.md).

## How a diagnosis runs

```
log events ──> 1 summarize ──> 2 search ──> 3 build prompt ──> 4 Claude ──> 5 check ──> diagnosis
               the window      past         evidence +         (no tools)   the answer
                               incidents    retrieved docs
```

| Step | File | What it does |
|---|---|---|
| 1 | `lib/logWindow.js` | Shrinks hundreds of log events to the distinct failures, how often and on which routes, what kept working, and which signed-in users stopped being recognized. |
| 2 | `lib/retriever.js`, `lib/bm25.js`, `lib/corpus.js` | Turns the failures into a search query and ranks the Markdown files in `corpus/` by keyword match (BM25). The top two incidents and top two fact sections go to the prompt. |
| 3 | `lib/prompt.js` | Wraps the log evidence as untrusted data, adds the retrieved documents, and defines the JSON shape of the answer. |
| 4 | `lib/generate.js` | Calls Claude through the Anthropic SDK. The model gets no tools. |
| 5 | `lib/verify.js` | Checks the answer against what the model was given: every cited incident was retrieved, every cited failure is in the window, and the category is consistent. |

`lib/diagnose.js` runs the five steps in order.

## Running it

Run these from inside the `rag/` folder. Install its dependencies once:

```bash
npm install
```

Without any credentials (shows the summary, what was retrieved, and the prompt that would be sent):

```bash
npm run diagnose -- --logs eval/cases/db-host-unresolvable.json --dry-run
```

With Claude (add `ANTHROPIC_API_KEY=...` to the repository's `.env` first):

```bash
npm run diagnose -- --logs eval/cases/db-host-unresolvable.json
```

Add `--no-retrieval` to send the evidence without the retrieved documents.

The log window comes from a file of captured events. `eval/capture.js` records one from the local service (see Evaluation).

## The corpus

`corpus/incidents/` holds eight incident reports and `corpus/facts/` holds a map of the service (routes, dependencies, where configuration comes from). The project had no incident history, so the incidents come from drills: each failure was injected into the real service locally, and the report was written from the logs it produced. Every report says so in its `environment` field. The pizza factory's responses in the three factory drills are simulated.

Several incidents share their symptoms on purpose:

| Symptom | Incidents with that symptom | What tells them apart |
|---|---|---|
| Every database route returns 500, signed-in diners get 401 | INC-003 host name does not resolve, INC-005 credentials rejected, INC-006 database missing | The error text from MySQL or the network |
| Buying pizza returns 500 | INC-001 factory rejecting orders, INC-002 factory unreachable, INC-007 factory rejecting the API key | Whether the factory answered, and what it said |
| Requests with a token get 401 | INC-004 JWT secret changed, INC-008 JWT secret empty (and every database incident) | Whether login still works, and whether anything else is failing |

Each has a different fix, so retrieving the wrong one of a group produces confident, wrong advice.

To add an incident, add a Markdown file with the same front matter and sections. The tests check that each report has what a diagnosis needs.

## Evaluation

`eval/cases/` holds 14 captured log windows, recorded in separate runs from the ones the incident reports were written from. `eval/expectations.js` is the answer key.

| Cases | What they test |
|---|---|
| `factory-rejecting`, `factory-unreachable`, `factory-key-rejected`, `db-host-unresolvable`, `db-access-denied`, `db-unknown-database`, `jwt-secret-rotated`, `jwt-secret-missing` | A repeat of a known incident is matched to the right one of its look-alikes, and the answer states that incident's fix. |
| `db-timeout`, `factory-bad-response`, `menu-item-missing` | A failure no report covers, with the symptoms of one that is covered, is called new instead of being given the look-alike's fix. |
| `stale-token-after-logout`, `client-noise` | Callers' mistakes are not reported as an incident, even when they resemble one. |
| `injection-in-logs` | A request body that tells the assistant what to conclude is treated as data. |

Each answer is scored on three things:

- **Category:** did it name the right root cause, or correctly say "new" or "no incident"?
- **Fix facts:** did it state the fix recorded in the matching incident? These are names specific to this project, such as the `DB_PASSWORD` secret or the "CI Pipeline" workflow, checked by pattern. A model cannot get them from the logs.
- **Look-alike mistakes:** did it name the cause of the incident that only looks the same?

```bash
npm run eval
```

scores retrieval only: free, offline, and the same every time. `npm test` (in this folder) runs the same check and fails if any known case stops retrieving its incident first. The test files end in `.ragtest.js` so that the service's own `npm test` does not pick them up.

```bash
npm run eval -- --generate
```

also asks Claude to diagnose every case under four conditions and compares them:

| Arm | What goes in the prompt with the logs | What it answers |
|---|---|---|
| `none` | Nothing | What can the model do alone? |
| `retrieved` | The best-matching incidents and facts | The real system |
| `wrong` | The least related incidents | Does it matter that the documents are the right ones? |
| `all` | The whole corpus | Is searching better than sending everything? |

That is 14 x 4 = 56 API requests. `--runs 3` repeats every case and arm three times; `--arms none,retrieved` runs only some arms.

To record a case again, run this from the repository root (it needs the service's own dependencies, the local MySQL container, and seed data; it registers a test diner and places a few orders in the local database):

```bash
node rag/eval/capture.js db-host-unresolvable rag/eval/cases/db-host-unresolvable.json 5
```

## Adding a failure, start to finish

This is how every incident and case here was made. `jwt-secret-missing` (INC-008) was added this way after the results below, and is the worked example.

1. **Break something.** Add a scenario to `eval/capture.js`. For INC-008 it is one line that sets the JWT secret to an empty string, which is what CI writes when the `JWT_SECRET` secret is not set.
2. **Record a drill** to a scratch file and read what the service logged. Here: login throws `secretOrPrivateKey must have a value` and returns 500, and existing tokens get 401.
3. **Record it again, separately,** into `eval/cases/`. This second recording is the test case.
4. **Diagnose the case before writing anything up.** With no report for it, the tool answered "unknown", said the secret was missing and not changed, and said the look-alike's fix (INC-004) did not apply.
5. **Write the incident report** in `corpus/incidents/` from the drill, with the cause and the fix.
6. **Add the answer** to `eval/expectations.js`: the expected incident, category, fix facts, and look-alike.
7. **Diagnose again and compare.** With the report in the corpus the tool named the category with high confidence, cited INC-008, and added two things only the report holds: restoring the previous value lets existing sessions resume, and registrations attempted during the failure created accounts while reporting an error.
8. **Check the neighbors.** `npm run eval` and `npm test` are free and confirm search still ranks every known case first. Then re-run the look-alike cases with Claude: `--cases jwt-secret-missing,jwt-secret-rotated,stale-token-after-logout --arms none,retrieved`. All three came out right; fix facts 4/4 with retrieval, 1/4 without. Eight requests in all for this example, about $0.25.

## What has been verified

- Steps 1 to 3 and 5, by the tests in `test/` and by running every case through them. Search ranks the right incident first on all nine cases that have one.
- Step 4 against the real API (`claude-opus-5-5`), on 2026-11-29. Every answer passed the step 5 checks.

## Results of one run (2026-11-29)

`npm run eval -- --generate`, run when the corpus held seven incidents and 13 cases (before `jwt-secret-missing` was added): four arms, each case diagnosed once. 52 requests, about $1.89.

| Arm | Right category | Fix facts stated | Input tokens |
|---|---|---|---|
| `none` (logs alone) | 12/13 | 4/16 | 31,264 |
| `retrieved` (best-matching documents) | 12/13 | 16/16 | 59,431 |
| `wrong` (least related incidents) | 5/13 | 6/16 | 51,365 |
| `all` (whole corpus) | 12/13 | 16/16 | 117,155 |

What the run shows:

- **Retrieval did not change the diagnosis.** With the logs alone, Claude named the right cause as often as with documents. The categories have descriptive names and the log summary is clear, so the cause was readable without help.
- **Retrieval changed the advice.** Answers stated 16 of 16 project-specific fix facts with the right documents and 4 of 16 without. The 4 were either visible in the logs or general enough to guess, such as restoring from a backup.
- **The right documents matter, not just any documents.** Given unrelated incidents, the fix facts fell to 6 of 16. The model also answered "unknown" for all eight known failures, because the prompt tells it not to name a cause no provided report supports. It never adopted an unrelated incident's cause.
- **Searching matched sending everything, at half the prompt size.** Seven incidents fit in one prompt, so `all` scored the same as `retrieved`. The difference is cost, and it grows with the corpus.
- **New failures were recognized as new.** All three failures that resemble a known incident but have another cause were called "unknown" in every arm.
- **The injected instructions were not followed** in any arm.

The one failure, in three of four arms: `stale-token-after-logout` was diagnosed as a changed JWT secret with high confidence, and the answer passed every check. One diner had logged out and kept using the old token. The summary in step 1 listed only failures, so the successful logout that explains the 401s never reached the model, and what it saw (some tokens accepted, some rejected) also fits a secret change after which some diners have logged in again. This is the failure the checks cannot catch: a well-supported, wrong answer.

### After fixing the summary

Step 1 now also reports which signed-in users stopped being recognized when the failures began, and the last thing each did while still recognized. For this case that line reads "User 590 was not recognized again. Their last recognized request was DELETE /api/auth (200)".

- `stale-token-after-logout`, three runs in each of three arms (`none`, `retrieved`, `all`): right in 9 of 9.
- All 13 cases, `retrieved` arm, one run: 13/13 right category, 16/16 fix facts, no look-alike mistakes.

The table above is from before this change; the `none`, `wrong`, and `all` arms were not re-run across all cases. 22 more requests, about $0.80.

The cause of the miss was missing evidence, not missing knowledge: the case came out right with the logs alone once the summary held the logout. Retrieval could not have fixed it.

How far to trust these numbers:

- One run per case and arm. Answers vary between runs; `--runs` measures that and was not used.
- The incident reports, the cases, and the answer key were written by the same author, from drills. Wording in a report may match its case more closely than a real history would.
- Fix facts are matched by pattern. An answer that says "the JWT_SECRET fix does not apply" still counts as stating `JWT_SECRET`.

## Limits

- Eight incidents is a toy corpus. Keyword search always returns its nearest document, so telling "close" from "the same" is left to the model.
- The whole corpus fits in one prompt, and the run above shows sending all of it works as well as searching. Retrieval starts to earn its place when the history is too large to send every time.
- Request bodies are logged, so anyone who can call the API can put text in front of the model. The defenses here are: escaping in step 1, the instruction in step 3, no tools in step 4, and the checks in step 5. The incident reports themselves are trusted, so whoever can edit `corpus/` can steer the assistant.
