# TestFlow reliability audit

Scope: local Matrix authoring, evidence, approval and publication workflow, following the
ACTMG2-5371 refinement timeout. This is a review of the working tree, not a release certification.
Line references identify the inspected snapshot. No application behavior changed in this audit.

**Recommendation:** keep drafts and review available. Do not rely on automated publication or
steps-only recovery until P1-P3 are corrected and tested. Do not automatically repeat a paid run.
The first priority is preventing wrong or duplicate writes, then preserving work before validation.

**Evidence:** "reproduced" means an additional offline fault injection, not a production incident.
Publisher probes used `test_publish.PublishTests` with temporary files, a fake Jira, fake importer
and local TestClient. AI probes used mocked process/response boundaries and temporary data.
"Observed" refers to the earlier Streamback incident. "Inspection" is a code path, not a measured failure.
High = possible incorrect external state, lost usable work, or materially wrong evidence. Medium =
misleading status, operational friction or missing safeguards with a manual workaround.

## High priority

### P1. Steps-only retry can verify the wrong test (reproduced)

`publish.py:359-385,387-407,433-438,440-466,479-492`. Reconciliation checks identity, fields
and both links. Retry checks the journal, file, account and empty step list, but not those fields
or links again. Final verification checks steps alone. Only the steps CSV has a stored digest.

- Probe: skip the first fake import, reconcile, change the target summary and remove its story link,
  then approve recovery. Twelve steps were imported and the journal said `verified`.
- Fix: bind approval to both file digests and the target's reviewed fields and links. Re-read them
  before import and before marking verified. Stop on drift, preserving the key for reconciliation.
- Acceptance: change each field, link and file independently between check and retry. Assert zero
  importer calls. Change a link after import and assert mismatch, not verified. Keep the clean retry test.

### P2. Incomplete duplicate checks can authorize a new submission (reproduced)

`jira_chrome.py:204-216`; `publish.py:214-225,247-261,321-324,339-353,468-477`. Search
returns a completeness flag after up to three pages. Exact search, submission recheck and recovery
discard it. A warning about the nearby search explicitly claims full exact-title coverage.

- Probe: return `([], False)` for the searches. Check still issued an approval. Simulate an
  unconfirmed submission older than 120 seconds, then the same incomplete response. The journal
  changed from `unknown` to retryable `absent`. This allows another approval, not an automatic retry.
- Fix: finish exact pagination or keep the result inconclusive. Require complete evidence for an
  absence decision. Separate exact and similar-title status; never infer completeness from elapsed time.
- Acceptance: place the exact match on page four; exercise truncation at check, submit and reconcile.
  Assert no create, no retryable absence, and accurate warnings. Test genuine absence separately.

### P3. Approval can be stale before the first click (reproduced)

`publish.py:206-212,227-261,282-311,313-337`; `app.py:1623-1630`. The live story fingerprint
detects changes after initial check, not changes since authoring. The local revision is checked
before preparing the browser wizard. Preparation can take time; linking uses the current case ID.

- Probe A: replace live ACs before check. Approval was offered without a criteria warning.
- Probe B: save a different local summary in FakeJira's `on_prepare`. The old case was submitted
  and verified; the newer summary was retained but linked to the old submission's key.
  This did not overwrite the newer text. The journal and the current draft now describe different versions.
- Fix: compare normalized ticket criteria to the reviewed snapshot, surface differences for renewed review,
  recheck local revision and story at the last practical point before submission, and persist the approved
  revision with the Jira key. Represent later edits as divergence, not a verified current version.
- Acceptance: change source before check, during preparation and after submit. Require review or stop
  before a write; after a write, retain the correct remote key and both local versions without resubmitting.

### A1. Five-minute cutoff terminates active research and discards completed output (observed and reproduced)

`app.py:455-475,520-601,928-950,1385-1423`; `authoring_context.py:54-66`.
The interactive request, research, synthesis and export share one 300-second wait. There is no
research checkpoint or inactivity signal. The timeout path discards the drained output and the
temporary export is removed in cleanup. A 504 suggests authentication despite a successful sign-in check.

- Streamback: 300.5 seconds in the local usage record, 74 recorded tool calls, last session activity
  about 20 seconds before termination. No final structured result or token receipt was found.
  This proves the cutoff, not whether the next operation would have finished. No known recoverable
  suggestions from this run. Three Reviewed cases remained intact. Unknown cost is not zero.
- Synthetic boundary: a fake timeout carrying a complete marked JSON answer, also returned by the
  final drain, still produced 504. This is a separate failure mode, not evidence that Streamback finished.
- Fix: classify deadline, cancellation, authentication and malformed output separately. Use a bounded
  overall budget per mode and progress signals only where supported. Checkpoint scoped evidence before
  synthesis; validate complete drained output into recovery only, never auto-apply cancelled work.
  Verify process exit, including unsuccessful Windows termination. Do not store raw transcripts.
- Acceptance: fake clock + child fixtures for active, silent, permission wait, completed output during
  shutdown, partial JSON, cancellation, late export and failed termination. Check one invocation,
  accurate status, no orphan, unchanged cases and recoverable validated work. Time alone is not progress.

### A2. Initial generation loses usable answers before repair (reproduced)

`app.py:1177-1243,1583-1616`. Single-case validation failures bypass repair. Multi-case repair
only supports selected fields and replaces invalid values with blanks. The entire response is
validated before saving. Initial-generation inbox JSON is written directly to the final path.

- Probe: one valid story case plus a second with empty priority returned 502, zero saved cases
  and zero repairs. A single bad BDD similarly left no repair. A repairable bad BDD in a pair
  became empty GIVEN/WHEN/THEN lines. Inspection: interruption during JSON write can leave a
  skipped file that blocks a fresh exclusive create.
- Fix: separate ticket/identity checks from authoring issues; quarantine unsafe identities. Retain
  allowed original fields per case, show invalid content for correction and stage valid siblings.
  Publish complete inbox files atomically without replacing an existing run; reconcile staged repairs.
- Acceptance: inject each invalid field, wrong ticket, duplicate ID, failed file write and restart.
  No wrong-ticket save; all safely attributable work available without a new AI call.

### A3. Recovery is not tied to a run (reproduced)

`activity.py:31-43`; `app.py:1288-1302,1311-1334,1476-1496`; `Authoring.tsx:202-231`.
One global slot is overwritten by a new nonempty batch. Empty answers leave the previous slot.
Split execution rejects a whole chunk for an unexpected ID before retaining valid siblings.

- Probe: save a suggestion, return `{}` for a new request against the same revision, simulate idle
  startup. The old suggestion resurfaced. A first chunk containing a valid ID plus an unexpected ID
  returned 502 without storing that chunk's valid suggestion. A second-chunk cancellation returned
  partial results through the success path, which `app.py:1574-1578` labels done.
- Fix: persist run ID, ticket, revisions, plan, chunk outcomes and explicit empty/cancelled results.
  Scope before validating patches, preserve valid siblings and flag unexpected IDs. Dismiss by run,
  not by global slot. Never silently start a later chunk after cancellation.
- Acceptance: alternate tickets, empty results, partial save, mixed IDs, cancellation and restarts;
  assert exact run identity and only confirmed selected revisions can be applied.

### K1. Excluded or stale evidence can survive as derived controls (reproduced)

`research.py:123-158,166-182`; `app.py:1061-1066,1374-1386`; `types.ts:282-327`.
Git results are reused whenever an implementation row exists. Selectors are copied into a separate
record before exclusion filtering. Saved case references are also independent of this filtering.
The browser checks raw research rows rather than the final set selected by the server.

- Probe: substitute a Git scan with an old selector, then change the scan result to empty. Two
  package builds made one scan. Excluding the Git record still delivered the old selector.
  Manual collection can rescan; ordinary planning does not establish freshness.
- Fix: track source revision dependencies on derived facts, invalidate on exclusion/replacement or
  checkout change, and use the same eligible evidence for UI and prompt. Retain user-authored
  references separately with a stale/unverified marker. Do not silently delete them.
- Acceptance: exclude only the parent, change commit, approve a replacement, withdraw team guidance
  and refresh. Check actual serialized input, review UI and read-only connector, not just inventory.

### K2. Publication can omit the only execution instructions (reproduced)

`types.ts:282-345`; `main.tsx:2094-2099,2132-2136`; `Publish.tsx:173-185`;
`publish.py:106-123,136-139`; `../scripts/sqa_regression.py:33-75`.
Execution checks are intentionally advisory. A Reviewed case with `Blocked: missing test data`
was eligible for approval with no check warning. The marker and a source limitation appeared
only in Markdown, neither CSV. The expanded UI explains this, but the authoring prompt explicitly
puts blockers in preconditions. AC mapping counts are not proof of executability.

- Fix: keep drafts editable. At approval show outstanding dependencies and local-only setup next
  to the action. Let the reviewer move necessary setup into an approved exported field or explicitly
  resolve the finding. Do not silently turn assumptions into pass criteria.
- Acceptance: run a generated blocked case through the renderer and fake Jira. A second tester reading
  only the exported test must see required setup; unresolved dependencies must be evident to the approver.

## Medium priority

| ID and evidence | Root cause and impact | Correction and verification |
|---|---|---|
| K3 - Evidence loses qualifiers (reproduced), `research.py:23-28,188-224` | Three version headings with Enabled/Disabled/Enabled became two lines, Enabled/Disabled. Flattening, sorting and deduplicating isolated lines destroys which version they describe. Source counts cannot prove fact retention. | Rank complete sections or table rows with heading, version and caveats. Test conflicting releases and truncation; require each assertion to retain its qualifiers. |
| U1 - Retry and status are ambiguous (inspection), `main.tsx:1139-1159,1338-1350,1771-1774,1850-1858` | Failed refinement routes to general analysis rather than preserving selection, mode and model. A failed POST can stop polling while the backend continues. Global responses lack a request ID. | Reconnect by run ID before offering another paid action. Restore the original settings for explicit retry. Simulate browser disconnect, reload, delayed polling and two tabs. |
| U2 - Step changes lose traceability (inspection), `Authoring.tsx:81-97`; `app.py:1265-1269,1451-1464` | Identical rows retain links only at the same position. Insertion or a result-only edit can clear controls and AC links. The change comparison is limited to authoring fields. | Show a link-loss diff before save. Use stable IDs for unambiguous unchanged rows and ask about ambiguous matches. Test insertion, moves, duplicate rows and result-only edits through save/reload. |
| C1 - Estimated input is not a run cost or limit (inspection), `delivery.py:12-14,59-92`; `activity.py:75-94`; `app.py:502-518,1087-1093,1398-1423` | UTF-8 bytes divided by three excludes live tool payloads, system and output tokens. Generation bypasses the refinement planner. Durable usage keeps totals, not phase or cache breakdown. Unknown requests are counted, but merged receipts can look complete. | Persist per-attempt plan vs reported usage with explicit missing-receipt flags and phase durations. Test one missing receipt in a split run; report known subtotal, not a complete total. |
| P4 - Verification normalizes test data (reproduced comparator), `publish.py:36-40,397-407`; `jira_chrome.py:222-255` | `same('ab  cd','ab cd')` returns true. Readback trims cells and maps literal `None` to empty. Whitespace and literal-input cases can be mislabeled verified. | Separate prose normalization from exact test data. If UI readback cannot distinguish values, mark inconclusive. Exercise repeated spaces, newlines, empty and literal `None`. |
| D1 - Coordination is process-local (inspection), `app.py:240-264,343-351`; `publish.py:65-88,147-174` | Thread locks and in-memory approvals do not coordinate separate servers sharing files/SQLite. A save's revision check and replacement are separate, as are journal read and write. No duplicate production write was observed. | Use a workspace-level job lease or single writer plus atomic revision checks. Race two disposable app instances against one data directory; only one stale-revision save or submission may succeed. |

## Verification record and release gates

- `python -m pytest -q test_app.py test_delivery.py test_knowledge.py test_publish.py test_team_sync.py --tb=short --disable-warnings`:
  64 passed, 19 subtests passed, 1 PostgreSQL test skipped (no configured disposable binaries).
- Strict TypeScript check passed. `npm test` against an isolated local static server serving existing
  `dist`: 5 workflow and 11 browser tests passed. The temporary static server printed a thread exception
  on shutdown after the passing totals. No fresh production bundle or real external integrations were exercised.
- Additional probes above were one-off checks, not permanent regression cases. First convert them
  into failing regression tests, then fix by risk. Keep the existing positive tests for one-use approval,
  revision checks, partial recovery and readback. A passing mock suite is not proof of external behavior.
- Before live validation: test the production build with a scripted CLI child over real stdin/stdout,
  clock-driven tool delays, interrupted files, process restart and two browser tabs. Use 5308 for evidence
  retention, 5462 for unverified hardware claims, 5371 for research budget and 5466 for UI regression.
  No live generation quality score can be inferred from these offline probes.
- Separately approved live gates: one bounded fresh-story research run with receipt comparison;
  device checks of the proposed event/control behavior; disposable PostgreSQL replication; and
  a separately authorized sandbox bulk-create and steps import with independent readback. Do not
  use a production Jira ticket as the first regression fixture.
