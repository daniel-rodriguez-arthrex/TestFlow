# TestFlow

TestFlow is a single-user Matrix Gen 2 Linux test authoring and review app.
Write or generate drafts, refine selected tests, review the results, then
approve an exact batch for Jira and Xray. Local edits do not publish tests.

[Install](#start-on-windows) | [Author and review](#author-and-review) | [Publish](#publishing) | [Troubleshoot](#troubleshooting)

![Reviewing a synthetic display settings test in TestFlow](docs/images/review.png)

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

## Connect services

Manual editing works without AI. For generation and research, sign in to the Devin CLI
at the repository root with `devin auth login`. Check `devin auth status` and `devin skills list`
for the workspace skill. Use your approved corporate MCP connections for Jira and Bitbucket.

In **More > Connections**, **Refresh settings** checks local configuration. **Check connections**
uses one Devin request. A listed tool does not guarantee access to a particular repository.
Never paste credentials, patient data or sensitive research into TestFlow.

## Author and review

1. **Open a ticket.** Filter the sprint or use **Ctrl+K** with a key or Jira URL. Opening saved
   context is local. **Load ticket details** and sprint refresh use Devin. Expand an acceptance
   criterion on **Overview** to find mapped tests. Mapping is not proof of coverage.
2. **Create tests.** Choose **Write a test** for manual entry or **Generate test cases** on an
   empty ticket. Drafts, refinements, coverage checks and test plans use Claude Sonnet 5.5 unless
   you pick another model. On a populated ticket, **Generate with AI** checks the suite for coverage gaps.
   Inspect the proposals, findings and open questions. Open a proposal in the editor and save
   it to keep it. No proposals does not mean complete coverage.
3. **Select and refine.** Select individual tests, **Select all** or **Select visible**. Filters
   do not clear hidden selections. Check the count before acting. **Refine with AI** supports
   up to 100 tests. Compare the proposed changes and save only the ones you accept. A changed
   test returns to Draft. To refine specific steps, open one test and select the step numbers.
4. **Review.** Choose **Review selected** or **Review all**. Compare each action with its expected
   result, check setup and criteria, and uncheck drafts you want to skip. Mark the rest reviewed
   as written. A `Blocked:` prerequisite is an advisory note, not an automatic publishing veto.
   Review never creates Jira issues.

### Add screenshots to an AI request

Paste, drop or choose **Add images** beside any AI instruction box: generation, test plans, coverage
checks and refinement. Attach up to 4 PNG, JPEG or WebP images, 10 MB each, and say what Devin should
use them for. Refinement still needs a written instruction. Images are sent to Devin when you submit and
add tokens beyond the estimate. Remove patient or personal data first. A screenshot shows one moment
on one build; it does not confirm expected behavior. If Devin cannot view an image, the request stops
without changing tests.

### Research and cost

| Mode | What happens when you submit |
| --- | --- |
| Automatic | TestFlow recommends saved or live sources based on the request and available evidence. |
| Refresh research | Devin investigates live sources. |
| Saved research only | Devin uses saved evidence. New drafts require a cached description or criteria. Check live coverage separately. |

All three modes use Devin when submitted. Choosing a mode and previewing the estimate are local.
Review the planned calls before submitting. **Activity and usage** shows reported usage; missing
receipts do not mean a run was free. A retry is a new paid request.

**Sources > Explore ticket context > Refresh local evidence** indexes local references without
calling AI. Exclude outdated records or approve corrections there. Excerpts may be sent to Devin
on later requests. Static selectors and AI findings are not device verification.

### Authoring standards

TestFlow uses the [Matrix Linux](standards/MATRIX_TEST_CASE_GOLD_STANDARD_2X_LINUX.md)
and [Xray](standards/XRAY_TEST_CASE_GOLD_STANDARD.md) standards when preparing test drafts.

## Publishing

Use Chrome with authorized Jira and Xray access. Publishing creates new tests only.
Put essential setup in the steps: local preconditions and notes are not exported to Jira.

1. Choose **Publish selected** for up to 50 reviewed, unlinked tests that pass local checks.
   **Publish ready (N)** explicitly limits a mixed batch to eligible tests.
2. Sign in to Chrome if prompted. The initial checks are read-only. Explain or deselect possible
   duplicates. An exact title match blocks creation.
3. Check the exact tests and revisions. **Approve and publish** authorizes a single submission
   for up to 10 minutes. TestFlow checks the created issues and links, imports the steps and
   reads them back. Verified means stored in Xray, not passed on a device.
4. Follow the Jira links after verification. A verified batch can trigger a background sprint
   refresh using Devin. A failed refresh does not mean publication failed.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| Port 8765 is in use or the UI looks stale | Check for active work first. Stop the previous server with Ctrl+C when idle. Rebuild frontend changes and restart for Python changes. |
| Missing or deleted test | Check the filter and **Deleted tests > Restore**. Local deletion hides an unlinked revision without changing Jira. **Revision history** opens an older version as a draft. |
| Interrupted generation or save conflict | Check **Activity and usage**, pending repairs and saved revisions before retrying. A batch can save partially. Closing a dialog does not cancel a run. |
| Uncertain Jira result | Open **View publishing details > Check status in Jira** in the original workspace. Reconcile before retrying. A steps-only retry requires separate approval. Never repeat creation to fix missing steps. |
| Devin cannot access the workspace | Start the CLI interactively in the repository root. Review the trust prompt and accept only if appropriate. See [CLI configuration](docs/ARCHITECTURE.md#cli-configuration). |

## Local data

Keep credentials, browser profiles, test exports, draft inboxes, research caches
and publishing journals out of Git. A fresh checkout does not migrate these.
Do not retry an interrupted publish from a new checkout: reconcile it in the
original workspace first. The local Chrome profile can be shared by checkouts
under the same Windows account. Never run two publishers at once.

For data locations, optional integrations and development tests, see [Architecture](docs/ARCHITECTURE.md).
For planned work and pilot criteria, see the [Roadmap](docs/ROADMAP.md).
