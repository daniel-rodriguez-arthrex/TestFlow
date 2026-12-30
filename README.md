# TestFlow

TestFlow is a single-user Matrix Gen 2 Linux test authoring and review app.
Write or generate drafts, refine selected tests, review the results, then
approve an exact batch for Jira and Xray. Local edits do not publish tests.

## Start on Windows

Use Python 3.11+ and Node.js 22.12+ with npm. Open PowerShell at the
repository root. Keep `testflow`, `standards`, `scripts` and `.devin` together.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
cd testflow
python -m pip install -r requirements.txt
npm ci
npm run build
npm start
```

Open [TestFlow](http://127.0.0.1:8765). The first launch has no saved tests.
Press Ctrl+K to open a Matrix ticket by key. Rebuild after frontend changes.
Stop the previous server with Ctrl+C before starting a different checkout.
Keep the service on loopback; it has no multi-user authentication.

## Optional integrations

- AI authoring and live research require a signed-in Devin CLI and the
  relevant corporate MCP access. See [Devin setup](docs/USER_GUIDE.md#local-devin-setup).
  These operations consume Devin usage.
- [Publishing](docs/USER_GUIDE.md#publishing) requires Chrome and authorized
  Jira/Xray access. Review the batch and duplicate checks before approval.
  The first approved step import initializes the local Xray manifest.
- Local research repositories and team PostgreSQL sync are optional.
  See the [user guide](docs/USER_GUIDE.md) and [architecture](docs/ARCHITECTURE.md).

## Authoring standards

TestFlow uses the [Matrix Linux](standards/MATRIX_TEST_CASE_GOLD_STANDARD_2X_LINUX.md)
and [Xray](standards/XRAY_TEST_CASE_GOLD_STANDARD.md) standards when preparing test drafts.

## Run tests

In another PowerShell at the repository root, with the built server running:

```powershell
.\.venv\Scripts\Activate.ps1
cd testflow
python -m pip install -r requirements-dev.txt
npx playwright install chromium
python -m pytest -q
npm test
```

Browser tests use fixtures and simulated Jira, not a real publish. The PostgreSQL
integration test requires a separate [local setup](docs/USER_GUIDE.md#optional-postgresql-exchange).
The synthetic `sample-case.json` uses ticket-shaped identifiers for tests only.

## Local data

Keep credentials, browser profiles, test exports, draft inboxes, research caches
and publishing journals out of Git. A fresh checkout does not migrate these.
Do not retry an interrupted publish from a new checkout: reconcile it in the
original workspace first. The local Chrome profile can be shared by checkouts
under the same Windows account. Never run two publishers at once.
