# TestFlow roadmap

[User guide](../README.md) | [Current architecture](ARCHITECTURE.md)

**Goal:** Reduce the time an SQA engineer spends turning a Matrix Gen 2 story into
reviewed, executable tests without losing coverage, inventing behavior or risking a
duplicate Jira write.

These are proposed targets for a single-user Matrix Linux pilot, not measured results or
release approval. The [original reliability audit](archive/RELIABILITY-AUDIT.md) is historical,
not a list of current defects.

## Implementation status

| Workstream | Implemented | Remaining validation |
| --- | --- | --- |
| 1. Recover AI work | Run IDs, checkpoints, repairs, revision history and recoverable batch suggestions | Interrupt and restart a representative run. Check what survives and which requests must be repeated. |
| 2. Execution reliability | Estimates, deadlines, cancellation, progress, usage receipts and retry settings | Compare estimates with actual receipts on long runs, including missing receipts. |
| 3. Knowledge integrity | Versioned evidence, exclusions, corrections, Git freshness checks and traceability warnings | Verify that approved facts survive prompt preparation and appear accurately in executable steps. |
| 4. Publication safety | Revision-bound approvals, duplicate checks, identity checks, CSV fingerprints, readback and reconciliation | Exercise the full path in an approved sandbox, including setup recorded only in local notes. |
| 5. Permanent benchmarks | Focused regression tests for individual failure modes | Deferred. No recurring quality score or release benchmark is established. |

The pilot also includes persistent selections, batch review, reversible deletion, repair
notification fixes and structured coverage assessments.

## Milestone tracker

| ID | Milestone | Proposed lead | Depends on | Status |
| --- | --- | --- | --- | --- |
| M1 | Establish the quality and time baseline | SQA lead | None | Start here |
| M2 | Make startup, data recovery and retries dependable | Engineering | None; parallel with M1 | Open |
| M3 | Produce useful rewrites and identify missing scenarios | SQA + Engineering | M1; M2 before live runs | Open |
| M4 | Make review faster without losing traceability | SQA + UX | M3 | Open |
| M5 | Validate the publication boundary | SQA + Engineering | M2 and M4 | Sandbox approval required |
| M6 | Decide whether to expand the pilot | Product + SQA lead | M1-M5 | Pending evidence |

Close a milestone only when its exit criteria have evidence linked in the decision log.
Record a failed check as a finding, not as a completed milestone. A blocked integration
does not prevent unrelated offline work.

## M1. Establish the baseline

**Question:** How much work does an engineer do today, and what makes a test acceptable?

- [ ] Freeze a local copy of each input story, its acceptance criteria (ACs), starting
  tests and applicable evidence. Identify the build or revision and known unknowns.
- [ ] Have SQA list the expected behaviors, failure conditions and exclusions before
  reading AI output. Use the corrected Datadog tests as a writing reference, not as
  evidence for unrelated features.
- [ ] Measure the manual workflow on the same scope used for the assisted comparison.
  Record hands-on time, elapsed time, corrections and unresolved decisions separately.

| Reference | What to evaluate |
| --- | --- |
| ACTMG2-5308 - Datadog | Independent setup, observable outcomes and preservation of product facts |
| ACTMG2-5371 - Streamback | Existing-suite rewrite, research duration and preservation of original revisions |
| ACTMG2-5022 - Source Thumbnail API | Negative, boundary and recovery analysis when both ACs are already mapped |
| ACTMG2-5462 | Hardware-dependent assertions, unverified controls and evidence limits |
| ACTMG2-5461 - Bootup splash screen | Timing requirements, concise BDD and meaningful test decomposition |
| ACTMG2-5466 | Single-regression workflow, editing and traceability |

**Exit:** SQA has agreed on a reference checklist for each fixture, recorded a manual
baseline for at least three representative workflows, and agreed on the scoring rules below.
No paid run is required to prepare these inputs.

## M2. Protect work and make costs visible

**Question:** Can an engineer trust the workspace after an update or interruption?

- [ ] Detect an occupied port and incompatible frontend/backend versions. Explain how
  to reconnect or restart without opening a second writer or regenerating saved tests.
- [ ] Rehearse backup and restore of case files, deletion markers and SQLite in an
  isolated workspace. Compare IDs, revisions, review status and pending repairs.
- [ ] Simulate a timeout after a complete response, an interrupted multi-request batch,
  a browser reload and two tabs editing the same revision.
- [ ] Compare the planned request count with actual calls and usage receipts. Show
  missing receipts as unknown, not zero. Identify what a retry would repeat.

**Exit:** All four interruption/conflict scenarios pass. No saved revision is silently
overwritten, no completed group is automatically resubmitted, and the restored workspace
matches the baseline. An incompatible instance cannot present skipped files as an empty suite.

## M3. Improve test content and coverage

**Question:** Does the output improve on the original suite, rather than paraphrase it?

- [ ] Compare a Streamback rewrite against its original tests and the M1 checklist.
  Check setup, navigation, observable results, measurable limits and source references.
- [ ] Compare ACTMG2-5022 against its earlier saved-only run with no proposals. Include all saved tests. Examine unavailable sources,
  missing thumbnails and reconnection. For each candidate, identify a saved test, propose
  a supported scenario, explain an exclusion or ask a specific unresolved question.
- [ ] Check hardware-dependent instructions against the intended build. Keep unobserved
  behavior distinct from confirmed device behavior. Do not invent controls or messages.
- [ ] Decide the four-clause BDD policy using the power-cycle example. If adopted, align
  prompts, editor, backend and repair handling without making older saved tests unreadable.
- [ ] For editable fields, uploads and saved settings, apply the
  [input checklist](../standards/XRAY_TEST_CASE_GOLD_STANDARD.md#input-field-checklist).
  Record exclusions and check long values everywhere they render.

**Exit:** Each evaluated suite scores at least 90/100 with no critical failure. Every
in-scope AC has a supported test or an explicit unresolved decision. A negative scenario
must deliberately exercise an adverse condition; a happy-path note alone does not count.
Zero new proposals are acceptable only with evidence-backed reasoning and visible unknowns.

## M4. Reduce review effort

**Question:** Is assisted authoring faster once correction time is included?

- [ ] Observe two SQA engineers independently generate or refine, compare, repair,
  save and review tests. Include a first-time user and a keyboard-only walkthrough.
- [ ] Exercise filtered selections, cancellation, deletion and restoration. Confirm
  users can identify hidden selections and distinguish local changes from external writes.
- [ ] Insert, reorder and replace steps. Check that unambiguous AC and automation links
  survive and that reviewers see ambiguous or lost links before saving.
- [ ] Compare matched manual and assisted workflows. Include prompt preparation,
  investigation, corrections and review. Record unattended AI wait separately.

**Exit:** Both engineers complete the workflow without coaching or unintended changes.
Median hands-on time falls at least 25% across three or more matched comparisons, with
no drop in quality score. Each participant can identify what uses AI and what writes to Jira.

## M5. Validate publication in a sandbox

**Question:** Does Xray contain exactly what the engineer approved?

- [ ] First exercise fake Jira with incomplete searches, duplicates, stale revisions,
  changed links, expired approvals and mismatched step data. Confirm unsafe writes stop.
- [ ] Decide how to handle essential setup that exists only in local notes or preconditions.
  Compare the exported test with the local version before submitting it.
- [ ] With separate authorization, use a disposable sandbox ticket. Review the exact CSV
  batch and approve creation. Check the resulting Jira keys, summaries and story links
  before importing steps through the approved browser workflow.
- [ ] Reconcile an interrupted import. Check that recovery does not create a second test
  or append duplicate steps. Independently compare step order, action, data and expected result.

**Exit:** No unauthorized or duplicate writes. Every verified test matches the approved
target and exported content. Another tester can execute it without access to local notes.
An uncertain result remains unverified until reconciled. If no sandbox is available,
keep automated publishing outside the pilot approval.

## M6. Make the pilot decision

- [ ] Review the scorecards, time comparisons, incidents, unresolved product questions
  and repeat-run costs. Assign an owner to each remaining issue.
- [ ] Record separate decisions for local authoring and external publishing: **expand**,
  **continue limited pilot**, or **hold**. Document scope, rationale and rollback steps.
- [ ] Decide whether to fund the deferred recurring benchmark program. This pilot uses
  a bounded evaluation; it does not introduce scheduled model calls or a multi-team rollout.

**Exit:** A named decision owner records the permitted workflows and supporting evidence.
Do not expand a workflow with unresolved critical failures. Authoring can remain available
while publication is on hold.

## Measurement and evidence

Score each dimension from 0 to 4: **0** absent or wrong, **1** major rewrite,
**2** substantial corrections, **3** minor corrections, **4** acceptable as written.
Score the first assisted output before editing; rescore the reviewed version separately.
Calculate the total as the sum of `weight * rating / 4`.

| Dimension | Weight |
| --- | ---: |
| Functional correctness | 25 |
| Independently executable setup and steps | 20 |
| AC coverage | 15 |
| Negative, edge and recovery coverage | 15 |
| Product evidence and handling of unknowns | 15 |
| BDD and authoring standards | 5 |
| AC and automation traceability | 5 |

**Critical failures override the score:** invented safety-relevant behavior, a false pass
condition, silent loss of saved work or traceability, or an unintended external write.

For each matched comparison, calculate `100 * (manual minutes - assisted minutes) / manual minutes`
using hands-on time and a nonzero manual baseline. Report the median of those percentages.
Record the fixture revision, model, research mode, request count, usage receipt or unknown,
timings, corrections, reviewer and evidence location. Keep sensitive evidence out of this file.

| Milestone | Decision date | Owner | Evidence link | Outcome / blocker |
| --- | --- | --- | --- | --- |
| M1 | - | - | - | - |
| M2 | - | - | - | - |
| M3 | - | - | - | - |
| M4 | - | - | - | - |
| M5 | - | - | - | - |
| M6 | - | - | - | - |

Paid AI runs require explicit approval of the scope and budget. External writes require
separate approval of the exact operation. This plan authorizes neither.
