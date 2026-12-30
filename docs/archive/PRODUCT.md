# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

SQA engineers at Arthrex. The goal is every SQA team; Matrix Gen 2 is the first and only one supported today. They work at a Windows laptop or desktop with Jira, Xray and the product under test open alongside. Most will use TestFlow without anyone there to explain it.

## Product Purpose

TestFlow takes a sprint ticket to verified test cases in Xray. Three jobs matter equally, and they run in this order:

1. **Find the gap.** See which sprint tickets still need tests.
2. **Write and review.** Draft tests, by hand or with Devin AI, then read and correct every step.
3. **Publish.** Create the reviewed tests in Jira/Xray, linked to the ticket, and prove every step was saved.

Success is an engineer finishing that loop without prompting an AI chat, retyping steps or creating a duplicate.

## Positioning

It publishes and then reads everything back from Jira and Xray, so "published" means checked, not just sent.

## Operating Context

- Jira and Xray Cloud are the regulated systems of record. TestFlow is a local workspace, never a replacement for them.
- Runs locally at 127.0.0.1. Drafts stay on the user's machine until they approve publishing.
- Sprint refresh, ticket preview, generation and refinement use Devin AI and can be expensive. Browsing, editing and Jira writes do not use AI. Verified publishes trigger a separate AI sprint refresh.
- Publishing opens a visible Chrome window. The user may have to sign in there.
- Tests support medical-device software. A wrong or misleading step has real consequences.

## Capabilities and Constraints

- Nothing is written to Jira without a review, a read-only check and a one-use approval.
- Existing Jira tests are never changed. An uncertain result is never resubmitted automatically.
- A mapped criterion or linked test is not proof of coverage or a pass. The interface must not imply that it is.
- Terms: ticket, test case, step, acceptance criterion, draft, reviewed, imported, published.
- Undecided: how other teams' projects, labels, releases and test standards will be configured. Ticket keys, fields and the importer are currently fixed to ACTMG2.

## Product Principles

1. **One next step.** Each screen has a single obvious action that moves the ticket forward. Everything else is quieter or in a menu.
2. **The test content is the screen.** Steps and expected results get the space, not controls.
3. **Say the true state.** Saved, reviewed, published, uncertain and stale are different things and always look different.
4. **Show cost and consequence before the click.** Mark what uses AI and what writes to Jira.
5. **Assume a first-time user.** Plain labels, no knowledge of shortcuts needed.

## Accessibility & Inclusion

Keyboard use throughout, visible focus, text of at least 13px and WCAG AA contrast. State is never shown by color alone. Reduced motion is respected.
