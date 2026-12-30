# TestFlow architecture and readiness review

**Scope:** Matrix Gen 2, Linux 2.x (`ACTMG2`). **Stage:** single-user pilot.
This describes the current implementation, not a validated release or a proposed cloud architecture.

TestFlow helps an SQA engineer turn a Jira ticket into independently executable manual tests.
It keeps working copies locally. Jira and Xray remain the systems of record for published tests.
An engineer decides what to save, review and publish. The AI does not approve its own work.

## 1. Where we stand

The end-to-end workflow exists. The next milestone is to demonstrate that it produces better
tests on real stories, not just that a request completes or every acceptance criterion (AC) is mapped.

| Workstream | Implemented | Remaining evidence or decision |
| --- | --- | --- |
| 1. Recover AI work | Run IDs, checkpoints, repairs, revision history and recoverable batch suggestions | Exercise interruption and restart during a representative live run. Work never returned by the CLI cannot be recovered. |
| 2. Execution reliability | Preflight estimates, deadlines, cancellation, progress, usage receipts and retry settings | Compare estimates and actual receipts on long runs. Lookup limits are instructions, not enforced spending caps. |
| 3. Knowledge integrity | Versioned evidence, exclusions, approved corrections, Git freshness checks and traceability warnings | Check that the right facts reach the final steps and match actual product behavior. |
| 4. Publication safety | Revision-bound approval, duplicate checks, identity checks, CSV fingerprints, readback, reconciliation and writer locks | Validate in an approved sandbox. Essential setup that exists only in local notes is still a risk. |
| 5. Permanent benchmarks | Focused regression tests exist for earlier failures | Deferred. No recurring quality score or live-release benchmark has been established. |

Additional pilot work includes persistent selections, batch review, reversible local deletion,
repair notification fixes and structured coverage assessments. These are not a substitute for
device testing or an independent release decision.

## 2. Runtime and trust boundaries

```mermaid
flowchart TB
    User["SQA engineer"] --> UI["React + TypeScript in browser"]
    UI -->|"Same-origin HTTP /api"| App["FastAPI + Uvicorn on 127.0.0.1:8765"]
    App -->|"Serves dist"| UI
    App --> Cases["Case files and ticket cache"]
    App --> DB[("Local SQLite")]
    App --> Context["Evidence collector and request planner"]
    Context --> Docs["Standards, ticket research and local Git"]
    Context --> DB
    App -->|"Requested AI work"| CLI["Devin CLI subprocess"]
    CLI -->|"Live research when requested"| Sources["Jira, Bitbucket and available references"]
    App --> Publisher["Publication coordinator"]
    Publisher --> DB
    Publisher --> CSV["Approved CSV files and manifest"]
    Publisher -->|"Checks and approved imports"| Chrome["Visible Chrome / Playwright"]
    Chrome --> External["Jira and Xray Cloud"]
```

The boxes inside TestFlow represent modules, not separately deployed services. One local Python
process serves the compiled frontend and API. The browser uses hash routes such as
`/#ACTMG2-5461`. No separate frontend server, message queue or hosted database is required.

**Local does not mean offline.** Browsing saved cases, editing, reviewing, restoring and preparing
an estimate do not require a model call. Submitting an AI request can send test content and
evidence excerpts to Devin even in Saved research only mode. Live ticket preview, sprint refresh,
connection verification and test planning are separate AI operations. Publishing uses browser
automation, not an AI writer. A verified batch queues a separate AI sprint refresh.

Keep the service on loopback. Host and origin checks are not multi-user authentication.
Devin runs with the user's CLI permissions; a read-only prompt is not a sandbox. Keep credentials,
patient data and sensitive material out of prompts, fixtures, research files and exports.

## 3. Component map

| Responsibility | Implementation |
| --- | --- |
| Navigation, editor, route state and analysis status | [main.tsx](../testflow/main.tsx), [types.ts](../testflow/types.ts) |
| Sprint triage, ticket overview, AC mappings and test selection | [SprintPanel.tsx](../testflow/SprintPanel.tsx), [TicketPane.tsx](../testflow/TicketPane.tsx), [Review.tsx](../testflow/Review.tsx) |
| Research choices, estimates, proposal comparison, coverage report and Activity | [Authoring.tsx](../testflow/Authoring.tsx), [ExecutionReview.tsx](../testflow/ExecutionReview.tsx) |
| Evidence inspection and connection status | [KnowledgeExplorer.tsx](../testflow/KnowledgeExplorer.tsx), [Connections.tsx](../testflow/Connections.tsx). [ContextExplorer.tsx](../testflow/ContextExplorer.tsx) is a demo, not the live evidence store. |
| HTTP routes, validation, case storage, CLI invocation and run coordination | [app.py](../testflow/app.py) |
| Evidence collection, source versions, selection and prompt construction | [research.py](../testflow/research.py), [knowledge.py](../testflow/knowledge.py), [authoring_context.py](../testflow/authoring_context.py) |
| Request sizing, deduplication and splitting | [delivery.py](../testflow/delivery.py) |
| Execution records, revisions, pending repairs, usage and writer coordination | [activity.py](../testflow/activity.py) |
| Publication UI, approval, journal, browser and Xray steps import | [Publish.tsx](../testflow/Publish.tsx), [publish.py](../testflow/publish.py), [jira_chrome.py](../testflow/jira_chrome.py), [import script](../scripts/xray_csv_batch_import.py) |

Optional extensions: [knowledge_mcp.py](../testflow/knowledge_mcp.py) exposes scoped read-only evidence.
[team_sync.py](../testflow/team_sync.py) and [team.sql](../testflow/team.sql) support explicit exchange of approved
knowledge through PostgreSQL. Neither is a required dependency or automatic draft synchronization.

## 4. Authoring and coverage

| Entry point | What it does | When saved tests change |
| --- | --- | --- |
| Write a test | Opens the manual editor without AI | On save |
| Generate on an empty ticket | Requests new drafts; live generation checks existing coverage | Valid results are staged locally as drafts. Repairable cases are held separately. |
| Generate with AI on a populated ticket | Plans a whole-suite gap assessment, including saved steps and preconditions | Only after opening and saving a proposal |
| Refine with AI | Proposes changes to selected tests or steps | On explicit save. Changed tests return to Draft. |
| Review | Checks instructions, mappings and local warnings | Marking Reviewed is local; it does not authorize publication. |
| Delete selected | Hides current unlinked Draft or Reviewed revisions after confirmation, including selected rows hidden by filters | Restore reverses the local marker. Jira and Xray do not change. |

### Research decision

Automatic is the UI default. Initial generation normally checks Jira. Refinement and gap
analysis use local preflight before submission. Missing implementation review, failed research,
different cached criteria, changed repository references, a review older than seven days or a
request for current evidence can trigger a live check. Small wording edits can reuse saved
context. The wording shortcut does not apply to gap analysis.

- **Refresh research:** request live investigation during the next authoring call.
- **Saved research only:** instruct Devin to use supplied context without live lookups. New
  draft generation needs a usable cached ticket and skips the live duplicate check.

Preflight does not silently fetch Jira. Local freshness signals cannot prove that a remote
ticket or branch is unchanged. A research receipt reports what the model says it reviewed;
it is not proof of device behavior.

### What the coverage report means

The model assesses positive, negative, edge and recovery behavior separately, citing saved test
IDs and explaining what is missing. A mapped AC is not a passed test. A note saying "detect
missing thumbnails" does not exercise a thumbnail failure. A negative test needs an adverse
condition, an action and an observable, supported outcome.

For `ACTMG2-5022`, the original saved-only run returned zero proposals. The revised flow asks
what happens when a source disconnects or a thumbnail is unavailable. If expected behavior is
unknown, the report should ask for clarification rather than invent a fallback or error message.
Zero proposals still require a rationale. A missing or malformed assessment is flagged as
incomplete; valid proposals can remain reviewable. The server checks report shape and cited
IDs, not the truth of the reasoning. Matching titles are filtered, not proof of semantic uniqueness.

## 5. Request lifecycle and recovery

```mermaid
sequenceDiagram
    actor QA as Engineer
    participant UI as TestFlow UI
    participant API as FastAPI
    participant Store as Local files and SQLite
    participant AI as Devin CLI
    QA->>UI: Choose scope, focus and research mode
    UI->>API: POST /api/authoring/plan/{key}
    API->>Store: Read revisions and eligible sources
    API-->>UI: Plan ID, reason, estimate and source omissions
    QA->>UI: Confirm request
    UI->>API: POST /api/analyze/{key}
    API->>API: Recheck targets and plan
    alt Stale or over budget
        API-->>UI: Stop before calling Devin
    else Accepted
        API->>Store: Record run and prepared context
        API->>AI: Send bounded prompt through stdin
        AI-->>API: Structured result and available receipts
        API->>Store: Record outcome and supported recovery data
        API-->>UI: Findings, proposals or actionable errors
        QA->>UI: Review and save chosen changes
        UI->>API: POST /api/cases with revision precondition
    end
```

This sequence describes gap checks and refinement, not initial draft generation.

- The planner shares repeated references and identical long steps. The estimate uses roughly
  one token per three UTF-8 bytes; CLI overhead, live tools and output are extra.
- Eligible saved-context refinement batches split sequentially at 10 cases or about 16,500
  prepared input tokens per request. Whole-suite gap checks do not split. Oversized requests
  can be rejected. A live investigation is not repeated across multiple chunks.
- Defaults are 900 seconds for live research and 300 seconds per saved-context call. The
  saved group budget is at least 900 seconds. See [configuration](USER_GUIDE.md#local-devin-setup).
- The backend can recover complete marked JSON at timeout, not text the CLI never emitted.
  Activity can reopen recoverable batch changes, unfinished work or staged drafts. Starting a
  retry is a new paid operation. Not every transient result, especially a gap report, survives restart.
- Saves use revision checks. Batch saves and file-marker updates are not a single database
  transaction. After an interruption, reload and check actual saved state before retrying.

## 6. Data ownership

Paths are relative to `testflow/` unless stated otherwise.

| Store | Purpose and lifetime |
| --- | --- |
| `data/*.json`, `../temp/ACTMG2-*/draft*.json`, `data/local/*.json` | Case inputs in increasing precedence. Later files within each location win for the same ticket and test ID. Local edits override originals. |
| `data/local/.discarded/` | Deletion markers for a specific revision, not permanent removal of files |
| `data/.cache/` | Sprint and ticket snapshots. These can be stale and are not authoritative Jira data. |
| `%LOCALAPPDATA%/TestFlow/authoring.db` | SQLite history, execution checkpoints, batch previews, repairs, usage, versioned knowledge and publication journal |
| `cases.lock.db`, `publish.lock.db` beside SQLite | Cross-process coordination for participating writers, not a guarantee that only one server is running |
| Browser tab storage | Per-ticket selection, filters and review position. Hidden selections still count. |
| Server memory | Current operation, timers and short-lived publication approval. Restarting is not a resume operation. |
| `%LOCALAPPDATA%/TestFlow/chrome-profile` | Local browser sign-in state. Keep private and out of source control. |
| `../test-cases/matrix-2.0/<ticket>/testflow-<id>-<revision>/` | Approved publication artifacts. The Xray import also uses `../scripts/xray-manifest.json`. |

Case identity is `(ticket, case ID)`; `bug` is the ticket field even for user stories.
The revision is a digest of normalized case content. An execution ID identifies an AI run,
not a case version or a Jira key. Backing up only SQLite or only the repository misses part
of the workspace. Preserve both the case files and local database before migrations.

## 7. Publication boundary

1. Select reviewed, unlinked tests that pass local checks. An explicit publish action may
   open Chrome and start read-only checks. Reopening a URL does not authorize a write.
2. Check account, permissions, project metadata, source criteria, ticket links and duplicates.
   Incomplete exact searches or exact matches block approval. Explain similar titles or deselect them.
3. Inspect the export. **Notes, control references and preconditions stay local.** `Blocked:`
   is advisory, not a hard publication gate. Put essential setup in exported steps or step data.
4. Approve the exact selection and revisions. Approval is single-use and expires after ten minutes.
   TestFlow rechecks identity and artifacts before submitting through Jira's CSV importer.
5. Confirm the created test and story link, import the Xray steps and compare the readback.
   Step count and order matter; data is compared exactly. Verification means the approved
   content was stored, not that the device passed the test.
6. If the outcome is uncertain, stop and reconcile. Never assume a missing response means
   creation failed. An eligible steps-only recovery requires separate approval and identity checks.

The automated create path is for new tests. Already-linked updates require a separate handoff.
Publication is not an atomic transaction across Jira, Xray and local files.

## 8. Operations and review gates

Run one updated instance at `http://127.0.0.1:8765`. `npm run build` updates the frontend
bundle; restarting the server loads Python changes. One does not replace the other.
An older process can serve new JavaScript while still using old validation rules. If tests
disappear, inspect `/api/cases` for skipped files, confirm the serving process and check
Deleted tests before regenerating. Do not interrupt active AI or publishing work to restart.

| Evidence | What it establishes | What it does not establish |
| --- | --- | --- |
| Python tests and synthetic CLI responses | Validation, recovery, research decisions and publication guards | Model judgment or current external integration behavior |
| Workflow and browser fixtures | Selection, repair, review, assessment display, delete/restore and simulated publication | Live Jira writes or physical-device outcomes |
| Local story preflight | Inputs, source selection, planned requests and estimated size | Final quality, complete research or final cost |

### Recommended next checks

1. **Coverage quality:** review a bounded `ACTMG2-5022` assessment. Require supported
   negative scenarios or precise open questions, not a minimum number of generated tests.
2. **Rewrite quality:** compare `ACTMG2-5371` suggestions with the corrected `ACTMG2-5308`
   examples for independent setup, observable results, timing, mappings and unsupported claims.
3. **Device evidence:** confirm controls and hardware outcomes on the intended build. Record
   which assertions were observed and which remain assumptions.
4. **Publishing:** in an approved sandbox, demonstrate duplicate handling, interrupted import,
   reconciliation and independent readback before expanding use.
5. **Operational decisions:** decide whether to enforce a single-instance/version check and
   a maximum of four BDD clauses. Current validation requires ordered GIVEN, WHEN and THEN
   with optional AND clauses; it does not enforce the proposed four-clause maximum.

See [setup and verification commands](../README.md), [product scope](PRODUCT.md) and the
[original reliability audit](RELIABILITY-AUDIT.md). The audit is a historical baseline, not a
list of currently reproducible defects. This document is not a formal validation report.
