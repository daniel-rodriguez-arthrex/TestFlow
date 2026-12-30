# Xray Test Case Gold Standard

> TestFlow authoring reference. For publishing, follow [AGENTS.md](AGENTS.md)
> and the [browser import workflow](.devin/skills/xray-csv-import/SKILL.md)
> instead of legacy script or API instructions in this reference.

## Manual tests are UI-first

Write one human action per step. Name the control, the input if needed, and the
visible outcome. For example, verify a saved selection by reopening the screen,
not by inspecting a database. Keep required physical interactions and visible
device outputs in scope.

Do not add SSH, logs, service checks, APIs, database queries or configuration
inspection to manual steps, step data or setup unless explicitly requested or
the workflow cannot be performed or verified through the UI. In that exception,
include only the minimum necessary action, label it "(Engineering verification)"
and explain the need in coverage notes. PR research and selector collection are
authoring activities, not manual test steps. Apply this rule to Markdown and CSV.

**Version:** 1.8  
**Last Updated:** October 29, 2026  
**Purpose:** Standard format for creating Xray test cases in Jira

---

## Project Scope

Shared formatting, BDD, manual-step separation, API handling, and linking rules apply to both Matrix Gen 2 and WALL. Project-specific fields must come from the target project's standard and current Jira metadata, not another project's examples.

| Project | Local Test Case Standard | Project-Specific Fields |
|---------|--------------------------|-------------------------|
| `ACTMG2` 1.x Windows | [Matrix 1.x Windows](MATRIX_TEST_CASE_GOLD_STANDARD_1X_WINDOWS.md) | Matrix labels, components, and confirmed target release |
| `ACTMG2` 2.x Linux | [Matrix 2.x Linux](MATRIX_TEST_CASE_GOLD_STANDARD_2X_LINUX.md) | Matrix labels, components, and confirmed target release |
| `ACTWALL` | [WALL](WALL_TEST_CASE_GOLD_STANDARD.md) | Approved WALL labels and components; confirmed WALL release |

Matrix examples below are ACTMG2-specific unless explicitly identified as shared. Never copy Matrix components, labels, architecture, or version IDs into ACTWALL tests. The WALL project is distinct from Matrix's Wall display layout.

---

## Required Fields

### Summary
**Format:** `[Feature Prefix] - [Test Case Title]`

**Examples:**
- `Color Coded External Apps - Verify Color Assignment for Eight External Apps`
- `Dual Touchscreen - Verify State Synchronization for Routing Changes`
- `Permanent Pairing - Verify Vision Device Revocation`

**Guidelines:**
- Use feature-specific prefix for grouping (helps with filtering/searching)
- Keep title descriptive but concise
- Use title case

---

### Description
**Format:** Scenario + BDD statements only

```markdown
Scenario: [Brief description of what is being tested - 1 sentence]

GIVEN [initial state]
WHEN [action performed]
THEN [expected outcome]
AND [additional outcome if needed]
```

**Example:**
```markdown
Scenario: Verify that external app tile colors persist and remain consistent after Matrix application restart

GIVEN External app colors have been established and recorded  
WHEN I close and relaunch Matrix application  
THEN All external app tiles display the same colors as before application restart  
AND Color assignments remain consistent with initial configuration
```

**BDD Guidelines:**
- Maximum 4 statements total (GIVEN, WHEN, THEN, optionally one AND)
- Keep concise - detailed steps belong in manual test steps or CSV files
- Combine actions in WHEN rather than using multiple WHEN/AND
- Combine outcomes in THEN rather than using multiple AND

---

### Priority
**Valid Values:**
- `Critical` (ID: 10000) - **Top priority; release-blocking and core functionality**
- `Major` (ID: 3)
- `Minor` (ID: 4) - **Default for most test cases**
- `Idea` (ID: 10001)

**Usage:**
- Use `Minor` for standard feature tests (default)
- Use `Major` for important feature tests
- Use `Critical` for release-blocking scenarios, core functionality, and critical regression tests

---

### Labels
**Matrix Gen 2 Labels:**
- `MG2_ExternalApps`
- `MG2_DualTouchscreen`
- `MG2_PermanentPairing`
- `MG2_VisionCameraControl`
- `MG2_Configuration`

**Guidelines:**
- Use ONE primary feature label (avoid label proliferation)
- Do not create sub-feature labels (e.g., avoid `MG2_ColorCodedExternalApps`)
- Labels should match Jira story labels for easy linking
- For ACTWALL, use approved WALL feature labels. `Wall_CasePhases` is a verified case-phases example, not a default for all WALL tests.
- Inspect the source story or bug and search existing feature coverage before choosing a label. Reuse a semantic match with exact spelling; create a new feature label only when no suitable match exists and its necessity and naming are confirmed. Do not copy unrelated labels wholesale.

---

### Issue Type
**Type:** `Xray Test` (ID: 16295)

---

### Fix Version
**CRITICAL:** Always set Fix Version to the confirmed active release for the **target project**, never a legacy/completed release or another project's version.

**Matrix reference:** `Matrix Gen 2 2.0.0` (ID: `23626`), recorded August 13, 2026; reverify before use.

**WALL reference:** `Wall 1.0.0` (ID: `28192`), observed October 13, 2026 on recent ACTWALL tests as unreleased and not archived; reverify intended release before use.

**Deprecated — DO NOT USE:**
- `Matrix Gen 2 1.6.0` (ID: `15038`) — legacy 1.x Windows dual-touchscreen release; no longer under active development

**How to verify before creating tests:**
1. Run a JQL query for recently created issues in the target project (`ORDER BY created DESC`) and inspect their `fixVersions` to confirm which version is actively being used.
2. If unsure, ask the user rather than assuming a hardcoded version ID, since fix versions change over time as releases ship.

**Usage:**
```javascript
additional_fields: {
  "fixVersions": [{"id": "23626"}]
}
```

---

## Optional Fields

### Field Completion Expectations

"Optional" here means Jira may permit creation without the field, not that it should be ignored. Populate every applicable field with confirmed information: sprint, assignee, team, components, release, functional classification, automation status, hierarchy, and external references where supported by the target project.

Explicitly set priority rather than relying on Jira's default. Confirm the test-work sprint; do not blindly inherit a development sprint or choose an arbitrary active sprint. Use current project metadata for field IDs, allowed values, and write payloads.

Record each unfilled field locally with a reason: not applicable, not scheduled, unknown pending confirmation, or unavailable due to permissions/tooling. Never fabricate values or copy unrelated bug-only fields to make a test look complete. Follow the target project's standard for which fields block completion; ACTWALL's detailed checklist is in [WALL_TEST_CASE_GOLD_STANDARD.md](WALL_TEST_CASE_GOLD_STANDARD.md).

### Components
**Matrix Gen 2 Only:**
- `matrix-app` - Default component for most test cases
- `matrix-api` - Add when test involves MatrixAPI service, configuration files, or backend functionality

**Other Available Components:**
- `Matrix Configuration`
- `NIS`
- `Documentation`

**Guidelines:**
- For ACTMG2, always add `matrix-app` component
- Add `matrix-api` if test involves service configuration, API endpoints, or backend behavior
- Multiple components allowed when test crosses boundaries
- For ACTWALL, use current WALL components relevant to the tested surface. Verified examples are `Controller` (ID `20780`) and `API` (ID `20747`); neither is mandatory for every WALL test. Do not add Matrix components by default.

### Test Type (Custom Field)
- `Functional` - Most common
- `Integration`
- `Workflow`
- `Performance`
- `Negative`

### Automation (Custom Field)
- `Never` - Manual only
- `Candidate` - Could be automated
- `InProgress` - Automation in development
- `Automated` - Fully automated

---

## Test Steps

**For manual tests:**
- Keep steps explicit and detailed in the local CSV (`Step,Action,Data,Expected Result`)
- **Always import the CSV steps automatically into every new or updated Xray Test.** Do not type steps by hand and do not rely on an attachment.
  - Use `scripts/Sync-AllXraySteps.ps1` when `XRAY_CLIENT_ID`, `XRAY_CLIENT_SECRET`, `JIRA_EMAIL` and `JIRA_API_TOKEN` are all set.
  - Otherwise use the `xray-csv-import` skill (`.devin/skills/xray-csv-import`, Playwright): add `{testCaseId, xrayKey, csvFile}` entries to `scripts/xray-manifest.json`, validate column counts with a CSV parser, then run `python scripts/xray_csv_batch_import.py --keys <KEYS>`. Add `--no-clear` for brand-new issues with no steps.
  - After the import, confirm the saved step count, content and order match the CSV, and report any per-ticket failure.

**Note:** Test steps are NOT included in the Description field - they are managed separately in Xray's test step interface, populated by the import above

---

## Negative and Edge Case Coverage

Every story that adds or changes user input, configuration, or saved state needs negative and edge case tests in addition to the happy path. A test plan with only positive tests is incomplete.

### Required Coverage per Story

- **Positive:** the happy path of each acceptance criterion.
- **Negative:** invalid, missing, unauthorized, and out-of-order input or actions. Each test verifies the specified error and that saved data is unchanged.
- **Edge:** boundaries, longest and shortest values, empty and large data sets, and interruptions such as Cancel, navigating away, reload, reboot, or network loss, where applicable.

When the story does not define a limit, format, or error message, take the observed value from the application reference or front-end validation and flag it as an ambiguity for the PO. Do not invent limits or messages.

### Input Field Checklist

For every editable field in scope, cover each category below or record in Notes why it does not apply.

| Category | Values to Test | Expected Result |
|----------|----------------|-----------------|
| Required | Empty; spaces only; tabs or line breaks only | Required error shown; Save disabled or rejected |
| Length boundary | min-1, min, max, max+1; far over max by paste | min and max accepted; outside values rejected with a clear message. Record whether typing is blocked (`maxlength`) or a message is shown |
| Max-length rendering | Max-length value with long words and multiple lines | Full value shown without clipping, overlap, or overflow everywhere it renders: editor, preview, saved value after reload, other screens, and physical display or output |
| Format and type | Letters in numeric fields; invalid IP, email, date, or time; negative, decimal, or leading-zero numbers | Rejected with a field-specific message |
| Range | Below min, min, max, above max for numbers, dates, and times | Boundaries accepted; outside values rejected |
| Special characters | Accents, emoji, quotes, `&`, `<`, `>`, non-Latin and right-to-left text | Saved and displayed unchanged |
| Markup and injection | `<script>`, HTML tags, `' OR 1=1 --`, `{{7*7}}`, `../` | Shown as literal text; nothing executes; no server error |
| Whitespace | Leading and trailing spaces, repeated spaces, line breaks | Trimmed or preserved as specified, and the same in preview and saved value |
| Paste | Pasted over-limit or invalid text | Same validation as typed input |
| Persistence | Save then reload; Cancel or Discard; navigate away | Saved value is exact; unsaved changes are discarded |
| Field combinations | One valid and one invalid field; dependent fields | Save stays disabled until every field is valid |

For file uploads, also cover a supported type, an unsupported type, a renamed extension, a zero-byte file, exactly the maximum size, over the maximum size, a corrupted file, and cancelling mid-upload.

### Writing These Tests

- Group values for the same field that share one expected result into one test, using a Scenario Outline or listing the values in Data. Split tests when the expected results differ, such as accepted versus rejected values.
- Put exact values or sized placeholders in Data, for example `<MSG_1000>` = exactly 1000 characters, and state how to generate them.
- Verify the absence of side effects for rejected input: nothing saved, the previous value retained, and no unexpected request or server error.
- A boundary test is not complete when validation merely accepts the max value. Also verify the max value displays correctly wherever it renders. ACTWALL-1472 checked the 1000-character limit but not the preview, so the preview clipping in ACTWALL-1579 was not caught.
- Set Test Type to `Negative` for tests whose main purpose is rejecting invalid input.

---

## Linking Strategy

### Link to Stories and Bugs
- Every test case must directly link to each user story or bug it was built to verify using the **"Test"** link type.
- A bug regression test must link to the bug, and to the originating story when it also verifies that story's acceptance criteria.
- Multiple tests can link to the same source issue; one test can link to multiple source issues when its coverage justifies each link.
- Labels, description mentions, epic hierarchy, and Test Plan membership do not replace direct source links.
- Check for duplicate links and verify both directions after creation. Verify Xray requirement coverage separately; a Jira bug link does not guarantee that bugs are configured as Xray requirements.

**CRITICAL — Link Direction:**

The "Test" link type has two sides:
- `inward` = "is tested by" (the story side)
- `outward` = "tests" (the test case side)

The **test case tests the source story or bug**, so:
- `inwardIssue` = the **test case** (e.g. `ACTORC-2084`)
- `outwardIssue` = the **story** (e.g. `ACTORC-1646`)

When calling `createIssueLink`, always use this pattern:
```json
{
  "cloudId": "arthrex.atlassian.net",
  "type": "Test",
  "inwardIssue": "ACTORC-XXXX",
  "outwardIssue": "ACTORC-YYYY"
}
```
Where `ACTORC-XXXX` = test case and `ACTORC-YYYY` = story.

**Verification:** On the story ticket, the test cases should appear under "is tested by". On the test case ticket, the story should appear under "tests".

### Link to Test Plans
- Add tests to appropriate cycle test plans for the **current active** Fix Version (see Fix Version section)
- Example: `Matrix Gen 2 2.0 - Cycle 1 Core Functionality`
- For ACTWALL, select the confirmed WALL plan for the intended release; do not reuse Matrix plans.

### Link to Test Sets
- Group related tests into test sets for organized execution
- Example: `External Apps Test Set`, `Dual Touchscreen Test Set`

---

## API Creation Example

### Using Jira REST API Directly
```json
{
  "fields": {
    "project": {"key": "ACTMG2"},
    "issuetype": {"name": "Xray Test"},
    "summary": "Color Coded External Apps - Verify Color Assignment for Eight External Apps",
    "description": "Scenario: Verify that eight different external apps are automatically assigned eight distinct colors to help users quickly identify apps by color\n\nGIVEN Matrix system has 8 external apps configured in matrix.api.config.json\nWHEN I navigate to External Apps tab on Matrix UI\nTHEN Each of the 8 external app tiles displays a unique color\nAND No two apps share the same color",
    "priority": {"id": "4"},
    "labels": ["MG2_ExternalApps"]
  }
}
```

### Using Atlassian MCP (mcp1_createJiraIssue)

**CRITICAL:** When using the Atlassian MCP `createJiraIssue` tool, you MUST use the `additional_fields` parameter for:
- Custom fields (like `customfield_12000`)
- Priority
- Labels
- Components

**Custom fields that are text areas (like End User Impact) MUST be in Atlassian Document Format (ADF)**, not plain text strings.

```javascript
// Example for creating an Xray Test
mcp1_createJiraIssue({
  cloudId: "arthrex.atlassian.net",
  projectKey: "ACTMG2",
  issueTypeName: "Xray Test",
  summary: "Color Coded External Apps - Verify Color Assignment for Eight External Apps",
  description: "Scenario: Verify that eight different external apps are automatically assigned eight distinct colors to help users quickly identify apps by color\n\nGIVEN Matrix system has 8 external apps configured in matrix.api.config.json\nWHEN I navigate to External Apps tab on Matrix UI\nTHEN Each of the 8 external app tiles displays a unique color\nAND No two apps share the same color",
  additional_fields: {
    "priority": {"name": "Minor"},
    "labels": ["MG2_ExternalApps"],
    "components": [{"name": "matrix-app"}]
  },
  contentFormat: "markdown"
})
```

**For Bug issues in ACTMG2, the `customfield_12000` (End User Impact) is REQUIRED and must be in ADF format:**

```javascript
// Example for creating a Bug with required End User Impact field
mcp1_createJiraIssue({
  cloudId: "arthrex.atlassian.net",
  projectKey: "ACTMG2",
  issueTypeName: "Bug",
  summary: "Routing - Display Source Name Instead of Internal ID",
  description: "**Steps to Reproduce:**\n1. Navigate to Routing tab\n2. Route a source\n\n**Expected Result:**\nSource name displayed\n\n**Actual Result:**\nInternal ID displayed",
  additional_fields: {
    "customfield_12000": {
      "type": "doc",
      "version": 1,
      "content": [
        {
          "type": "paragraph",
          "content": [
            {
              "type": "text",
              "text": "Users cannot identify which source is routed, causing confusion during setup."
            }
          ]
        }
      ]
    },
    "priority": {"name": "Major"},
    "labels": ["MG2_Routing"],
    "components": [{"name": "matrix-app"}]
  },
  contentFormat: "markdown"
})
```

---

## Common Mistakes to Avoid

### ❌ DON'T:
1. Include Feature, Preconditions, Test Steps, or Expected Outcomes sections in Description
2. Use multiple feature labels (e.g., both `MG2_ExternalApps` and `MG2_ColorCodedExternalApps`)
3. Use "High/Medium/Low" priority names (use numeric IDs or exact names)
4. Put test case ID prefixes in summary (e.g., "TC-EXT-001:")
5. Write BDD with more than 4 statements
6. Include test steps in Description field
7. Pass description text with literal `\n` escape sequences — this renders as plain text instead of line breaks in Jira
8. Use em dashes (—) or parentheses in Description — use plain prose instead
9. **Pass `inwardIssue: story, outwardIssue: testCase` when linking** — this is backwards and results in the story appearing as "is tested by" the test case, which is incorrect. Always put the test case as `inwardIssue` and the story as `outwardIssue`.
10. **Forget to use `additional_fields` parameter when using Atlassian MCP** — Priority, labels, components, and custom fields MUST go in `additional_fields`, not as separate parameters
11. **Pass custom text area fields (like End User Impact) as plain strings** — They MUST be in ADF format with `{"type": "doc", "version": 1, "content": [{"type": "paragraph", "content": [{"type": "text", "text": "..."}]}]}`
12. **Set Fix Version to a stale/legacy version (e.g. `Matrix Gen 2 1.6.0`) out of habit or by copying an old example** — Always confirm the current active version first (see Fix Version section); this is especially likely to go wrong when the platform has moved on (e.g. 1.x Windows to 2.x Linux) but old examples/tickets still reference the old version
13. **Plan only happy-path tests, or stop a max-length test at the validation message** — Cover the Input Field Checklist in Negative and Edge Case Coverage, and verify max-length values everywhere they render

### ✅ DO:
1. Use only Scenario + BDD format in Description
2. Use single primary feature label matching story labels
3. Use correct priority values (Minor = ID 4 as default; Critical = ID 10000 for release-blocking/core functionality)
4. Use descriptive feature prefix in summary for grouping
5. Keep BDD concise with combined actions/outcomes
6. Import test steps automatically from the local CSV (see Test Steps); never leave steps as an attachment only
7. After creating a Jira issue via API, always immediately call `editJiraIssue` with `fields.description` containing real newlines to ensure the description renders correctly in Jira

---

## Workflow

1. **Plan coverage** for each story: positive, negative and edge cases, with the Input Field Checklist applied to every editable field in scope (see Negative and Edge Case Coverage)
2. **Create local test case** following the target project's standard in Project Scope; use WALL_TEST_CASE_GOLD_STANDARD.md for ACTWALL
3. **Extract Scenario and BDD** from local markdown file
4. **Create Xray test** via API or Jira UI with minimal description
5. **Link to every source story or bug** using the "Test" relationship and verify both directions
6. **Rename local files to the Jira key**: rename the Markdown and step CSV to `<JIRA-KEY>-<Title>`, update the H1 and set the manifest entry's `testCaseId` and `xrayKey` to the key with the new `csvFile` path
7. **Import CSV steps automatically** with `Sync-AllXraySteps.ps1`, or with the `xray-csv-import` skill when API credentials are unavailable, then verify the count, content and order
8. **Add to test plan** for execution tracking

---

## Updates and Revisions

| Date | Version | Changes |
|------|---------|---------|
| 2026-02-04 | 1.0 | Initial gold standard created |
| 2026-04-08 | 1.1 | Added rule: always use editJiraIssue after createJiraIssue to fix description rendering; never pass literal \n escape sequences; never use em dashes |
| 2026-07-09 | 1.2 | Added Atlassian MCP usage guide with `additional_fields` parameter; documented ADF format requirement for custom text area fields; added Bug creation example with required `customfield_12000` (End User Impact) |
| 2026-08-13 | 1.3 | Added required Fix Version section (current active: `Matrix Gen 2 2.0.0` / ID `23626`); flagged `Matrix Gen 2 1.6.0` (ID `15038`) as deprecated; added Common Mistake entry after 5 test cases were created with the wrong stale fix version |
| 2026-10-13 | 1.4 | Added ACTWALL scope and linked WALL standard; separated Matrix-specific labels, components, release references, and test plans from shared rules. |
| 2026-10-13 | 1.5 | Added mandatory source story/bug links, reuse-first label expectations, explicit priority, and applicable-field completion with sprint/ownership and omission reporting. |
| 2026-10-15 | 1.6 | Made automatic CSV step import mandatory for every new or updated Xray Test: the REST sync script when credentials exist, otherwise the `xray-csv-import` Playwright skill, followed by verification. |
| 2026-10-15 | 1.7 | Added Workflow step to rename local Markdown and step CSV files to the Jira key after creation, with matching H1 and manifest entry. |
| 2026-10-29 | 1.8 | Added Negative and Edge Case Coverage: required positive, negative and edge tests per story, an Input Field Checklist (required, length boundaries, max-length rendering, format, range, special characters, injection, whitespace, paste, persistence, combinations, uploads), and a rule to verify max-length values everywhere they render, after ACTWALL-1579. |
