# TestFlow architecture

[User guide](../README.md) | [Pilot roadmap](ROADMAP.md)

TestFlow is a single-user Matrix Gen 2 Linux pilot. Local files and SQLite hold working
state. Jira and Xray are authoritative for published tests. AI cannot approve a write.

## Runtime and trust boundaries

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

## Component map

| Folder in `testflow/` | Contents |
| --- | --- |
| `src/` | React entry point and shared logic. Screens are in `components/`, stylesheets in `styles/`. |
| `server/` | FastAPI app and its Python modules, `repositories.json` and `team.sql` |
| `tests/` | Python and browser tests with their synthetic fixtures |
| `requirements/` | Optional Python dependencies: `dev`, `mcp` and `team`. The app needs only `requirements.txt`. |
| `data/`, `dist/` | Local runtime data and the built frontend. Neither is committed. |

| Responsibility | Implementation |
| --- | --- |
| Navigation, editor, route state and analysis status | [main.tsx](../testflow/src/main.tsx), [types.ts](../testflow/src/types.ts) |
| Sprint triage, ticket overview, AC mappings and test selection | [SprintPanel.tsx](../testflow/src/components/SprintPanel.tsx), [TicketPane.tsx](../testflow/src/components/TicketPane.tsx), [Review.tsx](../testflow/src/components/Review.tsx) |
| Research choices, estimates, proposal comparison, coverage report and Activity | [Authoring.tsx](../testflow/src/components/Authoring.tsx), [ExecutionReview.tsx](../testflow/src/components/ExecutionReview.tsx) |
| Evidence inspection and connection status | [KnowledgeExplorer.tsx](../testflow/src/components/KnowledgeExplorer.tsx), [Connections.tsx](../testflow/src/components/Connections.tsx). [ContextExplorer.tsx](../testflow/src/components/ContextExplorer.tsx) is a demo, not the live evidence store. |
| HTTP routes, validation, case storage, CLI invocation and run coordination | [app.py](../testflow/server/app.py) |
| Evidence collection, source versions, selection and prompt construction | [research.py](../testflow/server/research.py), [knowledge.py](../testflow/server/knowledge.py), [authoring_context.py](../testflow/server/authoring_context.py) |
| Ticket facts read without AI for first drafts | [jira_facts.py](../testflow/server/jira_facts.py) |
| Request sizing, deduplication, splitting and compact-draft expansion | [delivery.py](../testflow/server/delivery.py) |
| Old and new comparison, step layout and export preview | [ProposalDiff.tsx](../testflow/src/components/ProposalDiff.tsx), [diff.ts](../testflow/src/diff.ts) |
| Image upload, expiry and prompt instructions | [Attachments.tsx](../testflow/src/components/Attachments.tsx), [attachments.py](../testflow/server/attachments.py) |
| Execution records, revisions, pending repairs, usage and writer coordination | [activity.py](../testflow/server/activity.py) |
| Publication UI, approval, journal, browser and Xray steps import | [Publish.tsx](../testflow/src/components/Publish.tsx), [publish.py](../testflow/server/publish.py), [jira_chrome.py](../testflow/server/jira_chrome.py), [import script](../scripts/xray_csv_batch_import.py) |

Optional extensions: [knowledge_mcp.py](../testflow/server/knowledge_mcp.py) exposes scoped read-only evidence.
[team_sync.py](../testflow/server/team_sync.py) and [team.sql](../testflow/server/team.sql) support explicit exchange of approved
knowledge through PostgreSQL. Neither is a required dependency or automatic draft synchronization.

## Authoring and coverage

| Entry point | What it does | When saved tests change |
| --- | --- | --- |
| Write a test | Opens the manual editor without AI | On save |
| Generate on an empty ticket | Requests new drafts; live generation checks existing coverage | Valid results are staged locally as drafts. Repairable cases are held separately. |
| Generate with AI on a populated ticket | Plans a whole-suite gap assessment, including saved steps and preconditions | Only after opening and saving a proposal |
| Refine with AI | Proposes changes to selected tests or steps | On explicit save. Changed tests return to Draft. |
| Review | Checks instructions, mappings and local warnings | Marking Reviewed is local; it does not authorize publication. |
| Delete selected | Hides current unlinked Draft or Reviewed revisions after confirmation, including selected rows hidden by filters | Restore reverses the local marker. Jira and Xray do not change. |

### Research decision

Automatic is the UI default. For a first draft TestFlow reads the ticket, its comments, linked
and related stories and existing tests itself, using the publishing Chrome profile in a
headless window, and Devin drafts in one request without tools. Drafts that fail the checks in
[draft_checks.py](../testflow/server/draft_checks.py), such as combined actions, setup left in
preconditions or an uncovered criterion, get one repair request. If that read fails (for
example, not signed in, or publishing is using the profile), Devin checks Jira live instead.
Refinement and gap
analysis use local preflight before submission. Missing implementation review, failed research,
different cached criteria, changed repository references, a review older than seven days or a
request for current evidence can trigger a live check. Small wording edits can reuse saved
context. The wording shortcut does not apply to gap analysis.

- **Refresh research:** request live investigation during the next authoring call.
- **Saved research only:** instruct Devin to use supplied context without live lookups. New
  draft generation needs a usable cached ticket and skips the live duplicate check.

Preflight does not silently fetch Jira. Local freshness signals cannot prove that a remote
ticket or branch is unchanged. A research receipt reports what the model says it reviewed, or
for one-request drafts what TestFlow supplied; it is not proof of device behavior.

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

## Request lifecycle and recovery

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
- Attached images stay on disk inside the repository. The prompt names their paths and Devin opens them with
  its file read tool, so the model must support images. Their content hashes are part of the approved plan.
  Image tokens are not in the estimate, and a split batch reads the images once per request.
  Results report how many images Devin's exported log confirms it viewed in every completed request.
- Defaults are 900 seconds for live research and 300 seconds per saved-context call. The
  saved group budget is at least 900 seconds. See [configuration](#cli-configuration).
- The backend can recover complete marked JSON at timeout, not text the CLI never emitted.
  Activity can reopen recoverable batch changes, unfinished work or staged drafts. Starting a
  retry is a new paid operation. Not every transient result, especially a gap report, survives restart.
- Saves use revision checks. Batch saves and file-marker updates are not a single database
  transaction. After an interruption, reload and check actual saved state before retrying.

## Data ownership

Paths are relative to `testflow/` unless stated otherwise.

| Store | Purpose and lifetime |
| --- | --- |
| `data/*.json`, `../temp/ACTMG2-*/draft*.json`, `data/local/*.json` | Case inputs in increasing precedence. Later files within each location win for the same ticket and test ID. Local edits override originals. |
| `data/local/.discarded/` | Deletion markers for a specific revision, not permanent removal of files |
| `data/.cache/` | Sprint and ticket snapshots. These can be stale and are not authoritative Jira data. |
| `data/.cache/attachments/` | Images attached to AI requests, named by content hash. Removing an image deletes its file. Others are deleted at the next upload or server start once unused for 24 hours. |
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

## Publication boundary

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

## CLI configuration

Use a Devin CLI that accepts UTF-8 piped stdin with `-p` and no prompt argument.
`TESTFLOW_RESEARCH_SECONDS` and `TESTFLOW_OFFLINE_SECONDS` are clamped to 30-3600 seconds.
The CLI runs with normal permissions; read-only prompt instructions are not a sandbox.

If the CLI reports an untrusted workspace, open PowerShell at the TestFlow repository root (not the testflow subfolder) and run the interactive CLI below. Review the folder and only accept if you trust it. Exit the CLI and retry Analyze.

```powershell
& "$env:LOCALAPPDATA\Programs\Devin\resources\app\extensions\windsurf\devin\bin\devin.exe" --process-model in-process --respect-workspace-trust true
```

For Bitbucket follow the Arthrex dev plugin setup for `ARTHREX_DEV_BITBUCKET_BASIC_AUTH`. Never paste secrets into TestFlow. Restart Devin and the TestFlow server after changing the environment. Confirm `bitbucketPullRequest` is listed before attempting PR analysis.

Without Bitbucket MCP, TestFlow reads implementation evidence from git itself. Repositories are listed per
Jira project in `testflow/server/repositories.json`, each with a role: `product`, `legacy` or `automation`. Edit
that file to add a project or repository. Open **Connections > Code repositories > Set up code access** once.
TestFlow creates read-only mirrors in `%LOCALAPPDATA%\TestFlow\repos` (override with `TESTFLOW_REPO_CACHE`),
copying existing clones next to the TestFlow folder when available, then updating from
`git@ssh.bitbucket.org`. This needs Bitbucket SSH access. Your working folders and branches are never changed.

Live requests update the ticket's project mirrors at most every 10 minutes, then search only that project's
pool for commits that mention the ticket, preferring pull request merges. TestFlow supplies changed docs and
added code lines. A product or legacy merge is recorded as `Local git (TestFlow)` evidence with a reviewed
diff; automation changes are context only. Only ACTMG2 pools are used today. Developers can add their own
clones with `TESTFLOW_REPOS` (separated by `;`); a mirror of the same repository takes precedence.

## Optional integrations

Run the following commands from `testflow/`.

### Optional read-only knowledge MCP

In a separate Python environment install `python -m pip install -r requirements/mcp.txt`. Configure a local
stdio client to launch that Python with the absolute path to `server/knowledge_mcp.py` followed by explicit ticket
keys, e.g. `ACTMG2-5308 ACTMG2-5462`. The server is not automatically registered or used by TestFlow.
`get_ticket_evidence(ticket, section)` reads the local database in read-only mode. Refresh the ticket in TestFlow
first. Use `all` or select `research`, `implementation`, `selectors`, `preview`, `standard`, `examples`,
`correction` or `team`. Results are bounded excerpts of eligible sources, not live verification. Only grant access
to clients authorized to receive those tickets and product standards. No draft bodies, CLI transcripts or
write tools are exposed.

### Optional PostgreSQL exchange

Default operation is local only. An administrator must apply `server/team.sql` to a dedicated database as schema owner.
Use individual non-owner logins without superuser or BYPASSRLS. Grant USAGE on schema testflow and SELECT on
testflow.members and testflow.publications. Grant INSERT on testflow.publications only to designated publishers.
Provision testflow.members rows with scope `ACTMG2/Linux/2.x`, login matching current_user and can_publish
only for maintainers. Do not grant membership writes, UPDATE or DELETE to clients.

Install `python -m pip install -r requirements/team.txt` and configure `TESTFLOW_TEAM_DSN` in your approved
environment with a trusted CA. The CLI requires verified TLS. Never paste the connection string into TestFlow.
Use `python server/team_sync.py pull ACTMG2-5308` to import current team publications. For an explicitly approved
local replacement only, a maintainer can run `python server/team_sync.py publish TICKET --source SOURCE --version LOCAL_REVISION --expected TEAM_REVISION`
using the explorer source identifier and revision. First team revision starts from expected 0. `withdraw` instead
of `publish` appends a tombstone. Pull again to receive updates. Only approved replacement text, identifiers and
digest are submitted; verify the text is appropriate to share. No draft, Git diff or source file is uploaded automatically.
This is manual exchange, not background sync. Local approvals are not a second-person signoff. Team data already
pulled remains in local history even if remote access is later revoked. Use managed devices and retention controls.

## Run tests

In another PowerShell at the repository root, with the built server running:

```powershell
.\.venv\Scripts\Activate.ps1
cd testflow
python -m pip install -r requirements/dev.txt
npx playwright install chromium
python -m pytest -q
npm test
```

Browser tests use fixtures and simulated Jira, not a real publish. The PostgreSQL
integration test requires a separate [local setup](#optional-postgresql-exchange).
The synthetic `tests/sample-case.json` uses ticket-shaped identifiers for tests only.

Set `TESTFLOW_TEST_PG_BIN` to a local PostgreSQL bin directory and install the optional driver to include the
isolated role/replication test. It starts a temporary loopback cluster and never uses the team connection.

| Evidence | What it establishes | What it does not establish |
| --- | --- | --- |
| Python tests and synthetic CLI responses | Validation, recovery, research decisions and publication guards | Model judgment or current external integration behavior |
| Workflow and browser fixtures | Selection, repair, review, assessment display, delete/restore and simulated publication | Live Jira writes or physical-device outcomes |
| Local story preflight | Inputs, source selection, planned requests and estimated size | Final quality, complete research or final cost |
