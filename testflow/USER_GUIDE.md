# TestFlow user guide

See the [architecture and readiness review](ARCHITECTURE.md) for the component map, data flow, recovery limits and remaining validation gates.

For installation, startup and testing, see the [repository README](../README.md).
Run the commands in this guide from the `testflow` folder unless otherwise noted.

## Knowledge and batch refinement

Open a ticket > Sources > Explore ticket context > Refresh local evidence. This indexes Matrix Linux 2.x
Markdown/CSV references, the two authoring standards, cached Jira preview, ticket-specific
`temp/<KEY>/context-anchor.md`, `temp/<KEY>/research/index.md` and
`test-cases/matrix-2.0/<KEY>-Context.md`. No browser, AI or network request is needed for this local scan.
Only place suitable, non-sensitive research in these locations: excerpts may be sent to Devin when you request AI work.
The file index contains names and ticket mentions, not approved test outcomes. Local Git history under `repos/*`
and `temp/ACTMG2-*/*` is searched without fetching, up to four matching commits per checkout. Added static
test IDs are candidates, not live device checks. Missing clones, shallow history and unavailable blobs can limit results.
Refresh after updating checkouts. This does not query remote Bitbucket or prove PR completeness.

SQLite lives alongside authoring history in `%LOCALAPPDATA%/TestFlow/authoring.db` on Windows.
Additive migrations run on first access. New tickets index on first authoring use. Draft generation, refinement and
gap analysis include a bounded evidence package; generation checks Jira unless you choose Saved research only.
Research receipts are model reports, not independent verification. In Test cases, check individual rows or use
**Select all** to include editable rows or **Select visible** to add filtered rows. Choose **Refine with AI** for a shared preview.
Selection persists per ticket in the browser tab, including across filters and reloads. Hidden selections are counted and included.
Use **Clear selection** to start over. Live research is optional and limited to a single request to avoid repeated research charges.
Save writes accepted drafts individually with revision preconditions; it is not an atomic batch. Check any reported
failures before retrying. No publish is triggered.

Use `Blocked:` at the start of a precondition to flag an unresolved execution dependency in review notes. The prefix alone never prevents publishing. Reviewing as written preserves the note and does not authorize a Jira write.
Other review checks look for placeholder steps, missing control names, static selector
candidates and optimistic changes without confirmation. They are advisory, not execution results. The comparisons
use current, non-excluded research text, including `Label "..."`, `| Entry |` and `| Feedback |` evidence rows.
Missing warnings do not mean that the test is executable or that a selector was verified on a device.

### Context delivery

Use a Devin CLI version supporting UTF-8 piped stdin with `-p` and no prompt argument. TestFlow does not
automatically retry with a different transport. The request-local package keeps the criteria and selected cases,
shares identical references, and defines repeated long control strings and identical step rows once per request.
Research ranking caches up to 32 source texts in process memory; changes use a new key. Approval and exclusion
are checked before reuse. No Redis or prompt workspace files are required.

Typing a batch instruction triggers a local plan, not a model call. The estimate shows cases per request,
shortened/omitted sources and duplicate characters saved. The heuristic is one token per three UTF-8 bytes
rounded up (not billing data); system instructions, live tools and output are extra. Saved-context batches
split in selection order at 10 cases or ~16,500 estimated input tokens per call. Evidence is budgeted separately
and repeated in each chunk. A single oversized case, a changed plan, or unapproved multiple requests stop
before the first call. Execution is sequential. On failure check the partial results before retrying.
Activity lists recent authoring runs with separate recovery records, not a shared suggestion slot.
Actual usage comes from CLI receipts, not the estimate.

### Optional read-only knowledge MCP

In a separate Python environment install `python -m pip install -r requirements-mcp.txt`. Configure a local
stdio client to launch that Python with the absolute path to `knowledge_mcp.py` followed by explicit ticket
keys, e.g. `ACTMG2-5308 ACTMG2-5462`. The server is not automatically registered or used by TestFlow.
`get_ticket_evidence(ticket, section)` reads the local database in read-only mode. Refresh the ticket in TestFlow
first. Use `all` or select `research`, `implementation`, `selectors`, `preview`, `standard`, `examples`,
`correction` or `team`. Results are bounded excerpts of eligible sources, not live verification. Only grant access
to clients authorized to receive those tickets and product standards. No draft bodies, CLI transcripts or
write tools are exposed.

Click a PR or control in the explorer to filter related sources. Exclusions persist across re-indexing. Replacements
require separate local approval and expire when the original changes. Excluding a record filters that record from
future evidence packages, not independent sources, existing drafts, or separate live tool reads. Approved local
guidance may be suggested for other matching titles in this product scope; confirm release applicability.
The original sample graph remains separate in the More menu. History is retained locally, including old source text.

## Optional PostgreSQL exchange

Default operation is local only. An administrator must apply `team.sql` to a dedicated database as schema owner.
Use individual non-owner logins without superuser or BYPASSRLS. Grant USAGE on schema testflow and SELECT on
testflow.members and testflow.publications. Grant INSERT on testflow.publications only to designated publishers.
Provision testflow.members rows with scope `ACTMG2/Linux/2.x`, login matching current_user and can_publish
only for maintainers. Do not grant membership writes, UPDATE or DELETE to clients.

Install `python -m pip install -r requirements-team.txt` and configure `TESTFLOW_TEAM_DSN` in your approved
environment with a trusted CA. The CLI requires verified TLS. Never paste the connection string into TestFlow.
Use `python team_sync.py pull ACTMG2-5308` to import current team publications. For an explicitly approved
local replacement only, a maintainer can run `python team_sync.py publish TICKET --source SOURCE --version LOCAL_REVISION --expected TEAM_REVISION`
using the explorer source identifier and revision. First team revision starts from expected 0. `withdraw` instead
of `publish` appends a tombstone. Pull again to receive updates. Only approved replacement text, identifiers and
digest are submitted; verify the text is appropriate to share. No draft, Git diff or source file is uploaded automatically.
This is manual exchange, not background sync. Local approvals are not a second-person signoff. Team data already
pulled remains in local history even if remote access is later revoked. Use managed devices and retention controls.

Offline regression: `python -m pytest -q`, `npm run build`, `npm test` with the built app served locally.
Set `TESTFLOW_TEST_PG_BIN` to a local PostgreSQL bin directory and install the optional driver to include the
isolated role/replication test. It starts a temporary loopback cluster and never uses the team connection.

- A fresh clone has no saved tickets. The synthetic sample-case.json is for automated tests only and is not loaded into the worklist.
- TestFlow opens on the sprint worklist. Filter loaded records or press **Ctrl+K** and enter a Matrix key or Jira URL. Select a ticket to see saved tests, or its overview if none exist. **Sprint** returns to the filtered list. Ticket, case and publish links survive reload. Opening them reads local data only.
- The sprint snapshot contains at most 50 issues. Older snapshots may encode an unknown linked-test count as zero. The confirmed-zero filter requires explicit confirmation from the retrieval result. A direct link does not establish coverage, and saved steps are not a live Xray verification.
- Model-free live Jira and Xray retrieval has **not** been established. Sprint refresh, live preview, connection verification, generation and outline requests still use Devin AI. Opening a ticket or the Connections panel does not initiate those requests. A malformed Bug response stops without an automatic paid retry.
- On Overview, choose the research mode and model, add optional instructions, then **Generate test cases**. **Load ticket details** is a separate, optional Devin request that retrieves Jira information without drafting tests. For stories without a linked plan, **Propose test plan** requests a coverage outline instead of drafts. The standalone **Analyze ticket** tool also accepts a Matrix key or Arthrex Jira URL.
- Generation checks existing coverage and drafts only gaps. A linked plan and Bitbucket access are optional. If acceptance criteria are missing, use documented behavior and flag ambiguities in Notes. The plan key is stored as `context.plan`; the source ticket stays in `bug` for compatibility.
- JSON files can contain a case or a list of cases. Place files in `data/` or use the sibling `temp/ACTMG2-*/draft*.json` inbox. The last modified draft for an issue and test ID wins within each folder. Local edits under `data/local/` take precedence, leaving originals untouched. Use separate IDs for separate tests.

### Authoring and recovery

- **Automatic** checks live sources on first generation. Refinement uses a local preflight: wording/BDD edits generally reuse saved context; requests for current evidence, failed live runs, changed criteria or Git references, missing implementation review, or a review older than seven days favor live checks. The decision uses the local snapshot, not a background Jira request. The seven-day threshold is a heuristic, not proof of freshness.
- **Refresh research** requests a live investigation with the next generation or refinement. **Saved research only** requests no live lookups. New drafts in this mode require a cached ticket with a description or criteria; check current coverage separately. All three modes use Devin when you submit. No research-only paid request is started by selecting a mode.
- Open a saved case and choose **Refine with AI** beside its title. Choose the case, specific step numbers or several cases. Review the mode and reason before starting. Do not include personal or sensitive information. Normal CLI permissions still apply.
- Select fields in the comparison, then **Apply selected changes to editor**. Steps are one dependent field; use the selected-steps scope to restrict which rows can change. Review the mappings and Save draft to persist. Apply proposals one case at a time. **Revision history** offers the last 25 saved snapshots; restoring opens a draft, never changes Jira or silently overwrites a newer save.
- **Find coverage gaps** and **Generate with AI** on populated tickets compare saved tests, including preconditions and steps. Review the research decision and estimate before submitting. Automatic may request live research; Saved research only does not. The assessment separates positive, negative, edge and recovery findings from unresolved questions and proposed tests. Test IDs are model citations, not proof of execution. No proposals does not establish full coverage. Check inherited metadata before saving a proposal. Starting another analysis replaces unsaved suggestions. **Write a test** never calls AI.
- Repairable fields retain editable values when their shape is safe, including recognizable out-of-order BDD. Unsupported values can be blanked. Valid siblings are saved separately. Ambiguous identities, cross-ticket responses, inconsistent context and unsafe batches are rejected. Pending repairs survive restart until saved or dismissed.
- In **Activity and usage**, review saved suggestions or reopen unfinished tests with their original instructions and model. Reopening is local. Starting refinement again is a new paid request against current saved revisions. A failed draft save can be recovered as pending repairs; existing or discarded IDs are not overwritten. The UI lists the latest 50 undismissed executions. Dismissal hides a run; it does not erase its history.
- TestFlow checkpoints local evidence, plans, validated draft sets and completed groups. It cannot recover intermediate work inside a still-running CLI process that has not emitted a complete answer. The live research lookup allowance is prompt guidance, not an enforced tool-call or billing cap.
- **Activity** shows reported CLI tokens for this server session and local calendar day. Missing telemetry is not a zero-cost run. History, pending repairs and usage live in `%LOCALAPPDATA%\\TestFlow\\authoring.db`; this contains local test content, not CLI transcripts. Keep that file private. Cached Jira metadata and prior values are suggestions, not confirmation of current project settings.
- Use the test picker to switch tests and Coverage matrix to see mapped criteria. Mapping is not a pass. Edit test to change steps and mapping. Editing an action clears its previous control reference.
- Export downloads Xray steps or JSON. Mark reviewed records local review only. Use Publish for new tests. Existing Xray keys represent updates, which still go through a Devin preview request. Do not store credentials or patient data. This is a single-user tool; concurrent edits are not merged.

Tests: install `httpx` and `coverage` for `python -m coverage run --source=app -m unittest test_app`. With the server running and Playwright Chromium installed, `npm test` runs desktop and mobile checks with isolated browser data.

## Local Devin setup

Use this project from the SQA workspace with the sqa-regression skill. Sign in separately with `devin auth login` and check `devin auth status`, `devin skills list` and MCP access. If the Windows CLI is not on PATH, use PowerShell:

```powershell
& "$env:LOCALAPPDATA\Programs\Devin\resources\app\extensions\windsurf\devin\bin\devin.exe" auth login
```

If the CLI reports an untrusted workspace, open PowerShell at the TestFlow repository root (not the testflow subfolder) and run the interactive CLI below. Review the folder and only accept if you trust it. Exit the CLI and retry Analyze.

```powershell
& "$env:LOCALAPPDATA\Programs\Devin\resources\app\extensions\windsurf\devin\bin\devin.exe" --process-model in-process --respect-workspace-trust true
```

Analyze uses the local CLI with normal permissions and workspace trust checks. Live research defaults to 900 seconds (`TESTFLOW_RESEARCH_SECONDS`), saved-context calls to 300 (`TESTFLOW_OFFLINE_SECONDS`), both clamped to 30-3600 seconds. Saved-context groups share a total budget of 900 seconds or the configured single-call limit, whichever is greater. The countdown is a deadline, not a prediction of completion. Deadline handling checks for complete marked JSON; truncated content is not applied. Stop does not start a retry. Closing a dialog does not cancel the process. Requests consume Devin usage. The read-only instruction is not a sandbox. New drafts are staged privately and linked into `temp/<key>/draft-testflow.json` without replacing existing files. No automatic Jira import.

## Connections

Connections reads the local CLI server list and sign-in status. Refresh settings does not use AI. Check connections runs one Devin request to verify Jira identity and discover tools for other services. A listed tool does not prove access to a particular repo. Results expire after ten minutes; the local process remembers previously connected Jira servers for reconnect prompts. TestFlow caches status codes, not account details. Local enable/disable controls use Devin's workspace scope. Jira sign-in uses CLI OAuth. Managed plugins may require an administrator.

For Bitbucket follow the Arthrex dev plugin setup for `ARTHREX_DEV_BITBUCKET_BASIC_AUTH`. Never paste secrets into TestFlow. Restart Devin and the TestFlow server after changing the environment. Confirm `bitbucketPullRequest` is listed before attempting PR analysis.

## Review workflow

Test cases groups unlinked tests as New, local copies of linked tests as Updated, and other linked tests as Existing. These are local categories, not live Jira status or a content diff.

Select a criterion and then a mapped test to highlight its linked steps. In Edit test, select the criteria for the case first, then check them under the expected results that validate them. The optional `stepCriteria` field maps one-based step numbers to zero-based criterion indices. Missing links stay unknown.

**Show context** opens the ticket criteria alongside a case. **Mark reviewed & next** saves locally and opens the next draft in scope. **Review selected** opens an expandable batch with criteria, preconditions and expected results. Uncheck drafts to skip them; only checked drafts are marked reviewed. Review saves stop on conflicts and do not contact Jira. **Generate with AI** on a populated ticket proposes additions from gaps in saved coverage. Open a suggestion in the editor to save it.

Use **Delete test** from a row menu or **Delete selected** for unlinked drafts and reviewed tests. Check the confirmation list, including selections hidden by filters. Deletion hides the saved revision locally without changing Jira or Xray. **Restore** under **Deleted tests** brings it back with its original review status.

## Publishing

In **Test cases**, only reviewed, unlinked tests passing the local publishing checks are ready.
**Publish selected** opens the ready selection and starts read-only Jira checks. For a mixed batch,
**Publish ready (N)** opens just that subset. Check the exact tests before approval. Publishing never records review.
Refinement supports up to 100 tests per request and publishing up to 50.

Use only updated instances against the same workspace: older versions do not participate in writer locks.
The local setup and notes are not in the Jira CSV;
put required setup in the steps. Criteria comparison normalizes whitespace, not paraphrases. Check formatting
if a Jira rich-text snapshot differs. Incomplete exact searches prevent approval. Identity, source story, links
and both CSV digests are rechecked during recovery. Legacy journal entries lacking those fingerprints require
manual reconciliation. Never assume an unconfirmed write failed or repeat it on a second server.

After a batch verifies at least one test (including recovery), TestFlow queues a background sprint refresh using SWE-2.1 Low. Checks alone do not trigger it. The first refresh requests up to 50 full rows. Subsequent refreshes request membership and Jira timestamps, then bulk-fetch details for new, changed, incomplete or just-published tickets. A failed refresh leaves the last snapshot intact and never retries publishing. Refresh manually if the backend closes before the update finishes.

Publish creates new Xray Tests only. After verification the ticket shows Jira links. Active or interrupted work shows **View publishing details**. Reopening a publish URL loads saved status only; choose **Check Jira** to refresh checks. Publishing needs Chrome, `npm ci`, and Python Playwright (`python -m pip install playwright`).

1. **Check Jira** opens Chrome and only reads: account, permissions, release, component, duplicates and importer access. Sign in there the first time. The session stays in `%LOCALAPPDATA%\TestFlow\chrome-profile`.
2. Explain or deselect possible duplicates. An exact title match always blocks.
3. **Approve and publish** works once, for 10 minutes, for exactly the tests and revisions shown. Any change to the test, source ticket or account cancels it.
4. Each test is created through the Jira CSV importer, controlled by Playwright MCP. Its fields and link are compared, `scripts/xray_csv_batch_import.py` imports the steps, and every step is read back.

The first problem stops the batch. Nothing uncertain is resubmitted. **Check status in Jira** is read-only and may offer a separately approved steps-only import. Status is kept in `authoring.db`; approved files go to `test-cases/matrix-2.0/<ticket>/testflow-<id>-<revision>/`. Jira REST is used only for GET requests from the signed-in page.

`python -m unittest test_publish` runs offline against a fake Jira, and drives real Chrome with every request intercepted.

## Design conventions

`PRODUCT.md` records who TestFlow is for and its principles; read it before changing the UI. Give each screen one primary action. Keep frequent alternatives visible and reserve `Menu` for less common tasks.

Preserve the stepped checkmark in `public/mark.svg` and the existing `style.css` palette. Use `--accent` (#2350d0) for primary actions, links and selection; everything else stays neutral. Use IBM Plex Sans throughout (13/14/15px body), IBM Plex Mono for keys and IDs, tabular numbers for counts and at least 4.5:1 text contrast. Start with the live test and its context, not a banner. Use headings and dividers rather than badges or nested cards. Keep actions and expected results paired on narrow screens.
