---
name: xray-csv-import
description: Import approved TestFlow CSV steps into verified empty Xray Tests with Playwright.
---

1. Confirm the exact batch was approved and each new test's key, summary,
   story link and empty step list were verified. Stop on uncertainty.
2. Check every CSV row against the header using a CSV parser. Keep one local
   `{testCaseId, xrayKey, csvFile}` mapping per test in `scripts/xray-manifest.json`,
   a JSON array with paths relative to `test-cases/`. Stop on conflicting entries.
3. From `scripts/`, run `python xray_csv_batch_import.py --keys <approved-keys> --no-clear`
   with comma-separated approved keys. Use browser sign-in, never REST writes.
4. Read back all steps in Xray. Compare count, order, actions, data and expected
   results. Reconcile discrepancies before any retry; do not recreate tests.
