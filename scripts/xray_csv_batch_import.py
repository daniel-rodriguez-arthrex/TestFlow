"""
xray_csv_batch_import.py
Reusable CLI tool that batch-imports CSV test steps into Xray Cloud test
issues via Playwright browser automation (the "From csv..." import dialog),
for when Xray API credentials (XRAY_CLIENT_ID/XRAY_CLIENT_SECRET) are not
available. TestFlow uses this browser workflow for approved step imports.

This is a generalized, CLI-parameterized version of the proven
xray_import_steps.py flow (persistent Chrome profile for SSO session reuse,
robust cross-origin iframe/dialog discovery, CSV-header-aware column
mapping, validate-before-import). It is data-driven off
scripts/xray-manifest.json so any batch of {testCaseId, xrayKey, csvFile}
entries can be run without editing code.

Usage:
    # Import steps for specific test case IDs (comma-separated)
    python xray_csv_batch_import.py --ids TC-NMS-010,TC-NMS-011

    # Import steps for specific Xray issue keys instead
    python xray_csv_batch_import.py --keys ACTMG2-4862,ACTMG2-4863

    # Import everything under a manifest testCaseId prefix
    python xray_csv_batch_import.py --prefix TC-NMS-01

    # Use a different manifest / test-cases root (e.g. a different project)
    python xray_csv_batch_import.py --ids TC-NMS-010 \
        --manifest scripts/xray-manifest.json --test-cases-dir test-cases

    # Skip the "delete existing steps" pass (faster if issues are brand new)
    python xray_csv_batch_import.py --ids TC-NMS-010 --no-clear

First run (or whenever the persisted SSO session has expired) opens a
visible Chrome window and pauses for you to log in to Jira; the session is
then cached in scripts/.chrome-profile/ so subsequent runs can go straight
through, including with --headless.
"""

import argparse
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

SCRIPT_DIR = Path(__file__).parent
JIRA_BASE = "https://arthrex.atlassian.net"
SCREENSHOTS = True


def find_xray_frame(page, timeout=20):
    """Find the Xray Forge app's main test-issue-panel iframe on the Jira issue page.

    Confirmed by direct inspection (2026-08-05) that this Jira instance's Xray
    install is the newer Forge app, hosted on a per-org CDN under
    *.cdn.prod.atlassian-dev.net, NOT the older xray.cloud.getxray.app Connect
    app the original ORC playbook assumed. The main panel iframe's src
    contains "test-issue-panel" (and NOT "-modals", which is the import
    dialog's iframe - see find_dialog_frame).
    """
    deadline = time.time() + timeout
    while time.time() < deadline:
        for frame in page.frames:
            url = frame.url
            if "test-issue-panel" in url and "test-issue-panel-modals" not in url:
                return frame
        time.sleep(0.5)
    return None


def find_dialog_frame(page, timeout=10):
    """Find the "Import Steps From CSV" modal's iframe (test-issue-panel-modals)."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        for frame in page.frames:
            if "test-issue-panel-modals" in frame.url:
                return frame
        time.sleep(0.4)
    return None


def delete_all_steps(page):
    """Delete all existing manual steps so the 'Import' option is offered again."""
    for i in range(60):
        frame = find_xray_frame(page, timeout=8)
        if not frame:
            break

        is_placeholder = frame.evaluate("""() => {
            const rows = document.querySelectorAll('tr.step-row, [class*="step-row"], [data-testid*="step"]');
            if (rows.length === 0) return true;
            return rows[0].innerText.trim() === '';
        }""")
        has_delete = frame.evaluate("() => !!document.querySelector('button.step-actions-delete')")
        if not has_delete or is_placeholder:
            break

        frame.evaluate("""() => {
            const btn = document.querySelector('button.step-actions-delete');
            if (btn) btn.click();
        }""")
        page.wait_for_timeout(1000)

        frame = find_xray_frame(page, timeout=5)
        if not frame:
            break

        deadline = time.time() + 8
        while time.time() < deadline:
            clicked = frame.evaluate("""() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const del = btns.find(b => b.textContent.trim() === 'Delete' && b.offsetParent !== null);
                if (del) { del.click(); return true; }
                return false;
            }""")
            if clicked:
                break
            time.sleep(0.3)

        page.wait_for_timeout(1500)
        print(f"      Step {i + 1} deleted", flush=True)


def goto_issue(page, xray_key, timeout_s=20):
    try:
        page.goto(f"{JIRA_BASE}/browse/{xray_key}", wait_until="commit", timeout=timeout_s * 1000)
    except Exception:
        pass
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        if "atlassian.net" in page.url:
            break
        time.sleep(0.5)
    page.wait_for_load_state("load", timeout=timeout_s * 1000)
    page.wait_for_timeout(3000)
    page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
    page.wait_for_timeout(2000)
    page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
    page.wait_for_timeout(1000)


def click_by_role(frame, role, name, timeout=15000):
    """Click the first visible, enabled element with an exact accessible role+name."""
    loc = frame.get_by_role(role, name=name, exact=True).first
    loc.wait_for(state="visible", timeout=timeout)
    try:
        loc.click(timeout=5000)
    except Exception:
        loc.evaluate("(el) => el.click()")


def select_react_select_option(page, dialog_frame, input_id, option_text):
    """Open a react-select combobox and choose the option matching option_text exactly.

    Clicking the input directly is unreliable here: a sibling "singleValue"
    label div sits on top of it and intercepts pointer events. Focusing +
    clicking via evaluate() bypasses that. The menu itself only opens on
    ArrowDown (a plain click does not open it). Options are matched by exact
    text rather than a fixed index because already-used columns (e.g. once
    "Action" is picked, it disappears from later rows' menus), which shifts
    indices row to row.
    """
    input_loc = dialog_frame.locator(f"#{input_id}")
    input_loc.wait_for(state="visible", timeout=15000)
    input_loc.evaluate("(el) => { el.focus(); el.click(); }")
    page.wait_for_timeout(300)
    page.keyboard.press("ArrowDown")
    page.wait_for_timeout(400)
    clicked = input_loc.evaluate(
        """(el, text) => {
            const doc = el.ownerDocument;
            const opts = Array.from(doc.querySelectorAll('[id^="react-select-"][id*="-option-"]'));
            const opt = opts.find(o => o.textContent.trim() === text);
            if (opt) { opt.click(); return true; }
            return false;
        }""",
        option_text,
    )
    page.wait_for_timeout(300)
    if not clicked:
        raise RuntimeError(f"Could not find option '{option_text}' for #{input_id}")


def import_steps(page, xray_key, csv_path: Path, clear_existing: bool):
    print(f"  -> {JIRA_BASE}/browse/{xray_key}")
    goto_issue(page, xray_key)

    xray_frame = find_xray_frame(page, timeout=25)
    if not xray_frame:
        frame_urls = [f.url for f in page.frames]
        debug_dir = SCRIPT_DIR / ".debug"
        debug_dir.mkdir(exist_ok=True)
        shot_path = debug_dir / f"{xray_key}-no-xray-frame.png"
        try:
            if not SCREENSHOTS:
                raise RuntimeError("Screenshots are off")
            page.screenshot(path=str(shot_path), full_page=True)
        except Exception:
            shot_path = None
        print(f"    [debug] frames on page: {frame_urls}", flush=True)
        if shot_path:
            print(f"    [debug] screenshot saved: {shot_path}", flush=True)
        raise RuntimeError("Xray iframe not found")

    # The panel's iframe can exist in the DOM before its lazy-loaded content
    # (the Import button etc.) has actually mounted, especially once the page
    # already has a scrolled-past Test Steps section. Scroll the iframe
    # element itself into view (not just window.scrollTo) and give it extra
    # time to finish rendering before looking for the Import control.
    try:
        frame_element = xray_frame.frame_element()
        frame_element.scroll_into_view_if_needed(timeout=10000)
    except Exception:
        pass

    # Poll (rather than a fixed sleep) until the panel has actually mounted
    # real content - either existing step rows or the Import control itself.
    # A fixed short wait was observed to race ahead of the lazy-loaded panel
    # on some issues, causing a false "0 existing steps" read and then a
    # timeout looking for Import.
    ready_deadline = time.time() + 12
    while time.time() < ready_deadline:
        ready = xray_frame.evaluate("""() => {
            return !!document.querySelector('button.step-actions-delete') ||
                   Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim() === 'Import');
        }""")
        if ready:
            break
        page.wait_for_timeout(500)

    if clear_existing:
        step_count = len(xray_frame.query_selector_all("button.step-actions-delete"))
        if step_count > 0:
            print("    Deleting existing step(s)...", flush=True)
            delete_all_steps(page)
            page.wait_for_timeout(2000)
            print("    Reloading page after deletion...", flush=True)
            goto_issue(page, xray_key)
            xray_frame = find_xray_frame(page, timeout=15)
            if not xray_frame:
                raise RuntimeError("Xray iframe not found after page reload")

    # Header CSV-header-aware column mapping (handles both 3- and 4-col CSVs)
    header = csv_path.read_text(encoding="utf-8").splitlines()[0].lower()
    has_step_col = header.startswith("step,") or ",step," in header
    if has_step_col:
        column_map = [
            ("react-select-3-input", "Action*"),
            ("react-select-4-input", "Data"),
            ("react-select-5-input", "Expected Result"),
        ]
    else:
        column_map = [
            ("react-select-2-input", "Action*"),
            ("react-select-3-input", "Data"),
            ("react-select-4-input", "Expected Result"),
        ]

    # Up to 2 attempts: a stale dialog can keep showing a CSV-parse error from
    # a previous file even after selecting a new (valid) one; reopening a
    # fresh dialog clears that state (observed directly, not theoretical).
    last_error = None
    for attempt in range(2):
        click_by_role(xray_frame, "button", "Import")
        page.wait_for_timeout(1000)
        click_by_role(xray_frame, "menuitem", "From csv...")
        page.wait_for_timeout(1500)

        dialog_frame = find_dialog_frame(page, timeout=10)
        if not dialog_frame:
            raise RuntimeError("Import dialog iframe not found (test-issue-panel-modals)")

        file_input = dialog_frame.locator('input[type="file"]').first
        file_input.wait_for(state="attached", timeout=20000)
        file_input.set_input_files(str(csv_path))
        page.wait_for_timeout(1200)

        parse_error = dialog_frame.locator('text=Error parsing CSV file')
        if parse_error.count() > 0 and parse_error.first.is_visible():
            last_error = dialog_frame.evaluate("() => document.body.innerText.slice(0, 300)")
            print(f"    CSV dialog showed a stale/parse error, reopening fresh (attempt {attempt + 1})...", flush=True)
            click_by_role(dialog_frame, "button", "Cancel")
            page.wait_for_timeout(1000)
            continue

        click_by_role(dialog_frame, "button", "Next")
        page.wait_for_timeout(1500)

        for input_id, option_text in column_map:
            select_react_select_option(page, dialog_frame, input_id, option_text)

        click_by_role(dialog_frame, "button", "Validate")
        page.wait_for_timeout(3000)

        validate_text = dialog_frame.evaluate("() => document.body.innerText.slice(0, 400)")
        if "No problems" not in validate_text:
            raise RuntimeError(f"Validation failed: {validate_text[:250]}")

        click_by_role(dialog_frame, "button", "Import Steps")
        page.wait_for_timeout(3000)
        return "OK"

    raise RuntimeError(f"CSV parse error persisted after retry: {last_error}")


def load_targets(manifest_path: Path, ids, keys, prefix):
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if ids:
        wanted = set(ids)
        return [e for e in manifest if e["testCaseId"] in wanted]
    if keys:
        wanted = set(keys)
        return [e for e in manifest if e["xrayKey"] in wanted]
    if prefix:
        return [e for e in manifest if e["testCaseId"].startswith(prefix)]
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--ids", help="Comma-separated testCaseId values to import (e.g. TC-NMS-010,TC-NMS-011)")
    parser.add_argument("--keys", help="Comma-separated Xray issue keys to import (e.g. ACTMG2-4862,ACTMG2-4863)")
    parser.add_argument("--prefix", help="Import every manifest entry whose testCaseId starts with this prefix")
    parser.add_argument("--manifest", default=str(SCRIPT_DIR / "xray-manifest.json"), help="Path to the manifest JSON")
    parser.add_argument("--test-cases-dir", default=str(SCRIPT_DIR.parent / "test-cases"), help="Root directory CSV paths are resolved against")
    parser.add_argument("--no-clear", dest="clear_existing", action="store_false", help="Do not delete existing steps before importing")
    parser.add_argument("--headless", action="store_true", help="Run headless (only reliable once the Chrome profile has a valid, unexpired SSO session)")
    parser.add_argument("--first-issue", default=None, help="Issue key to open first for login (defaults to the first target)")
    parser.add_argument("--profile-dir", default=str(SCRIPT_DIR / ".chrome-profile"), help="Persistent Chrome profile directory to use (default: scripts/.chrome-profile). Point this at a cloned copy of your real Chrome profile to reuse its cookies without needing to log in again.")
    parser.add_argument("--no-screenshots", dest="screenshots", action="store_false", help="Do not save debug screenshots on failure")
    args = parser.parse_args()
    global SCREENSHOTS
    SCREENSHOTS = args.screenshots

    if not (args.ids or args.keys or args.prefix):
        parser.error("Specify one of --ids, --keys, or --prefix")

    manifest_path = Path(args.manifest)
    test_cases_dir = Path(args.test_cases_dir)
    ids = [s.strip() for s in args.ids.split(",")] if args.ids else None
    keys = [s.strip() for s in args.keys.split(",")] if args.keys else None

    targets = load_targets(manifest_path, ids, keys, args.prefix)
    if not targets:
        print("No matching manifest entries found.")
        sys.exit(1)

    print(f"\nBatch importing steps for {len(targets)} Xray test(s)...")
    for t in targets:
        print(f"  {t['testCaseId']} -> {t['xrayKey']} ({t['csvFile']})")

    ok_list, fail_list = [], []
    user_data_dir = Path(args.profile_dir)
    user_data_dir.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as pw:
        context = pw.chromium.launch_persistent_context(
            str(user_data_dir),
            headless=args.headless,
            channel="chrome",
            no_viewport=True,
            args=["--start-maximized", "--force-device-scale-factor=0.6"],
        )
        page = context.pages[0] if context.pages else context.new_page()

        first_issue = args.first_issue or targets[0]["xrayKey"]
        try:
            page.goto(f"{JIRA_BASE}/browse/{first_issue}", wait_until="commit", timeout=15000)
        except Exception:
            pass
        page.wait_for_timeout(3000)

        def looks_logged_in(verbose=False):
            url = page.url
            if any(k in url for k in ["/login", "okta.com", "microsoft.com/adfs", "auth/"]):
                if verbose:
                    print(f"    [check] url={url} -> looks like a login/SSO page", flush=True)
                return False
            if "atlassian.net" not in url:
                if verbose:
                    print(f"    [check] url={url} -> not on atlassian.net", flush=True)
                return False
            if verbose:
                print(f"    [check] url={url} -> looks logged in", flush=True)
            return True

        needs_login = not looks_logged_in(verbose=True)
        if needs_login:
            if args.headless:
                print("\n>>> Session expired and running --headless: cannot prompt for login.")
                print(">>> Re-run once without --headless, log in when prompted, then retry with --headless.")
                sys.exit(2)
            print("\n>>> Not logged in (or a reauth prompt appeared).")
            print(">>> A Chrome window has opened on your screen - log in to Jira there.")
            print(">>> This script will keep polling automatically; no need to type anything here.", flush=True)
            deadline = time.time() + 300  # up to 5 minutes to complete SSO/MFA
            last_status = 0.0
            while time.time() < deadline:
                if looks_logged_in(verbose=(time.time() - last_status > 15)):
                    print("    Login detected, continuing...", flush=True)
                    break
                if time.time() - last_status > 15:
                    last_status = time.time()
                time.sleep(2)
            else:
                print("\n>>> Timed out waiting for login after 5 minutes.")
                print(">>> Re-run this script once you're able to complete login promptly.")
                context.close()
                sys.exit(2)
            page.wait_for_load_state("load", timeout=15000)
            page.wait_for_timeout(2000)
        else:
            print("\n>>> Already logged in (session reused). Starting import...")

        for i, entry in enumerate(targets):
            csv_path = test_cases_dir / entry["csvFile"]
            if not csv_path.exists():
                print(f"\n[{i + 1}/{len(targets)}] SKIP (no CSV): {entry['testCaseId']} ({csv_path})")
                fail_list.append(f"{entry['xrayKey']}: CSV not found at {csv_path}")
                continue

            print(f"\n[{i + 1}/{len(targets)}] {entry['testCaseId']} -> {entry['xrayKey']} ... ", end="", flush=True)
            try:
                result = import_steps(page, entry["xrayKey"], csv_path, args.clear_existing)
                print(result)
                ok_list.append(entry["xrayKey"])
            except Exception as e:
                print(f"FAILED: {e}")
                fail_list.append(f"{entry['xrayKey']}: {e}")
                if not SCREENSHOTS:
                    continue
                try:
                    debug_dir = SCRIPT_DIR / ".debug"
                    debug_dir.mkdir(exist_ok=True)
                    shot_path = debug_dir / f"{entry['xrayKey']}-failure.png"
                    page.screenshot(path=str(shot_path), full_page=True)
                    print(f"    [debug] screenshot saved: {shot_path}", flush=True)
                except Exception:
                    pass

            time.sleep(1)

        context.close()

    print(f"\n{'=' * 50}")
    print(f"Done: {len(ok_list)} succeeded, {len(fail_list)} failed")
    if fail_list:
        print("\nFailed:")
        for f in fail_list:
            print(f"  {f}")
        sys.exit(1)


if __name__ == "__main__":
    main()
