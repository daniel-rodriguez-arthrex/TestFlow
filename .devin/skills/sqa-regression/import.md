## Approved import only

Use arthrex-dev-execute-write and the workspace Playwright-only rules.
Show all Jira fields including owner names, new test **tests** bug, BDD and
exact step CSV. Wait for explicit approval. Recheck duplicate JQL, current
bug/release, authenticated owner and unchanged approved files before submission.
Stop on conflict, changed payload, missing permission or uncertain result.

1. In Playwright MCP open Jira work search > More actions > Import from CSV.
   The observed link is `/secure/BulkCreateSetupPage!default.jspa?externalSystem=com.atlassian.jira.plugins.jim-plugin:bulkCreateCsv&new=true`
   on arthrex.atlassian.net. Use `#csvFile` for the approved one-row bulk CSV,
   `#nextButton`, `#CSV-select-field` (ACTMG2, Enter); confirm `#CSV-select`
   selected option is ACT Matrix Gen 2, UTF-8, comma. Click `#nextButton`.
2. Run `browser_run_code_unsafe` with filename `.devin/skills/sqa-regression/map-fields.js`.
   Compare returned sample values against approved CSV. Do not use hidden submit
   buttons, generated IDs or positional mappings. On mismatch stop. Click
   `#nextButton` to Map values. Check validation; click visible `#nextButton`
   labeled Begin Import once only. Never retry an uncertain write without
   first checking Jira and obtaining explicit retry approval.
3. Read back exactly one new Xray Test via Atlassian MCP. Match summary, fields,
   owner and outward Test link; confirm bug's inverse link. For an empty manual
   test only, append `{testCaseId,xrayKey,csvFile}` to scripts/xray-manifest.json
   (path relative to test-cases, no duplicate IDs/keys). Invoke xray-csv-import;
   workspace rules override REST. Recheck CSV column counts before running from
   scripts: `python xray_csv_batch_import.py --keys <new-key> --no-clear`.
4. Reopen the Xray panel via Playwright. Load All and scroll virtualized rows;
   compare ordered actions, data and expected results against CSV. Report key,
   verified count and discrepancies. If incomplete, reconcile before retrying.
   Never rerun creation to recover a step failure. Import is not test execution.
