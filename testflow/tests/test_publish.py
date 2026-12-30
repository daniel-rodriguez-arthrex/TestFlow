"""Offline publishing tests. Jira is always fake: no external reads or writes."""
import json
import shutil
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import app
import jira_chrome
import publish
from jira_chrome import SignIn, Stop

ORIGIN = {"origin": "http://localhost"}
TICKET = "ACTMG2-5442"
PILOT = json.loads(Path(__file__).with_name("sample-case.json").read_text())


class FakeJira:
    """Shared Jira state. Each test breaks one part of it."""

    def __init__(self):
        self.owner = {"id": "acct-1", "name": "Sam Tester"}
        self.issues, self.saved, self.log = {}, {}, []
        self.source_fields = {"summary": "Regulatory", "description": None, "fixVersions": [{"name": PILOT["version"]}]}
        self.source_fields["customfield_10200"] = "\n".join(PILOT["context"]["criteria"])
        self.lose_submit = self.crash_submit = self.corrupt = self.skip_import = self.half_import = False
        self.versions = [{"name": PILOT["version"], "released": False, "archived": False}]
        self.hide_created = False
        self.on_prepare = lambda: None

    def __call__(self):
        return self

    def __enter__(self):
        self.log.append("open")
        return self

    def __exit__(self, *exc):
        self.log.append("close")

    def sign_in(self, ticket, waiting, cancelled):
        waiting()
        return self.owner

    def missing_permissions(self):
        return []

    def project(self):
        return {"versions": self.versions, "components": [{"name": PILOT["component"]}]}

    def importer_ready(self):
        return True

    def issue(self, key):
        if key == TICKET:
            links = [] if self.hide_created else [
                {"type": {"name": "Test"}, "inwardIssue": {"key": k, "fields": {"summary": v["fields"]["summary"]}}}
                for k, v in self.issues.items()]
            return {"fields": self.source_fields | {"issuelinks": links}}
        return self.issues[key]

    def search(self, jql):
        found = [] if self.hide_created else [{"key": k, "title": v["fields"]["summary"]} for k, v in self.issues.items()]
        return found, True

    def prepare(self, path, row):
        assert path.is_file()
        self.row = row
        self.on_prepare()

    def add(self, row, key=None):
        key = key or f"ACTMG2-{9001 + len(self.issues)}"
        person = {"accountId": row["Reporter"]}
        self.issues[key] = {"names": {"customfield_1": "Test Type"}, "fields": {
            "summary": row["Summary"], "issuetype": {"name": "Xray Test"}, "priority": {"name": row["Priority"]},
            "labels": [row["Labels"]], "customfield_1": {"value": row["Test Type"]},
            "fixVersions": [{"name": row["Fix Version"]}], "components": [{"name": row["Component/s"]}],
            "reporter": person, "assignee": person,
            "description": {"type": "doc", "content": [
                {"type": "paragraph", "content": [{"type": "text", "text": x}]} for x in row["Description"].split("\n") if x]},
            "issuelinks": [{"type": {"name": "Test"}, "outwardIssue": {"key": TICKET}}]}}
        return key

    def submit(self):
        self.log.append("submit")
        if not self.lose_submit:
            key = self.add(self.row)
            if self.corrupt:
                self.issues[key]["fields"]["priority"]["name"] = "Critical"
        if self.crash_submit:
            raise Stop("Chrome closed unexpectedly.")

    def steps(self, key):
        return self.saved.get(key, [])

    def importer(self, root):
        def run(key):
            assert self.log[-1] == "close", "Chrome must release its profile before the importer runs"
            self.log.append("import")
            entry = next(x for x in json.loads((root / "scripts/xray-manifest.json").read_text()) if x["xrayKey"] == key)
            rows = [x[1:] for x in publish.read_csv((root / "test-cases" / entry["csvFile"]).read_bytes().decode())[1:]]
            if not self.skip_import:
                self.saved[key] = rows[:1] if self.half_import else rows
        return run


class PublishTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (self.root / "scripts").mkdir()
        self.manifest = self.root / "scripts/xray-manifest.json"
        self.manifest.write_text('[\n    {\n        "testCaseId": "TC-OLD-001",\n        "xrayKey": "ACTMG2-1",\n        "csvFile": "old.csv"\n    }\n]\n')
        self.enterContext(patch.object(app, "DATA", self.root / "data"))
        self.enterContext(patch.object(app, "INBOX", self.root / "inbox"))
        self.jira = FakeJira()
        self.restart()
        self.client = TestClient(app.app, base_url="http://localhost")
        for number, title in enumerate(["Settings - Regulatory Tab Opens", "About - Legacy Text Is Removed"], 1):
            self.save(id=f"TC-REG-00{number}", summary=title)

    def restart(self):
        self.publisher = publish.Publisher(lambda: app.DATA, app.ticket_cases, app.link_created, root=self.root,
                                           browser=self.jira, importer=self.jira.importer(self.root), pause=lambda s: None)
        self.enterContext(patch.object(app, "publisher", self.publisher))

    def save(self, **values):
        case = {**PILOT, "bug": TICKET, "xray": "", "review": "Reviewed", **values}
        response = self.client.post("/api/cases", json=case, headers=ORIGIN)
        self.assertEqual(response.status_code, 200, response.text)

    def post(self, action, status=200, **body):
        response = self.client.post(f"/api/publish/{TICKET}/{action}", json=body, headers=ORIGIN)
        self.assertEqual(response.status_code, status, response.text)
        if status != 200:
            return response.json()["detail"]
        self.assertTrue(self.publisher.lock.acquire(timeout=20))
        self.publisher.lock.release()
        return self.view()

    def view(self):
        return self.client.get(f"/api/publish/{TICKET}").json()

    def picks(self, *ids, distinct=None):
        return [{"id": x["id"], "revision": x["revision"], "distinct": distinct or {}}
                for x in self.view()["cases"] if not ids or x["id"] in ids]

    def check(self, *ids, **kwargs):
        return self.post("check", cases=self.picks(*ids, **kwargs))["job"]

    def approve(self, *ids):
        return self.post("approve", approval=self.check(*ids)["approval"])

    def states(self):
        return {x["case_id"]: x["state"] for x in self.view()["history"]}

    def test_first_publish_initializes_local_manifest_only_after_approval(self):
        self.manifest.unlink()
        token = self.check("TC-REG-001")["approval"]
        self.assertFalse(self.manifest.exists())
        self.post("approve", approval=token)
        entry, = json.loads(self.manifest.read_text())
        self.assertEqual(entry["testCaseId"], "TC-REG-001")
        self.assertEqual(entry["xrayKey"], "ACTMG2-9001")
        self.assertEqual(self.states(), {"TC-REG-001": "verified"})

    def test_publishes_every_case_and_verifies_it(self):
        updates = []
        self.publisher.on_verified = lambda ticket, keys: updates.append((ticket, keys))
        before = self.manifest.read_text()
        view = self.approve()
        self.assertEqual(updates, [(TICKET, {"ACTMG2-9001", "ACTMG2-9002"})])
        self.assertEqual(view["job"]["state"], "done", view["job"])
        self.assertEqual(self.states(), {"TC-REG-001": "verified", "TC-REG-002": "verified"})
        self.assertEqual(self.jira.log.count("submit"), 2)
        self.assertEqual({x["id"]: x["xray"] for x in app.ticket_cases(TICKET)},
                         {"TC-REG-001": "ACTMG2-9001", "TC-REG-002": "ACTMG2-9002"})
        self.assertTrue(all(x["published"] for x in app.ticket_cases(TICKET)))
        self.save(id="TC-REG-001", summary="Settings - Regulatory Tab Opens Twice", xray="ACTMG2-9001")
        self.assertEqual({x["id"]: x.get("published") for x in app.ticket_cases(TICKET)}, {"TC-REG-001": None, "TC-REG-002": True})
        text = self.manifest.read_text()
        self.assertTrue(text.startswith(before.rstrip()[:-1].rstrip()))
        self.assertEqual(len(json.loads(text)), 3)
        self.assertIn("Published as ACTMG2-9001", view["cases"][0]["problem"])

    def test_nothing_is_written_without_an_unused_matching_approval(self):
        job = self.check()
        token = job["approval"]
        self.assertEqual({x["detail"] for x in job["checks"]}, {""})
        self.assertEqual(self.jira.log.count("submit"), 0)
        self.assertFalse((self.root / "test-cases").exists())
        self.assertIn("expired", self.post("approve", 409, approval="wrong"))
        self.post("approve", approval=token)
        self.assertIn("expired", self.post("approve", 409, approval=token))
        self.assertEqual(self.jira.log.count("submit"), 2)
        self.assertEqual(self.client.post(f"/api/publish/{TICKET}/check", json={}).status_code, 403)

    def test_approval_expires_and_double_click_is_refused(self):
        token = self.check()["approval"]
        self.publisher.approval["expires"] = time.time() - 1
        self.assertIn("expired", self.post("approve", 409, approval=token))
        with self.publisher.lock:
            self.assertIn("already running", self.post("check", 409, cases=self.picks()))

    def test_duplicates_block_until_explained_and_exact_titles_always_block(self):
        row = self.publisher.files(app.ticket_cases(TICKET)[0], "acct-1")[1]
        self.jira.add(row | {"Summary": "Settings - Regulatory Tabs Open"}, "ACTMG2-700")
        job = self.check("TC-REG-001")
        self.assertNotIn("approval", job)
        self.assertEqual([x["key"] for x in job["matches"]["TC-REG-001"]], ["ACTMG2-700"])
        self.assertIn("approval", self.check("TC-REG-001", distinct={"ACTMG2-700": "Covers plural tabs"}))
        self.jira.add(row, "ACTMG2-701")
        self.assertNotIn("approval", self.check("TC-REG-001", distinct={"ACTMG2-700": "x", "ACTMG2-701": "x"}))

    def test_tests_from_the_same_ticket_only_conflict_on_an_exact_title(self):
        self.save(id="TC-REG-002", summary="Settings - Regulatory Tab Opens Again")
        self.approve("TC-REG-001")
        job = self.check("TC-REG-002")
        self.assertEqual(job["matches"], {"TC-REG-002": []})
        self.assertIn("approval", job)
        self.save(id="TC-REG-002", summary="Settings - Regulatory Tab Opens")
        self.assertTrue(self.check("TC-REG-002")["matches"]["TC-REG-002"][0]["exact"])

    def test_changes_after_approval_stop_before_submission(self):
        def edit():
            self.save(id="TC-REG-001", summary="Settings - Something Else Opens")

        def ticket():
            self.jira.source_fields["summary"] = "Changed"

        def account():
            self.jira.owner = {"id": "acct-2", "name": "Someone Else"}

        def duplicate():
            self.jira.add(self.publisher.files(app.ticket_cases(TICKET)[0], "x")[1], "ACTMG2-800")
        for change, message in [(ticket, "changed after approval"), (account, "different Jira account"),
                                (duplicate, "duplicate"), (edit, "changed after approval")]:
            with self.subTest(change.__name__):
                self.jira.__init__()
                token = self.check("TC-REG-001")["approval"]
                change()
                view = self.post("approve", approval=token)
                self.assertIn(message, view["job"]["error"])
                self.assertEqual(self.jira.log.count("submit"), 0)
                self.assertEqual(self.states(), {"TC-REG-001": "failed"})

    def test_review_notes_are_advisory_but_review_is_still_required(self):
        name = "TC-REG-002"
        original = "About - Legacy Text Is Removed"
        notes = ["Blocked: confirm model"]
        self.save(id=name, summary=original, review="Draft", preconditions=notes)
        self.assertIn("Review this test first", self.post("check", 409, cases=self.picks(name), previewDrafts=True))
        self.assertNotIn("submit", self.jira.log)
        self.save(id=name, summary=original, review="Reviewed", preconditions=notes)
        self.assertEqual(self.view()["cases"][1]["problem"], "")
        self.approve(name)
        self.assertEqual(self.states(), {name: "verified"})
        self.assertEqual(self.view()["cases"][1]["preconditions"], notes)

    def test_ineligible_cases_and_inactive_release(self):
        self.save(id="TC-REG-002", summary="About - Legacy Text Is Removed", review="Draft")
        self.assertIn("Review this test first", self.post("check", 409, cases=self.picks()))
        self.assertIn("at least one", self.post("check", 409, cases=[]))
        stale = self.picks("TC-REG-001")
        stale[0]["revision"] = "0" * 64
        self.assertIn("changed", self.post("check", 409, cases=stale))
        self.jira.versions[0]["released"] = True
        job = self.check("TC-REG-001")
        self.assertNotIn("approval", job)
        self.assertIn("released", next(x for x in job["checks"] if not x["ok"])["detail"])

    def test_sign_in_abandoned(self):
        with patch.object(self.jira, "sign_in", side_effect=SignIn("Jira sign-in was not completed.")):
            self.assertIn("sign-in", self.check()["error"])
        self.assertEqual(self.states(), {})

    def test_browser_crash_after_the_click_is_resolved_by_reading_jira(self):
        self.jira.crash_submit = True
        self.approve("TC-REG-001")
        self.assertEqual(self.states(), {"TC-REG-001": "verified"})
        self.assertEqual(self.jira.log.count("submit"), 1)

    def test_unknown_creation_is_never_resubmitted_automatically(self):
        updates = []
        self.publisher.on_verified = lambda ticket, keys: updates.append(keys)
        self.jira.hide_created = True
        view = self.approve()
        self.assertIn("Could not confirm", view["job"]["error"])
        self.assertEqual(self.states(), {"TC-REG-001": "unknown"})  # The second test was not attempted.
        self.assertIn("status in Jira first", self.post("check", 409, cases=self.picks("TC-REG-001")))
        self.post("reconcile")
        self.assertEqual(self.states(), {"TC-REG-001": "unknown"})  # Not found is not the same as absent.
        self.jira.hide_created = False
        job = self.post("reconcile")["job"]
        self.assertEqual((job["approves"], self.states()["TC-REG-001"]), ("steps", "steps_missing"))
        self.assertEqual(updates, [])
        self.post("approve", approval=job["approval"])
        self.assertEqual(updates, [{"ACTMG2-9001"}])
        self.assertEqual(self.states(), {"TC-REG-001": "verified"})
        self.assertEqual(self.jira.log.count("submit"), 1)

    def test_a_lost_submission_can_be_published_again_once_proven_absent(self):
        self.jira.lose_submit = True
        self.approve("TC-REG-001")
        with publish.activity.database(app.DATA) as db:
            db.execute("UPDATE publishes SET updated=updated-600")
        self.post("reconcile")
        self.assertEqual(self.states(), {"TC-REG-001": "absent"})
        self.jira.lose_submit = False
        self.approve("TC-REG-001")
        self.assertEqual(self.states(), {"TC-REG-001": "verified"})

    def test_restart_between_creation_and_step_import(self):
        def die(key):
            raise SystemExit
        self.publisher.importer = die
        with patch.object(threading, "excepthook", lambda args: None):
            thread = self.publisher.publish(TICKET, self.check("TC-REG-001")["approval"])
            thread.join(20)
        self.restart()
        self.assertEqual(self.states(), {"TC-REG-001": "unknown"})
        self.assertEqual(self.view()["history"][0]["key"], "ACTMG2-9001")
        job = self.post("reconcile")["job"]
        self.post("approve", approval=job["approval"])
        self.assertEqual(self.states(), {"TC-REG-001": "verified"})
        self.assertEqual(self.jira.log.count("submit"), 1)

    def test_step_and_field_mismatches_are_reported_not_repaired(self):
        self.jira.half_import = True
        self.approve("TC-REG-001")
        self.assertEqual(self.states(), {"TC-REG-001": "mismatch"})
        self.assertIn("step 2", self.view()["history"][0]["detail"])
        self.assertNotIn("approval", self.post("reconcile")["job"])
        self.assertEqual(self.jira.log.count("import"), 1)
        self.jira.saved["ACTMG2-9001"] = [list(x) for x in PILOT["steps"]]
        self.post("reconcile")
        self.assertEqual(self.states(), {"TC-REG-001": "verified"})

        self.jira.half_import, self.jira.corrupt = False, True
        self.approve("TC-REG-002")
        self.assertEqual(self.states()["TC-REG-002"], "mismatch")
        self.assertIn("Priority", self.view()["history"][1]["detail"])
        self.assertEqual(self.jira.log.count("import"), 1)

    def test_steps_are_never_added_to_a_test_that_has_some(self):
        self.jira.skip_import = True
        self.approve("TC-REG-001")
        job = self.post("reconcile")["job"]
        self.jira.saved["ACTMG2-9001"] = [["Someone", "typed", "this"]]
        self.post("approve", approval=job["approval"])
        self.assertEqual(self.states(), {"TC-REG-001": "mismatch"})
        self.assertEqual(self.jira.log.count("import"), 1)

    def test_changed_approved_file_and_manifest_conflict_block_steps(self):
        self.manifest.write_text(json.dumps([{"testCaseId": "TC-REG-001", "xrayKey": "ACTMG2-2", "csvFile": "x.csv"}]))
        self.assertIn("conflicting", self.approve("TC-REG-001")["job"]["error"])
        self.assertEqual(self.jira.log.count("import"), 0)
        next(self.root.glob("test-cases/**/TC-REG-001.csv")).write_text("changed")
        self.assertNotIn("approval", self.post("reconcile")["job"])
        self.assertIn("missing or changed", self.view()["history"][0]["detail"])

    def test_stop_before_submission(self):
        token = self.check()["approval"]
        self.jira.on_prepare = lambda: self.client.post(f"/api/publish/{TICKET}/cancel", headers=ORIGIN)
        self.post("approve", approval=token)
        self.assertEqual(self.jira.log.count("submit"), 0)
        self.assertEqual(self.states(), {"TC-REG-001": "failed"})

    def test_newer_local_edits_stop_submission(self):
        def edit():
            self.save(id="TC-REG-001", summary="Settings - Edited During Publish")
        self.jira.on_prepare = edit
        self.approve("TC-REG-001")
        case = next(x for x in app.ticket_cases(TICKET) if x["id"] == "TC-REG-001")
        self.assertEqual((case["summary"], case["xray"]), ("Settings - Edited During Publish", ""))
        self.assertNotIn("submit", self.jira.log)

    def test_retry_rechecks_target(self):
        self.jira.skip_import = True
        self.approve("TC-REG-001")
        approval = self.post("reconcile")["job"]["approval"]
        self.jira.skip_import = False
        self.jira.issues["ACTMG2-9001"]["fields"]["issuelinks"] = []
        self.post("approve", approval=approval)
        self.assertEqual(self.states()["TC-REG-001"], "mismatch")
        self.assertEqual(self.jira.log.count("import"), 1)

    def test_incomplete_reconciliation_cannot_prove_absence(self):
        self.jira.lose_submit = True
        self.approve("TC-REG-001")
        publish.record(app.DATA, TICKET, "TC-REG-001", updated=time.time()-180)
        with patch.object(self.jira, "search", return_value=([],False)):
            self.post("reconcile")
        self.assertEqual(self.states()["TC-REG-001"], "unknown")

    def test_exact_step_data_and_mutated_bulk_file(self):
        self.save(id="TC-REG-001",steps=[["Type input","a  b","Submitted"]],stepCriteria={},controls={})
        self.approve("TC-REG-001")
        self.jira.saved["ACTMG2-9001"][0][1]="a b"
        pub=self.publisher
        row=publish.journal(app.DATA,TICKET)["TC-REG-001"]
        _,steps=pub.approved_files(TICKET,row)
        with self.assertRaises(Stop):
            pub.compare(self.jira,TICKET,"TC-REG-001","ACTMG2-9001",steps)
        next(self.root.glob("test-cases/**/*bulk-create.csv")).write_text("changed")
        with self.assertRaises(Stop):
            pub.approved_files(TICKET,row)

    def test_incomplete_search_and_changed_story(self):
        with patch.object(self.jira, "search", return_value=([], False)):
            self.assertIn("incomplete", self.check()["error"])
        self.jira.source_fields["customfield_10200"] = "Changed AC"
        self.assertNotIn("approval", self.check())
        self.save(id="TC-REG-001", preconditions=["Blocked: missing event"], priority="Invalid")
        self.assertIn("Priority must be", self.post("check",409,cases=self.picks("TC-REG-001")))

    def test_concurrent_writers(self):
        with publish.activity.writer(app.DATA, "publish"):
            self.assertIn("Another TestFlow", self.check()["error"])
        with publish.activity.writer(app.DATA,"cases"):
            self.assertEqual(self.client.post("/api/cases",headers=ORIGIN,json=PILOT).status_code,409)


FAKE_SITE = r"""
  const calls = []; page.context().calls = calls;
  const columns = ['Assignee','Automation','Component/s','Description','Fix Version','Issue Type','Labels','Link Tests','Priority','Reporter','Summary','Test Type'];
  const labels = ['Assignee',"Don't map this field",'Components','Description','Fix versions','Issue Type','Labels','Link "Test"','Priority','Reporter','Summary','Test Type'];
  const row = (c, i) => `<tr><td><span class="column-name">${c}</span><span class="sample-value">${arg.row[c] || 'No value'}</span>
    <input class="aui-ss-field" onkeydown="if(event.key==='Enter'){event.preventDefault();this.nextElementSibling.value=this.value}">
    <select><option>Unmapped</option><option>${labels[i]}</option></select></td></tr>`;
  const go = (label, next) => `<input type="submit" id="hiddennextButton" class="hiddenButton" value="${label}"><button type="button" id="nextButton" name="nextBtn" value="nextBtn" onclick="location.href='${next}'">${label}</button>`;
  const pages = {
    '/secure/BulkCreateSetupPage!default.jspa': '<input type=file id=csvFile>' + go('Next', '/secure/Project'),
    '/secure/Project': `<input id="CSV-select-field" onkeydown="if(event.key==='Enter')document.querySelector('select').value='mg2'">
      <select id="CSV-select"><option value="x">Other</option><option value="mg2">ACT Matrix Gen 2 (ACTMG2)</option></select>` + go('Next', '/secure/BulkCreateFieldMapping!default.jspa'),
    '/secure/BulkCreateFieldMapping!default.jspa': `<table>${columns.map(row).join('')}</table>` + go('Next', '/secure/Values'),
    '/secure/Values': (arg.invalid ? '<div class="aui-message-error">Bad value</div>' : '') + go('Begin Import', '/secure/Done'),
    '/secure/Done': 'Imported',
    '/browse/ACTMG2-1': '<div style="height:2000px"></div><iframe style="height:260px" src="https://x.cdn.prod.atlassian-dev.net/test-issue-panel/index.html"></iframe>',
    '/browse/ACTMG2-2': '<iframe src="https://x.cdn.prod.atlassian-dev.net/test-issue-panel/empty.html"></iframe>',
  };
  const panel = `<div class="ReactVirtualized__List" style="height:200px;overflow:auto;white-space:pre-line"><div id=space style="position:relative"></div></div><script>
    const rows=${JSON.stringify(arg.steps)}, list=document.querySelector('.ReactVirtualized__List'), space=document.querySelector('#space');
    space.style.height=rows.length*80+'px';
    const cell=(n,v)=>'<div style="white-space:pre-line">'+n+'<br>'+(v||'None')+'</div>';
    const draw=()=>{const a=Math.floor(list.scrollTop/80);space.innerHTML=rows.slice(a,a+3).map((r,i)=>'<div style="position:absolute;top:'+(a+i)*80+'px"><span class=step-index>'+(a+i+1)+'</span><div><div class=step-fields>'+cell('Action',r[0])+cell('Data',r[1])+cell('Expected Result',r[2])+'</div></div></div>').join('')};
    list.onscroll=draw;draw()</` + `script>`;
  await page.context().route('**/*', route => {
    const url = new URL(route.request().url());
    calls.push(route.request().method() + ' ' + url.pathname);
    if (url.pathname === '/rest/api/3/myself') return arg.signedOut
      ? route.fulfill({status: 401, json: {}}) : route.fulfill({json: {accountId: 'acct-1', displayName: 'Sam'}});
    if (url.pathname === '/rest/api/3/search/jql') return route.fulfill({json: url.searchParams.has('nextPageToken')
      ? {issues: [{key: 'ACTMG2-4', fields: {summary: 'B'}}]} : {issues: [{key: 'ACTMG2-3', fields: {summary: 'A'}}], nextPageToken: 't'}});
    if (url.pathname.startsWith('/rest/')) return route.fulfill({status: 403, json: {}});
    const body = url.pathname.endsWith('empty.html') ? 'There are no steps defined' : url.hostname.startsWith('x.') ? panel : pages[url.pathname] ?? '';
    return route.fulfill({contentType: 'text/html', body});
  });
  return true;
"""


@unittest.skipUnless((app.BASE / "node_modules/@playwright/mcp/cli.js").exists() and shutil.which("node"), "Playwright MCP not installed")
class BridgeTests(unittest.TestCase):
    """Drive the real Playwright MCP server and Chrome. Every request is intercepted."""

    def site(self, **values):
        jira = jira_chrome.Chrome(extra=("--isolated", "--headless"))
        self.enterContext(jira)
        case = {**PILOT, "bug": TICKET}
        _, self.row, _ = publish.Publisher(None, None, None).files(case, "acct-1")
        self.steps = [[f"Action {i}", "" if i % 2 else f"Data {i}\nsecond line", f"Result {i}"] for i in range(1, 15)]
        jira.js(FAKE_SITE, {"row": self.row, "steps": self.steps, **values})
        return jira

    def test_import_wizard_reads_and_full_step_read_back(self):
        jira = self.site()
        csv_file = Path(self.enterContext(tempfile.TemporaryDirectory())) / "bulk.csv"
        csv_file.write_text("Summary\nx\n")
        self.assertEqual(jira.sign_in(TICKET, self.fail, lambda: False), {"id": "acct-1", "name": "Sam"})
        self.assertEqual(jira.search("project = ACTMG2"), ([{"key": "ACTMG2-3", "title": "A"}, {"key": "ACTMG2-4", "title": "B"}], True))
        with self.assertRaisesRegex(Stop, "HTTP 403"):
            jira.project()
        self.assertTrue(jira.importer_ready())
        jira.prepare(csv_file, self.row)
        calls = "return page.context().calls.filter(x => x.endsWith('/secure/Done')).length"
        self.assertEqual(jira.js(calls), 0, "Preparing must not submit")
        jira.submit()
        self.assertEqual(jira.js(calls), 1)
        self.assertEqual(jira.steps("ACTMG2-1"), self.steps)
        self.assertEqual(jira.steps("ACTMG2-2"), [])
        self.assertEqual(jira.js("return page.context().calls.filter(x => !x.startsWith('GET ')).length"), 0)
        with self.assertRaisesRegex(Stop, "does not match the approved Summary"):
            jira.prepare(csv_file, self.row | {"Summary": "Something else"})

    def test_validation_problem_and_signed_out(self):
        jira = self.site(invalid=True, signedOut=True)
        csv_file = Path(self.enterContext(tempfile.TemporaryDirectory())) / "bulk.csv"
        csv_file.write_text("Summary\nx\n")
        with self.assertRaisesRegex(Stop, "validation problem"):
            jira.prepare(csv_file, self.row)
        waits = []
        with self.assertRaises(SignIn):
            jira.sign_in(TICKET, lambda: waits.append(1), lambda: True)
        self.assertEqual(waits, [1])

    def test_reads_survive_the_importer_reloading_its_page(self):
        moved = Stop("A Chrome step failed: Error: page.evaluate: Execution context was destroyed")
        jira = jira_chrome.Chrome()
        with patch("jira_chrome.time.sleep"), patch.object(jira, "js", side_effect=[moved, moved, {"status": 200, "body": 1}]):
            self.assertEqual(jira.get("/rest/api/3/myself"), 1)
        with patch.object(jira, "js", side_effect=Stop("Chrome closed unexpectedly.")) as js, self.assertRaises(Stop):
            jira.get("/rest/api/3/myself")
        self.assertEqual(js.call_count, 1)

    def test_preview_comparison(self):
        for shown, ok in [("One two", True), ("One  two\n", True), ("One…", True), ("One t...", True), ("One", False), ("...", False), ("Two...", False)]:
            self.assertEqual(jira_chrome.preview_matches(shown, "One two"), ok, shown)


if __name__ == "__main__":
    unittest.main()
