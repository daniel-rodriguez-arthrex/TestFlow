import json
import subprocess
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

import app
import jira_facts

ORIGIN = {"origin": "http://localhost"}
SPRINT = {"sprintName": "MG2 Sprint 24", "items": [
    {"key": "ACTMG2-1", "issueType": "Bug", "title": "  First bug  ", "linkedTests": 1},
    {"key": "ACTMG2-2", "issueType": "Story", "title": "First story", "plan": "ACTMG2-20"},
    {"key": "ACTMG2-3", "issueType": "User Story", "title": "Another story"},
]}


class DashboardTests(unittest.TestCase):
    def setUp(self):
        # Individual CLI tests substitute a fake process. Never start a real CLI in this suite.
        self.enterContext(patch("app.subprocess.Popen", side_effect=AssertionError("Offline tests cannot launch processes")))
        self.client = TestClient(app.app, base_url="http://localhost")
        self.case = json.loads(Path(__file__).with_name("sample-case.json").read_text())
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(app, "DATA", folder))
        self.enterContext(patch.object(app, "INBOX", folder / "inbox"))
        self.enterContext(patch.object(app, "last_check", {}))
        self.enterContext(patch.object(app, "analysis_state", app.IDLE.copy()))
        self.enterContext(patch.object(app, "active_analysis", {"proc": None, "cancelled": False}))
        self.cache = app.DATA / ".cache" / "sprint.json"

    def test_history_database_stays_outside_the_repository(self):
        # The path depends on where the source lives. A wrong match silently starts an empty history.
        with patch.dict(app.os.environ, LOCALAPPDATA=str(app.DATA)):
            self.assertEqual(app.activity.database_path(Path(app.__file__).resolve().parents[1] / "data"),
                             app.DATA / "TestFlow" / "authoring.db")

    @patch("app.ask_devin")
    def test_incremental_sprint_refresh(self, ask):
        stamp = "2026-12-28T13:12:11.000+0000"
        rows = [dict(item, updated=stamp, linksKnown=True) for item in SPRINT["items"]]
        ask.return_value = dict(SPRINT, items=rows)
        app.sync_sprint({})
        self.assertIn("One search only", ask.call_args.args[0])
        unchanged = dict(key="ACTMG2-2", updated=stamp)
        ask.return_value = dict(SPRINT, items=[unchanged, rows[0]])
        result = app.sync_sprint({"ACTMG2-1": {"ACTMG2-99"}})
        prompt = ask.call_args.args[0]
        self.assertNotIn("ACTMG2-1", prompt)
        self.assertIn("ACTMG2-2", prompt)
        self.assertEqual(ask.call_args.kwargs["model"], "swe-2-1-low")
        self.assertEqual(len(result["items"]), 2)
        self.assertEqual(result["items"][0]["plan"], "ACTMG2-20")
        self.assertEqual(result["items"][1]["linkedTestKeys"], ["ACTMG2-99"])
        self.assertFalse(result["items"][1]["linksKnown"])
        ask.return_value = dict(SPRINT, items=[dict(unchanged, updated="different")])
        self.assertEqual(self.client.post("/api/sprint/refresh", headers=ORIGIN).status_code, 502)
        self.assertEqual(app.sprint(), result)

    @patch("app.ask_devin")
    def test_publish_sync_coalesces_and_recovers(self, ask):
        self.enterContext(patch.object(app, "sprint_warning", ""))
        ask.side_effect = RuntimeError()
        with app.sprint_lock:
            app.queue_sprint("ACTMG2-1", {"ACTMG2-90"})
            app.queue_sprint("ACTMG2-1", {"ACTMG2-91"})
            worker = app.sprint_worker
            self.assertTrue(app.sprint()["refreshing"])
        worker.join(5)
        ask.assert_called_once()
        self.assertIn("Refresh manually", app.sprint()["refreshWarning"])
        ask.side_effect = None
        ask.return_value = SPRINT
        with app.sprint_lock:
            app.queue_sprint("ACTMG2-1", {"ACTMG2-90"})
            worker = app.sprint_worker
        worker.join(5)
        self.assertNotIn("refreshWarning", app.sprint())
        self.assertEqual(app.sprint()["items"][0]["linkedTestKeys"], ["ACTMG2-90"])

    @patch("app.ask_devin")
    def test_sprint_cache_only(self, ask):
        empty = dict(sprintName="", fetchedAt=None, stale=True, items=[])
        self.assertEqual(self.client.get("/api/sprint").json(), empty)
        self.cache.parent.mkdir()
        for invalid in ("{", "{}", json.dumps(dict(SPRINT, fetchedAt=None))):
            self.cache.write_text(invalid)
            self.assertEqual(self.client.get("/api/sprint").json(), empty)
        self.cache.write_text(json.dumps(dict(SPRINT, fetchedAt=100, stale=True)))
        for now, stale in [(101, False), (1900, False), (1901, True)]:
            with patch("app.time.time", return_value=now):
                self.assertEqual(self.client.get("/api/sprint").json()["stale"], stale)
        ask.assert_not_called()

    @patch("app.ask_devin")
    def test_refresh_guards_and_invalid_payloads(self, ask):
        path = "/api/sprint/refresh"
        self.assertEqual(self.client.post(path).status_code, 403)
        with app.sprint_lock:
            response = self.client.post(path, headers=ORIGIN)
            self.assertEqual(response.status_code, 409)
            self.assertEqual(response.json()["detail"], "Sprint refresh is already running.")
        ask.assert_not_called()
        ask.return_value = {"blocked": "jira"}
        response = self.client.post(path, headers=ORIGIN)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["detail"], "Jira sign-in is required. Open Connections to verify access.")
        issue = SPRINT["items"][0]
        invalid = [dict(issue, issueType=t) for t in ("Task", "Epic", "Test", "Sub-task")]
        invalid.extend([dict(issue, title=" "), dict(issue, key="OTHER-1"), dict(issue, linkedTests=-1)])
        for payload in [None, {}, dict(SPRINT, items=[issue, issue]),
                        dict(SPRINT, items=[dict(issue, key=f"ACTMG2-{i+1}") for i in range(51)]),
                        *(dict(SPRINT, items=[item]) for item in invalid)]:
            ask.return_value = payload
            self.assertEqual(self.client.post(path, headers=ORIGIN).status_code, 502)
        self.assertFalse(self.cache.exists())

    @patch("app.ask_devin")
    def test_sprint_refresh_and_atomic_replacement(self, ask):
        path = "/api/sprint/refresh"
        ask.return_value = dict(SPRINT, reporter="private", fetchedAt=1, stale=True, items=[
            dict(item, assignee={"email":"private"}, accountId="private") for item in SPRINT["items"]
        ])
        ask.return_value["items"][1]["title"] = "Contact private@example.invalid [~accountid:private]"
        with app.analysis_lock, patch("app.time.time", return_value=500):
            result = self.client.post(path, headers=ORIGIN)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(self.client.get("/api/sprint").json(), result.json())
        ask.assert_called_once()
        self.assertIn('project = ACTMG2 AND sprint in openSprints() AND issuetype in (Bug, Story, "User Story") '
                      'ORDER BY issuetype ASC, updated DESC', ask.call_args.args[0])
        saved = json.loads(self.cache.read_text())
        self.assertEqual(saved, result.json())
        self.assertNotIn("private", result.text)
        self.assertEqual(saved["fetchedAt"], 500)
        self.assertFalse(saved["stale"])
        self.assertEqual(saved["items"][0]["title"], "First bug")
        self.assertEqual(saved["items"][1]["plan"], "ACTMG2-20")
        self.assertEqual(saved["items"][1]["title"], "Contact [redacted] [redacted]")
        self.assertFalse(saved["items"][2]["linksKnown"])
        self.assertEqual(self.client.get("/api/cases").json(), {"items":[], "skipped":[]})
        ask.return_value = dict(SPRINT, items=[])
        with patch("app.os.replace", side_effect=OSError):
            with self.assertRaises(OSError):
                self.client.post(path, headers=ORIGIN)
        self.assertEqual(json.loads(self.cache.read_text()), saved)
        self.assertEqual(list(self.cache.parent.iterdir()), [self.cache])
        self.assertEqual(self.client.post(path, headers=ORIGIN).json()["items"], [])

    @patch("app.ask_devin")
    def test_sprint_refresh_without_sprint_name(self, ask):
        for payload in (dict(SPRINT, sprintName=None), {"items": SPRINT["items"]}):
            ask.return_value = payload
            result = self.client.post("/api/sprint/refresh", headers=ORIGIN).json()
            self.assertEqual(result["sprintName"], "")
            self.assertEqual(len(result["items"]), 3)
        ask.return_value = dict(SPRINT, sprintName=42)
        self.assertEqual(self.client.post("/api/sprint/refresh", headers=ORIGIN).status_code, 502)

    @patch("app.ask_devin")
    def test_analysis_recovery(self, ask):
        status, clear = "/api/analyze/status", "/api/analyze/clear"
        idle = dict(state="idle", key="", startedAt=None, finishedAt=None, result=None, error="", statusCode=None,
                    receipt=None, runId=None, stage="", deadline=None)
        self.assertEqual(self.client.get(status).json(), idle)
        self.assertEqual(self.client.post(clear).status_code, 403)
        started, release = threading.Event(), threading.Event()

        def paused(prompt, *, model=None):
            started.set()
            self.assertTrue(release.wait(5))
            return dict(self.case, xray="", reporter="private")

        ask.side_effect = paused
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(self.analyze)
            try:
                self.assertTrue(started.wait(5))
                running = self.client.get(status).json()
                self.assertIsInstance(running["startedAt"], float)
                self.assertTrue(running["runId"])
                self.assertEqual(running, dict(idle, state="running", key=self.case["bug"], startedAt=running["startedAt"],
                                               runId=running["runId"], stage="Preparing context"))
                self.assertEqual(self.client.post(clear, headers=ORIGIN).status_code, 409)
                self.assertEqual(self.analyze("ACTMG2-2").status_code, 409)
                self.assertEqual(self.client.get(status).json(), running)
            finally:
                release.set()
            result = future.result().json()
        done = self.client.get(status).json()
        self.assertEqual(done["state"], "done")
        self.assertGreaterEqual(done["finishedAt"], running["startedAt"])
        self.assertEqual(done["result"], result)
        self.assertNotIn("private", json.dumps(done))
        self.assertTrue(self.analyze().json()["reused"])
        self.assertEqual(self.client.get(status).json(), done)
        ask.assert_called_once()
        self.assertEqual(self.client.post(clear, headers=ORIGIN).json(), idle)
        self.assertTrue(self.analyze().json()["reused"])
        self.assertEqual(self.client.get(status).json(), idle)

        ask.side_effect = app.HTTPException(504, "Timed out")
        self.assertEqual(self.analyze("ACTMG2-2").status_code, 504)
        error = self.client.get(status).json()
        self.assertEqual((error["state"], error["error"], error["statusCode"]), ("error", "Timed out", 504))
        self.assertIsNone(error["result"])
        self.assertIsNotNone(error["finishedAt"])
        self.assertEqual(self.client.post(clear, headers=ORIGIN).json(), idle)

    def test_field_locations_and_editing(self):
        data = dict(self.case, summary="Verify private", bdd=["WHEN only"], steps=[["", "", ""]])
        response = self.client.post("/api/cases", json=data, headers=ORIGIN)
        self.assertEqual(response.status_code, 422)
        self.assertNotIn("private", response.text)
        locations = [e["loc"] for e in response.json()["detail"]]
        for loc in [["body","summary"], ["body","bdd"], ["body","steps",0,0], ["body","steps",0,2]]:
            self.assertIn(loc, locations)
        changes = dict(summary="Settings - Display selection", label="Settings", component="app",
                       type="Functional", version="2.1", priority="Major", scenario="Select a value.",
                       bdd=["GIVEN setup","WHEN selected","THEN visible"], preconditions=["Setup"],
                       notes=["Manual"], steps=[["Tap", "", "Visible"]], controls={"1":"wall.panel"},
                       mapped=[0], stepCriteria={"1":[0]})
        for review in ("Reviewed", "Draft"):
            changes["review"] = review
            result = self.client.post("/api/cases", json=self.case | changes, headers=ORIGIN)
            self.assertEqual(result.status_code, 200)
            self.assertEqual({k:result.json()[k] for k in changes}, changes)

    def test_discovery_and_local_copy(self):
        source = app.INBOX / self.case["bug"] / "draft.json"
        source.parent.mkdir(parents=True)
        source.write_text(json.dumps(dict(self.case, owner="not-for-ui")))
        (app.DATA / "invalid.json").write_text("{")
        result = self.client.get("/api/cases").json()
        self.assertEqual(result["skipped"], ["invalid.json"])
        self.assertNotIn("owner", result["items"][0])
        self.case["steps"].pop()
        saved = self.client.post("/api/cases", json=self.case, headers={"origin": "http://localhost"})
        self.assertTrue(saved.json()["local"])
        item, = self.client.get("/api/cases").json()["items"]
        self.assertEqual(len(item["steps"]), 11)
        self.assertEqual(len(json.loads(source.read_text())["steps"]), 12)

    def test_revision_conflicts_and_reversible_inbox_discard(self):
        path = app.INBOX / self.case["bug"] / "draft.json"
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps(dict(self.case, xray="")), encoding="utf-8")
        original = path.read_bytes()
        item, = self.client.get("/api/cases").json()["items"]
        url = f"/api/cases/{item['bug']}/{item['id']}"
        headers = ORIGIN | {"If-Match": item["revision"]}
        create = ORIGIN | {"If-None-Match": "*"}
        self.assertEqual(self.client.post("/api/cases", headers=create, json=item).status_code, 409)
        changed = item | {"summary": "Settings - Updated behavior"}
        updated = self.client.post("/api/cases", headers=headers, json=changed).json()
        self.assertEqual(self.client.post("/api/cases", headers=headers, json=item).status_code, 409)
        self.assertEqual(self.client.post(url+"/discard", headers=ORIGIN, json=item).status_code, 409)
        self.assertEqual(self.client.post(url+"/discard", json=updated).status_code, 403)
        self.assertEqual(self.client.post(url+"/discard", headers=ORIGIN, json=updated).status_code, 200)
        snapshot = self.client.get("/api/cases").json()
        self.assertEqual(snapshot["items"], [])
        self.assertEqual(snapshot["discarded"], [updated])
        self.assertEqual(self.analyze().status_code, 409)
        self.assertEqual(self.client.post("/api/cases", headers=ORIGIN, json=item).status_code, 409)
        restored = self.client.post(url+"/restore", headers=ORIGIN, json=updated).json()
        self.assertEqual(restored["items"], [updated])
        self.assertEqual(path.read_bytes(), original)
        linked = self.client.post("/api/cases", headers=ORIGIN, json=self.case).json()
        self.assertEqual(self.client.post(url+"/discard", headers=ORIGIN, json=linked).status_code, 409)

    def test_delete_selected_checks_every_revision_and_preserves_review(self):
        draft, reviewed, linked = [
            self.client.post("/api/cases",headers=ORIGIN,json=dict(self.case,id=f"TC-DEL-00{i}",
                review=review,xray=link)).json()
            for i,(review,link) in enumerate([("Draft",""),("Reviewed",""),("Reviewed","ACTMG2-123")],1)]
        url = f"/api/cases/{draft['bug']}"
        targets = {item["id"]:item["revision"] for item in (draft,reviewed)}
        def remove(body):
            return self.client.post(url+"/discard",headers=ORIGIN,json=body)
        self.assertEqual(remove({}).status_code,422)
        self.assertEqual(remove(targets | {reviewed["id"]:"stale"}).status_code,409)
        self.assertEqual(remove(targets | {linked["id"]:linked["revision"]}).status_code,409)
        with patch("app.publish.journal",return_value={reviewed["id"]:{"state":"unknown"}}):
            self.assertEqual(remove(targets).status_code,409)
        self.assertEqual(len(self.client.get("/api/cases").json()["items"]),3)
        result = remove(targets).json()
        self.assertEqual(result["items"],[linked])
        self.assertCountEqual(result["discarded"],[draft,reviewed])
        restored = self.client.post(url+"/"+reviewed["id"]+"/restore",headers=ORIGIN,json=reviewed).json()
        self.assertIn(reviewed,restored["items"])
        self.assertEqual(restored["discarded"],[draft])

    def test_invalid_writes(self):
        self.assertEqual(self.client.post("/api/cases", json=self.case).status_code, 403)
        for change in [dict(mapped=[2]), dict(stepCriteria={"1":[2]}), dict(stepCriteria={"0":[0]}),
                       dict(id="../file"), dict(steps=[]),
                       dict(controls={"13": "wall.room"}), dict(bdd=["WHEN action"]),
                       dict(summary="Verify something"),dict(context={"pr":"javascript:alert(1)"})]:
            r = self.client.post("/api/cases", json=self.case | change, headers={"origin":"http://localhost"})
            self.assertEqual(r.status_code, 422)
            self.assertEqual(r.json()["detail"][0]["loc"][:2], ["body", next(iter(change))])
        self.assertFalse((app.DATA / "local").exists())

    def analyze(self, key="ACTMG2-5466", payload=None):
        kwargs = {"headers": {"origin": "http://localhost"}}
        if payload is not None:
            kwargs["json"] = payload
        return self.client.post(f"/api/analyze/{key}", **kwargs)

    def test_analysis_guards(self):
        self.assertEqual(self.client.post("/api/analyze/ACTMG2-5466").status_code, 403)
        self.assertEqual(self.analyze("ACTMG2-5;exec").status_code, 422)
        with app.analysis_lock:
            self.assertEqual(self.analyze().status_code, 409)
        with patch.object(app, "devin_path", return_value=None):
            self.assertEqual(self.analyze().status_code, 503)

    @patch.object(app, "devin_path", return_value="devin")
    @patch("app.subprocess.Popen")
    @patch("app.subprocess.run")
    def test_analysis(self, run, popen, _):
        prompts = []
        ok = subprocess.CompletedProcess([], 0, b"Logged in", b"")

        def make_proc(stdout=b"", stderr=b"", returncode=0, exc=None, atif=None):
            class FakeProc:
                pid = 4242
                def __init__(self, args):
                    self.returncode = returncode
                    self.args = args
                def poll(self):
                    return self.returncode
                def communicate(self, input=None, timeout=None):
                    prompts.append(input)
                    if exc:
                        raise exc
                    if atif and "--export" in self.args:
                        Path(self.args[self.args.index("--export") + 1]).write_text(json.dumps(atif), encoding="utf-8")
                    return stdout, stderr
                def terminate(self):
                    pass
                def kill(self):
                    pass
                def wait(self, timeout=None):
                    return 0
            return lambda args, **kwargs: FakeProc(args)

        def json_proc(payload, atif=None, trailing=b""):
            return make_proc(json.dumps(payload).encode() + trailing, atif=atif)

        draft = dict(self.case, xray="", owner="not-for-ui")
        for factory, status in [
            (make_proc(b'Checking Jira\r\nTESTFLOW_RESULT\r\n{"blocked":"scope","issueType":"Story"}\r\nConversation exported: out.json\r\n'), 422),
            (json_proc({"blocked":"scope"}), 422),
            (lambda *a, **k: (_ for _ in ()).throw(OSError()), 503),
            (make_proc(exc=subprocess.TimeoutExpired("devin", 1)), 504),
            (make_proc(b"", b"private", 1), 502),
            (make_proc(b"", b"Refusing to run in an untrusted workspace: private", 1), 403),
            (make_proc(b"", b"Error: Agent error: You've reached your monthly usage limit.", 1), 429),
            (json_proc(dict(draft, bug="ACTMG2-1")), 502),
            (json_proc(self.case), 502),
            (json_proc({"blocked":"bitbucket"}), 409),
            (json_proc("bad data"), 502),
        ]:
            run.return_value = ok
            popen.side_effect = factory
            r = self.analyze()
            self.assertEqual(r.status_code, status)
            self.assertNotIn("private", r.text)

        run.return_value = subprocess.CompletedProcess([], 0, b"Not logged in", b"")
        self.assertEqual(self.analyze().status_code, 503)

        run.return_value = ok
        atif = {
            "session_id": "quiet-otter",
            "agent": {"model_name": "Claude Sonnet 4.6"},
            "final_metrics": {"total_prompt_tokens": 18000, "total_cached_tokens": 12000, "total_completion_tokens": 600},
        }
        popen.side_effect = json_proc({"existing": "ACTMG2-5509"}, atif=atif, trailing=b"\nConversation exported: temp.json\n")
        existing_res = self.analyze().json()
        self.assertEqual(existing_res["existing"], "ACTMG2-5509")
        self.assertEqual(existing_res["receipt"]["sessionId"], "quiet-otter")
        self.assertEqual(existing_res["receipt"]["totalTokens"], 18600)
        self.assertEqual(existing_res["receipt"]["cachedTokens"], 12000)
        self.assertEqual(existing_res["receipt"]["model"], "Claude Sonnet 4.6")
        self.assertFalse(app.INBOX.exists())

        popen.side_effect = json_proc(draft, atif=atif)
        body = self.analyze(payload={"expectations": "UI steps only, skip SSH"}).json()
        result = body["items"][0]
        self.assertNotIn("owner", result)
        self.assertEqual(result["review"], "Draft")
        self.assertEqual(body["receipt"]["sessionId"], "quiet-otter")
        called_args = popen.call_args.args[0]
        self.assertIn("normal", called_args)
        self.assertIn("--export", called_args)
        self.assertEqual(called_args[called_args.index("--model") + 1], app.AUTHORING_MODEL)
        self.assertEqual(called_args[-1], "-p")
        self.assertIn(b"UI steps only, skip SSH", prompts[-1])
        self.assertIn(b"never invented labels such as Source A", prompts[-1])
        self.assertEqual(popen.call_args.kwargs["stdin"], subprocess.PIPE)
        large = "Control \u2192 \U0001f600\n" * 8000
        app.ask_devin(large)
        self.assertEqual(prompts[-1].decode(), large + app.RESULT_FORMAT)
        self.assertNotIn(large, popen.call_args.args[0])
        self.assertEqual(popen.call_args.kwargs["cwd"], app.BASE.parent)
        self.assertTrue(self.analyze().json()["reused"])
        popen.side_effect = json_proc(dict(draft, bug="ACTMG2-2"))
        self.assertEqual(self.analyze("ACTMG2-2").status_code, 409)

    @patch.object(app, "devin_path", return_value="devin")
    @patch("app.subprocess.Popen")
    @patch("app.subprocess.run")
    def test_cancel_analysis_and_fast_model(self, run, popen, _):
        self.assertEqual(self.client.post("/api/analyze/cancel").status_code, 403)
        self.assertEqual(self.client.post("/api/analyze/cancel", headers=ORIGIN).json()["state"], "idle")

        run.return_value = subprocess.CompletedProcess([], 0, b"Logged in", b"")
        started, stopped = threading.Event(), threading.Event()

        class BlockingProc:
            pid = 9999
            returncode = -1
            def poll(self):
                return None if not stopped.is_set() else -1
            def communicate(self, input=None, timeout=None):
                started.set()
                stopped.wait(5)
                return b"", b""
            def terminate(self):
                stopped.set()
            def kill(self):
                stopped.set()
            def wait(self, timeout=None):
                return -1

        popen.return_value = BlockingProc()
        with patch("app.terminate_proc", side_effect=lambda p: p.terminate() if p else None):
            with ThreadPoolExecutor(max_workers=1) as pool:
                future = pool.submit(self.analyze, "ACTMG2-5599")
                self.assertTrue(started.wait(5))
                cancelled = self.client.post("/api/analyze/cancel", headers=ORIGIN)
                self.assertEqual(cancelled.status_code, 200)
                self.assertEqual(cancelled.json()["state"], "cancelled")
                res = future.result()
                self.assertEqual(res.status_code, 499)
        self.assertEqual(self.client.get("/api/analyze/status").json()["state"], "cancelled")
        self.assertFalse(app.INBOX.exists())
        self.assertEqual(self.client.post("/api/analyze/clear", headers=ORIGIN).json()["state"], "idle")

        # Verify sprint refresh uses FAST_MODEL and preserves deduplicated linkedTestKeys
        sprint_with_keys = dict(SPRINT, items=[
            dict(SPRINT["items"][0], linkedTests=0, linkedTestKeys=["ACTMG2-9001", "ACTMG2-9002", "ACTMG2-9001"]),
        ])
        with patch("app.ask_devin", return_value=sprint_with_keys) as ask:
            res = self.client.post("/api/sprint/refresh", headers=ORIGIN)
            self.assertEqual(res.status_code, 200)
            self.assertEqual(ask.call_args.kwargs.get("model"), app.FAST_MODEL)
            row = res.json()["items"][0]
            self.assertEqual(row["linkedTestKeys"], ["ACTMG2-9001", "ACTMG2-9002"])
            self.assertEqual(row["linkedTests"], 2)

        # Verify multiple existing Jira test keys are accepted for Story/Bug coverage
        with patch("app.ask_devin", return_value={"existing": ["ACTMG2-5509", "ACTMG2-5510", "ACTMG2-5509"]}):
            multi = self.analyze("ACTMG2-5110")
            self.assertEqual(multi.status_code, 200)
            self.assertEqual(multi.json(), {"existing": ["ACTMG2-5509", "ACTMG2-5510"]})

    @patch("app.ask_devin")
    def test_analysis_evidence_persists_and_is_reused(self, ask):
        pr = dict(url="https://bitbucket.org/arthrexact/matrix-admin-app/pull-requests/70",
                  review="source", commit="d421b5a", author="private")
        evidence = dict(requirements="reviewed", bitbucket="checked", pullRequests=[pr],
                        level="application", reporter="private")
        ask.return_value = dict(result=dict(self.case, xray=""), evidence=evidence)
        result = self.analyze().json()
        report = result["evidence"]
        self.assertEqual(report["level"], "implementation")
        self.assertEqual(report["application"], "notChecked")
        self.assertEqual(report["pullRequests"][0]["commit"], "d421b5a")
        self.assertNotIn("private", json.dumps(result))
        self.assertEqual(self.client.get("/api/analyze/status").json()["result"], result)
        item, = self.client.get("/api/cases").json()["items"]
        self.assertEqual(item["evidence"], report)
        self.assertEqual(self.analyze().json()["evidence"], report)
        ask.assert_called_once()

    @patch("app.ask_devin")
    def test_evidence_is_conservative(self, ask):
        pr = dict(url="https://bitbucket.org/arthrexact/example/pull-requests/1", review="diff")
        base = dict(requirements="reviewed", bitbucket="checked", pullRequests=[pr])
        for change, expected in [
            (dict(application="priorObservation"), "application"),
            (dict(pullRequests=[dict(pr, review="linked")]), "requirements"),
            (dict(bitbucket="unavailable", pullRequests=[dict(pr, review="priorResearch")]), "requirements"),
            (dict(bitbucket="unavailable"), "unconfirmed"),
            (dict(pullRequests=[dict(pr, review="source")]), "unconfirmed"),
            (dict(pullRequests=[pr,pr]), "unconfirmed"),
            (dict(pullRequests=[dict(pr, url="https://invalid.example/private")]), "unconfirmed"),
        ]:
            with self.subTest(change=change):
                ask.return_value = {"result":{"existing":"ACTMG2-5509"}, "evidence":base | change}
                result = self.analyze().json()
                self.assertEqual(result["existing"], "ACTMG2-5509")
                self.assertEqual(result["evidence"]["level"], expected)
                self.assertNotIn("private", json.dumps(result))
        self.assertFalse(app.INBOX.exists())

    @patch("app.ask_devin")
    def test_supplied_pull_request_claims_keep_the_record(self, ask):
        url = "https://bitbucket.org/arthrexact/demo/pull-requests/12"
        ask.return_value = {"result": {}, "evidence": {"requirements": "reviewed", "bitbucket": "unavailable",
                                                       "pullRequests": [{"url": url, "review": "diff"}]}}
        _, evidence = app._ask("x", supplied=[{"pr": url}])
        self.assertEqual(evidence.requirements, "reviewed")
        _, evidence = app._ask("x", supplied=[{"pr": url.replace("/12", "/13")}])
        self.assertEqual(evidence.requirements, "notChecked")

    @patch("app.ask_devin")
    def test_jira_facts_draft_in_one_turn_without_tools(self, ask):
        draft = dict(self.case, xray="", review="Draft", controls={}, stepCriteria={}, mapped=[0])
        context = draft.pop("context")
        ask.return_value = {"drafts": [draft]}
        jira = MagicMock()
        jira.issue.return_value = {"fields": {
            "summary": context["title"] + " for qa@example.com", "issuetype": {"name": "Story"},
            "status": {"name": "Working"},
            "issuelinks": [{"type": {"name": "Test"}, "outwardIssue": {
                "key": "ACTMG2-9", "fields": {"issuetype": {"name": "Test Plan"}}}}],
            "customfield_10200": {"content": [
                {"type": "heading", "content": [{"type": "text", "text": "Show the value"}]},
                {"type": "paragraph", "content": [{"type": "text", "text": "Given a room"}]},
                {"type": "paragraph", "content": [{"type": "text", "text": "Then the value shows"}]},
                {"type": "heading", "content": [{"type": "text", "text": "Limits"}]},
                {"type": "paragraph", "content": [{"type": "text", "text": "At most 8 values."}]}]}}}
        jira.search.return_value = ([{"key": "ACTMG2-7", "title": "Older test"}], True)
        facts = jira_facts.read(jira, draft["bug"])
        with patch("jira_facts.gather", return_value=facts):
            item, = self.analyze().json()["items"]
        prompt = ask.call_args.args[0]
        self.assertIn("Do not call tools", prompt)
        self.assertIn("ACTMG2-7", prompt)
        self.assertNotIn("qa@example.com", prompt)
        self.assertEqual(item["context"]["criteria"],
                         ["Show the value\nGiven a room\nThen the value shows", "Limits\nAt most 8 values."])
        self.assertEqual(item["context"]["plan"], "ACTMG2-9")
        self.assertEqual(item["evidence"]["existingTests"], "reviewed")

    def test_compact_reply_missing_its_last_brace_is_read(self):
        reply = b'TESTFLOW_RESULT\n{"shared":{"drafts":[{"id":"A"}]}'
        self.assertEqual(app.decode_answer(reply), {"shared": {"drafts": [{"id": "A"}]}})
        for broken in (b'TESTFLOW_RESULT\n{"items":[1]', b'TESTFLOW_RESULT\n{"shared":{"drafts":[{"id":'):
            with self.assertRaises(ValueError):
                app.decode_answer(broken)

    def test_scenarios_in_one_paragraph_are_separate_criteria(self):
        text = "GIVEN a\nTHEN b\n\nGIVEN c\nWHEN d\nTHEN e"
        field = {"content": [{"type": "paragraph", "content": [{"type": "text", "text": text}]}]}
        self.assertEqual(jira_facts.criteria_list(field), ["GIVEN a\nTHEN b", "GIVEN c\nWHEN d\nTHEN e"])

    @patch("app.ask_devin")
    def test_failing_drafts_are_repaired_once(self, ask):
        draft = dict(self.case, xray="", review="Draft", controls={}, stepCriteria={}, mapped=[0])
        context = draft.pop("context")
        broken = dict(draft, preconditions=["A display is already set to streamback"])
        fixed = dict(draft, preconditions=["A display is connected"])
        ask.side_effect = [{"drafts": [broken]}, {"drafts": [fixed]}]
        facts = {"ticket": dict(context, criteria=["Then it shows"], plan="", comments=[], description="D"),
                 "searchComplete": True}
        with patch("jira_facts.gather", return_value=facts):
            item, = self.analyze().json()["items"]
        self.assertEqual(ask.call_count, 2)
        self.assertIn("already set to streamback", ask.call_args.args[0])
        self.assertEqual(item["preconditions"], ["A display is connected"])

        ask.side_effect = [{"drafts": [broken]}, {"drafts": "unusable"}]
        with patch("jira_facts.gather", return_value=facts), patch("app.cases", return_value={"items": [], "skipped": []}), \
                patch("app.save_batch", side_effect=lambda key, drafts, repairs: {"items": [d.model_dump(mode="json") for d in drafts]}):
            item, = self.analyze().json()["items"]
        self.assertEqual(item["preconditions"], broken["preconditions"])

    @patch("app.ask_devin")
    def test_compact_drafts_are_saved_standalone(self, ask):
        draft = dict(self.case, xray="", review="Draft", controls={}, mapped=[], stepCriteria={"1": [0], "99": [0]})
        context = draft.pop("context")
        ask.return_value = {"shared": {"context": context, "setup": {"S1": [["Open the app.", "", "The app opens."]]}},
                            "drafts": [dict(draft, setup="S1")]}
        item, = self.analyze().json()["items"]
        self.assertEqual(item["stepCriteria"], {})
        self.assertEqual(item["steps"][0], ["Open the app.", "", "The app opens."])
        self.assertEqual(item["steps"][1:], draft["steps"])
        self.assertEqual(item["context"]["title"], context["title"])

    @patch("app.ask_devin")
    def test_evidence_modes_and_blocked_result(self, ask):
        for mode, payload in [
            ("questions", {"questions":["What should be displayed?"]}),
            ("outline", {"outline":[dict(title="Page - Display", intent="Check the page")]}),
            ("draft", {"story":{"title":"Page","issueType":"Story"}}),
        ]:
            ask.return_value = dict(result=payload, evidence={"requirements":"reviewed"})
            result = self.analyze(payload={"mode":mode}).json()
            self.assertEqual(result["evidence"]["level"], "requirements")
            self.assertIn(next(iter(payload)), result)
        ask.return_value = dict(result={"blocked":"jira"}, evidence={})
        self.assertEqual(self.analyze().status_code, 409)
        self.assertFalse(app.INBOX.exists())

    @patch("app.ask_devin")
    def test_bug_preview_never_charges_for_automatic_retry(self, ask):
        preview = {"story": {"issueType":"Bug", "title":"Bug without a plan", "criteria":["First","Second"]}}
        existing = {"existing":"ACTMG2-5509"}
        ask.side_effect = [preview, existing]
        response = self.analyze("ACTMG2-5278")
        self.assertEqual(response.status_code, 502)
        self.assertIn("story preview", response.json()["detail"])
        ask.assert_called_once()
        self.assertEqual(self.client.get("/api/analyze/status").json()["state"], "error")
        self.assertFalse(app.INBOX.exists())
        self.assertEqual(self.analyze("ACTMG2-5278").json(), existing)
        self.assertEqual(ask.call_count, 2)

    @patch("app.ask_devin")
    def test_story_bdd_preflight(self, ask):
        key = "ACTMG2-5442"
        context = dict(issueType="Story", title="Regulatory Info Page", criteria=["Display information"])
        base = dict(self.case, bug=key, context=context, xray="", mapped=[0], stepCriteria={"1":[0]},
                    controls={}, steps=[["Open information", "", "UDI is visible"]])
        expected = ["GIVEN Settings is open", "WHEN I tap Info", "THEN UDI is visible"]
        variants = [
            expected,
            ["Given Settings is open", "When I tap Info", "Then UDI is visible"],
            "Scenario: Information\r\nGiven: Settings is open\r\n\r\nWhen: I tap Info\r\nThen: UDI is visible",
            {"then":"UDI is visible", "given":"Settings is open", "when":"I tap Info"},
            ["- **GIVEN** Settings is open", "- **WHEN** I tap Info", "- **THEN** UDI is visible"],
            ["\n".join(expected + ["And Info stays open"])],
        ]
        drafts = [dict(base, id=f"TC-REG-INFO-{i:03}", summary=f"Info - Example {i}", bdd=bdd)
                  for i, bdd in enumerate(variants, 1)]
        ask.return_value = {"result":{"drafts":drafts}, "evidence":{"requirements":"reviewed"}}
        response = self.analyze(key, {"allowNoPlan":True})
        self.assertEqual(response.status_code, 200, response.text)
        items = response.json()["items"]
        self.assertEqual([item["bdd"] for item in items], [expected]*5 + [expected + ["AND Info stays open"]])
        self.assertEqual(self.client.get("/api/cases").json()["items"], items)
        self.assertTrue(self.analyze(key).json()["reused"])
        ask.assert_called_once()

    @patch("app.ask_devin")
    def test_component_default_does_not_require_an_ai_retry(self, ask):
        key = "ACTMG2-5442"
        base = dict(self.case, bug=key, xray="", context=dict(self.case["context"], issueType="Story", plan=""))
        del base["component"]
        variants = [{}, {"component": None}, {"component": "  "}, {"component": []}, {"component": "matrix-api"}]
        ask.return_value = [dict(base | variant, id=f"TC-RESULT-{i:03}", summary=f"Settings - Outcome {i}")
                            for i, variant in enumerate(variants, 1)]
        response = self.analyze(key, {"allowNoPlan": True})
        self.assertEqual(response.status_code, 200, response.text)
        items = response.json()["items"]
        self.assertEqual([item["component"] for item in items], ["matrix-app"] * 4 + ["matrix-api"])
        self.assertEqual(app.pending_repairs(), [])
        ask.assert_called_once()
        self.assertEqual(self.client.post("/api/cases", headers=ORIGIN, json=items[0] | {"component": ""}).status_code, 422)

    @patch("app.ask_devin")
    def test_bad_bdd_isolated_without_retry_or_raw_fields(self, ask):
        key = "ACTMG2-5442"
        first = dict(self.case, bug=key, xray="", context=dict(self.case["context"], issueType="Story", plan=""))
        second = dict(first, id="TC-REG-INFO-002", summary="Info - Other result")
        del second["bdd"]
        for index, change in enumerate([
            {}, {"bdd":None}, {"bdd":["Given setup", "When I tap"]},
            {"bdd":"Given setup\nThen visible\nWhen tap"},
            {"bdd":["Given setup", "When tap", "Then visible", "And more", "When extra"]},
            {"bdd":{"given":"setup", "when":"tap", "then":"visible", "other":"private"}},
            {"bdd":{"given":"setup", "when":"tap", "then":""}},
            {"bdd":["Given setup", "When tap", "Then visible\nScenario: private"]},
        ]):
            with self.subTest(change=change):
                ticket = f"ACTMG2-{6000+index}"
                ask.reset_mock()
                ask.return_value = {"items":[dict(first, bug=ticket, id=f"TC-GOOD-{index}"),
                                             dict(second | change, bug=ticket, id=f"TC-BAD-{index}")]}
                r = self.analyze(ticket, {"allowNoPlan":True})
                self.assertEqual(r.status_code, 200, r.text)
                valid, = r.json()["items"]
                repair, = r.json()["repairs"]
                self.assertEqual(repair["invalid"], ["bdd"])
                self.assertEqual(self.analyze(ticket).json()["items"], [valid])
                self.assertNotIn("private", r.text)
                ask.assert_called_once()
                self.assertIn(repair, self.client.get("/api/repairs").json())
                if index == 0:
                    fixed = repair | {"bdd": first["bdd"]}
                    saved = self.client.post("/api/cases", headers=ORIGIN | {"X-Repair":"true","If-None-Match":"*"}, json=fixed)
                    self.assertEqual(saved.status_code, 200)
                else:
                    response = self.client.post(f"/api/repairs/{ticket}/{repair['id']}/dismiss", headers=ORIGIN)
                    self.assertEqual(response.status_code, 200)
                self.assertEqual(self.client.get("/api/repairs").json(), [])
                self.assertEqual(self.client.get("/api/analyze/status").json()["result"]["repairs"], [])

    @patch("app.ask_devin")
    def test_gap_preflight_and_assessment_without_proposals(self, ask):
        item = self.client.post("/api/cases", headers=ORIGIN, json=self.case).json()
        request = dict(mode="gaps", researchMode="automatic", targets={item["id"]:item["revision"]})
        def plan(mode):
            return self.client.post("/api/authoring/plan/"+item["bug"], headers=ORIGIN,
                                    json=request | {"researchMode":mode}).json()
        auto, saved = plan("automatic"), plan("saved")
        self.assertTrue(auto["research"])
        self.assertFalse(saved["research"])
        self.assertEqual(self.analyze(payload=request | {"approvedPlan":saved["id"]}).status_code,409)
        ask.assert_not_called()
        question = "What should be shown when a source disconnects?"
        assessment = dict(positive=dict(tests=[item["id"]], finding="Normal operation"),
                          negative=dict(tests=[], finding="Missing failure behavior"),
                          edge=dict(tests=[], finding="No documented boundaries"),
                          recovery=dict(tests=[], finding="Reconnect behavior unknown"),
                          questions=[question], rationale="No supported outcome for disconnect.")
        ask.return_value = {"result":{"assessment":assessment,"proposals":[]},"evidence":{"requirements":"reviewed"}}
        response = self.analyze(payload=request | {"approvedPlan":plan("automatic")["id"]}).json()
        self.assertTrue(response["research"])
        self.assertEqual(response["assessment"],assessment)
        self.assertEqual(response["proposals"],[])
        self.assertIn("Read the Jira issue",ask.call_args.args[0])
        self.assertIn(item["steps"][-1][0],ask.call_args.args[0])
        self.assertIn("Always supply the assessment",ask.call_args.args[0])
        assessment["negative"]["tests"] = ["TC-UNKNOWN"]
        ask.return_value = {"assessment":assessment,"proposals":[item,dict(item,summary="Room - Lost signal")]}
        result = self.analyze(payload=request | {"researchMode":"saved","approvedPlan":plan("saved")["id"]}).json()
        self.assertFalse(result["research"])
        self.assertIn("Offline. No tools",ask.call_args.args[0])
        self.assertIn("unconfirmed",result["coverageWarning"])
        self.assertEqual(result["duplicates"],1)
        self.assertEqual(result["proposals"][0]["summary"],"Room - Lost signal")
        self.assertEqual(self.client.get("/api/cases").json()["items"],[item])

    @patch("app.ask_devin")
    def test_story_gaps_are_not_limited_to_unmapped_criteria(self, ask):
        story = dict(self.case["context"], issueType="Story", criteria=["Show available sources"])
        base = dict(self.case, context=story, mapped=[0], stepCriteria={}, xray="",
                    preconditions=["Two available sources"], notes=["Negative coverage: detect missing sources"])
        ask.return_value = [base]
        item, = self.analyze().json()["items"]
        self.assertIn("distinct setup, trigger and observable outcome", ask.call_args.args[0])
        ask.return_value = [dict(base,summary="Source list - Unavailable source excluded",
                                 preconditions=["One unavailable and one available source"],
                                 notes=["Negative scenario: mixed availability. Supplemental."])]
        result = self.analyze(payload=dict(mode="gaps",targets={item["id"]:item["revision"]})).json()
        prompt = ask.call_args.args[0]
        self.assertIn("Two available sources", prompt)
        self.assertIn("even when every AC is mapped", prompt)
        self.assertNotIn("Negative coverage: detect missing sources", prompt)
        self.assertEqual(result["proposals"][0]["preconditions"], ["One unavailable and one available source"])
        self.assertEqual(len(app.ticket_cases(item["bug"])),1)

    @patch("app.ask_devin")
    def test_preview_scope_history_and_gaps(self, ask):
        base = self.client.post("/api/cases", headers=ORIGIN, json=self.case).json()
        targets = {base["id"]: base["revision"]}
        opts = dict(mode="refine", targets=targets, steps=[1], expectations="Clarify step one")
        self.assertEqual(self.analyze(payload=opts | {"targets": {base["id"]: "stale"}}).status_code, 409)
        self.assertEqual(self.analyze(payload=opts | {"steps": [999]}).status_code, 422)
        ask.assert_not_called()
        row = ["Select room", "", "Room appears"]
        ask.return_value = {base["id"]: {"steps": {"2": row}}}
        self.assertEqual(self.analyze(payload=opts).status_code, 502)
        ask.return_value = {base["id"]: {"steps": {"1": row}}}
        change, = self.analyze(payload=opts).json()["proposals"]
        self.assertEqual(change["steps"], [row] + base["steps"][1:])
        self.assertNotIn(base["steps"][-1][0], ask.call_args.args[0])
        self.assertIn("never invented labels such as Source A", ask.call_args.args[0])
        ask.return_value = [base, dict(base, summary="Room - A separate outcome")]
        proposal, = self.analyze(payload=dict(mode="gaps", targets=targets)).json()["proposals"]
        self.assertEqual(proposal["xray"], "")
        self.assertNotEqual(proposal["id"], base["id"])
        self.assertEqual(self.client.get("/api/cases").json()["items"], [base])
        self.client.post("/api/cases", headers=ORIGIN | {"If-Match": base["revision"]}, json=change)
        history = self.client.get(f"/api/history/{base['bug']}/{base['id']}").json()
        self.assertEqual(history[0]["item"], base)
        stale = ORIGIN | {"X-Source-Revision": proposal["sourceRevision"], "If-None-Match":"*"}
        self.assertEqual(self.client.post("/api/cases", headers=stale, json=proposal).status_code, 409)

    @patch("app.ask_devin")
    def test_batch_accepts_compound_setup_and_action_without_retry(self, ask):
        cases = [self.client.post("/api/cases", headers=ORIGIN, json=dict(
            self.case, id=f"TC-LOG-{n}", xray="", summary=f"Logging - Outcome {n}")).json() for n in range(4)]
        opts = dict(mode="refine", batch=True, expectations="Clarify the offline behavior",
                    targets={c["id"]: c["revision"] for c in cases})
        ask.return_value = {c["id"]: {"bdd": ["GIVEN offline", "AND enabled", "WHEN an event occurs",
                                             "AND the device reconnects", "THEN it is sent", "AND it appears"]}
                            for c in cases}
        result = self.analyze(payload=opts)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(len(result.json()["proposals"]), 4)
        self.assertEqual(result.json()["proposals"][0]["bdd"], ask.return_value["TC-LOG-0"]["bdd"])
        prompt = ask.call_args.args[0]
        self.assertIn('"sharedReferences":', prompt)
        payload = json.loads(prompt.split("\n", 1)[1])
        self.assertTrue(all("references" not in case for case in payload["cases"].values()))
        self.assertIn("Blocked:", prompt)
        ask.assert_called_once()
        ask.return_value["TC-LOG-2"]["bdd"] = ["GIVEN offline", "AND enabled", "THEN sent"]
        bad = self.analyze(payload=opts)
        self.assertEqual(bad.status_code, 200)
        self.assertIn("bdd", bad.json()["issues"]["TC-LOG-2"])
        self.assertEqual(len(bad.json()["proposals"]), 4)
        self.assertEqual({c["id"]:c["revision"] for c in app.cases()["items"]}, opts["targets"])
        app.analysis_state.update(app.IDLE)
        recovered = self.client.get("/api/analyze/status").json()["result"]
        self.assertTrue(recovered["recovered"])
        self.assertEqual(recovered["proposals"], bad.json()["proposals"])
        self.assertEqual(ask.call_count, 2)
        self.client.post("/api/analyze/clear", headers=ORIGIN)
        self.assertEqual(self.client.get("/api/analyze/status").json()["state"], "idle")
        ask.return_value = {"TC-OTHER-1": {"notes": ["Outside selection"]}}
        self.assertEqual(self.analyze(payload=opts).status_code, 502)
        ask.return_value.update({"TC-LOG-0": {"notes": ["Ready"]}, "TC-LOG-1": {"xray": "ACTMG2-123"},
                                 "TC-LOG-2": {"steps": []}})
        partial = self.analyze(payload=opts).json()
        self.assertEqual([p["id"] for p in partial["proposals"]], ["TC-LOG-0"])
        self.assertEqual(set(partial["issues"]), {"Scope", "TC-LOG-1", "TC-LOG-2"})
        self.assertEqual(set(app.activity.latest_preview(app.DATA)["patches"]), {"TC-LOG-0", "TC-LOG-2"})
        with patch("activity.remember_preview", side_effect=OSError()):
            self.assertIn("recoveryWarning", self.analyze(payload=opts).json())
        with patch("app.ticket_cases", return_value=[]):
            app.analysis_state.update(app.IDLE)
            self.assertIsNone(self.client.get("/api/analyze/status").json()["result"])
            stale = self.client.get("/api/executions/"+partial["runId"]).json()["preview"]
            self.assertEqual(stale["proposals"], [])
            self.assertIn("changed", stale["issues"]["TC-LOG-0"])

    @patch("app.ask_devin")
    def test_split_only_after_exact_approval_and_recover_partial(self, ask):
        cases = [self.client.post("/api/cases", headers=ORIGIN, json=dict(
            self.case, id=f"TC-BATCH-{n}", xray="", summary=f"Logging - Outcome {n}")).json() for n in range(11)]
        body = dict(mode="refine", batch=True, expectations="Improve setup",
                    targets={c["id"]: c["revision"] for c in cases})
        url = "/api/authoring/plan/ACTMG2-5466"
        self.assertEqual(self.client.post(url, headers=ORIGIN, json=body | {"batch": False}).status_code, 422)
        self.assertEqual(self.client.post(url, headers=ORIGIN, json=body | {"research": True}).status_code, 422)
        plan = self.client.post(url, headers=ORIGIN, json=body).json()
        self.assertEqual(plan["requests"], 2)
        self.assertEqual(self.analyze(payload=body).status_code, 409)
        body["approvedPlan"] = plan["id"]
        self.assertEqual(self.analyze(payload=body | {"expectations":"Other"}).status_code, 409)
        ask.assert_not_called()
        def respond(prompt, model=None):
            batch = json.loads(prompt.split("\n", 1)[1])
            return {key: {"notes":["Updated"]} for key in batch["cases"]}
        ask.side_effect = respond
        result = self.analyze(payload=body).json()
        self.assertEqual(len(result["proposals"]), 11)
        self.assertEqual(ask.call_count, 2)
        ask.side_effect = [{"TC-BATCH-0":{"notes":["First"]}}, {"TC-BATCH-0":{"notes":["Wrong scope"]}}]
        partial = self.analyze(payload=body).json()
        self.assertIn("Stopped at request 2", partial["recoveryWarning"])
        self.assertEqual(partial["proposals"][0]["notes"], ["First"])
        self.assertEqual(len(app.activity.latest_preview(app.DATA)["patches"]), 1)
        ask.side_effect = [app.HTTPException(503, "offline")]
        self.assertEqual(self.analyze(payload=body).status_code, 503)

    @patch("app.ask_devin")
    def test_twelve_case_suite_scope_and_invalid_proposal(self, ask):
        suite = [self.client.post("/api/cases", headers=ORIGIN, json=dict(self.case, xray="", id=f"TC-S-{n}",
                 summary=f"Settings - Outcome {n}")).json() for n in range(12)]
        targets = {case["id"]: case["revision"] for case in suite}
        ask.return_value = []
        response = self.analyze(payload={"mode":"gaps", "targets":targets})
        self.assertEqual(response.json()["proposals"], [])
        self.assertIn("unconfirmed", response.json()["coverageWarning"])
        ask.assert_called_once()
        self.assertEqual(self.analyze(payload={"mode":"gaps", "targets":dict(list(targets.items())[:2])}).status_code, 409)
        small = dict(list(targets.items())[:2])
        opts = {"mode":"refine","targets":small,"expectations":"Clarify notes."}
        ask.return_value = {"TC-S-0":{"xray":"ACTMG2-123"}}
        self.assertEqual(self.analyze(payload=opts).status_code, 502)
        ask.return_value = {name:{"notes":["New note"]} for name in small}
        result = self.analyze(payload=opts).json()["proposals"]
        self.assertEqual([c["notes"] for c in result], [["New note"],["New note"]])
        self.assertEqual(len(self.client.get("/api/cases").json()["items"]), 12)

    @patch("app.ask_devin")
    def test_partial_invalid_ticket_rejected_before_staging(self, ask):
        base = dict(self.case, xray="", context=dict(self.case["context"], issueType="Story"))
        ask.return_value = [base, dict(base, id="TC-S-22", bug="ACTMG2-22", steps=[], summary="Room - Second")]
        self.assertEqual(self.analyze().status_code, 502)
        self.assertEqual(self.client.get("/api/repairs").json(), [])
        self.assertEqual(self.client.get("/api/cases").json()["items"], [])

    def test_usage_distinguishes_unknown(self):
        for receipt in (None, {"totalTokens": 123}):
            app.activity.record(app.DATA, app.time.time(), "ACTMG2-1", "refine", "fixture", receipt)
        result = self.client.get("/api/usage").json()
        self.assertEqual(result["today"], {"runs": 2, "tokens": 123, "unknown": 1})
        self.assertEqual(result["session"], result["today"])

    @patch("app.ask_devin")
    def test_generation_repairs_preserve_recognizable_clauses_and_siblings(self, ask):
        base = dict(self.case, xray="", context=dict(self.case["context"],issueType="Story"))
        invalid = ["GIVEN the console is online", "THEN the switch appears"]
        ask.return_value = dict(base, bdd=invalid)
        self.assertEqual(self.analyze().json()["repairs"][0]["bdd"], invalid)
        key = "ACTMG2-123"
        ask.return_value = [dict(base, bug=key, id="TC-GOOD-01"),
                            dict(base, bug=key, id="TC-SECOND-02", summary="Settings - Saved", priority="")]
        result = self.analyze(key).json()
        self.assertEqual(result["items"][0]["id"], "TC-GOOD-01")
        self.assertEqual(result["repairs"][0]["invalid"], ["priority"])
        self.assertEqual(ask.call_count, 2)

    @patch("app.ask_devin")
    def test_recover_failed_inbox_write_without_repeating_generation(self, ask):
        ask.return_value = dict(self.case, xray="")
        with patch("app.os.link", side_effect=OSError("offline disk")), self.assertRaises(OSError):
            self.analyze()
        run, = app.execution_history()
        self.assertTrue(run["staged"])
        self.assertFalse(list(app.INBOX.rglob("draft*.json")))
        path = f"/api/executions/{run['id']}/recover"
        self.assertEqual(self.client.post(path,headers=ORIGIN).json()["repairs"][0]["id"], self.case["id"])
        self.assertEqual(self.client.post(path,headers=ORIGIN).status_code,409)
        ask.assert_called_once()

    @patch("app.ask_devin")
    def test_saved_execution_survives_empty_and_dismiss_is_scoped(self, ask):
        case = self.client.post("/api/cases", headers=ORIGIN, json=dict(self.case,xray="")).json()
        opts = dict(mode="refine",batch=True,targets={case["id"]:case["revision"]},expectations="Improve")
        ask.side_effect = [{case["id"]:{"notes":["first"]}}, {}]
        first = self.analyze(payload=opts).json()["runId"]
        second = self.analyze(payload=opts).json()["runId"]
        self.assertNotEqual(first, second)
        self.assertIsNone(app.activity.latest_preview(app.DATA))
        self.assertEqual(len(app.execution_history()), 2)
        self.assertEqual(app.execution(first)["preview"]["proposals"][0]["notes"], ["first"])
        self.assertTrue(self.client.post(f"/api/executions/{first}/dismiss",headers=ORIGIN).is_success)
        self.assertEqual(self.client.get(f"/api/executions/{first}").status_code, 404)
        self.assertEqual(app.execution(second)["state"],"done")

    @patch("app.signed_in",return_value=True)
    @patch("app.devin_path",return_value="fake")
    @patch("app.subprocess.Popen")
    def test_deadline_drains_complete_answer_without_saving_or_retry(self, make, *_):
        proc = make.return_value
        proc.poll.return_value = 0
        output = b"TESTFLOW_RESULT\r\n" + json.dumps(dict(self.case,xray="")).encode()
        proc.communicate.side_effect = [subprocess.TimeoutExpired("fake", 900), (output,b"")]
        response = self.analyze().json()
        self.assertIn("deadline", response["recoveryWarning"])
        self.assertEqual(response["repairs"][0]["id"], self.case["id"])
        self.assertFalse(app.ticket_cases(self.case["bug"]))
        make.assert_called_once()
        self.assertGreater(proc.communicate.call_args_list[0].kwargs["timeout"],300)
        with patch.dict(app.os.environ, TESTFLOW_OFFLINE_SECONDS="invalid"):
            self.assertEqual(app.time_limit(False),300)

    @patch("app.ask_devin")
    def test_analysis_errors_are_specific_and_private(self, ask):
        draft = dict(self.case, xray="")
        for payload, expected in [
            (dict(draft, bdd=["private input"]), "bdd"),
            ([], "no drafts"),
            ([draft, dict(draft, id="TC-ALT-002", summary="Other - Outcome")], "one regression"),
            (dict(draft, context=dict(draft["context"], title="")), "ticket details"),
        ]:
            ask.return_value = payload
            response = self.analyze()
            self.assertEqual(response.status_code, 502)
            self.assertIn(expected, response.json()["detail"])
            self.assertNotIn("private input", response.text)
            self.assertEqual(self.client.get("/api/analyze/status").json()["error"], response.json()["detail"])
        self.assertFalse(app.INBOX.exists())

    @patch("app.ask_devin")
    def test_story(self, ask):
        context=dict(self.case["context"],issueType="Story")
        ask.return_value={"story":context}
        self.assertEqual(self.analyze().json()["story"]["criteria"],context["criteria"])
        self.assertFalse(app.INBOX.exists())
        first=dict(self.case,context=context,xray="")
        ask.return_value=[first]
        self.assertEqual(self.analyze(payload={"allowNoPlan":False}).status_code,502)
        context["plan"]="ACTMG2-222"
        second=dict(first,id="TC-PLAN-002",summary="Wall - Other behavior")
        for invalid in [first,dict(second,context=dict(context,plan="ACTMG2-333")),dict(second,review="Reviewed")]:
            ask.return_value=[first,invalid]
            self.assertEqual(self.analyze().status_code,502)
            self.assertFalse(app.INBOX.exists())
        ask.return_value=[first,second]
        items=self.analyze().json()["items"]
        self.assertEqual(len(items),2)
        self.assertEqual(items,self.client.get("/api/cases").json()["items"])
        self.assertEqual(self.analyze().json()["items"],items)

    @patch("app.ask_devin")
    def test_research_decision_preflight_and_live_retry(self, ask):
        case = self.client.post("/api/cases", headers=ORIGIN, json=dict(self.case,xray="")).json()
        key = case["bug"]
        opts = dict(mode="refine",batch=True,targets={case["id"]:case["revision"]},
                    expectations="Rewrite these tests",researchMode="automatic")
        def plan(**changes):
            return self.client.post("/api/authoring/plan/"+key,headers=ORIGIN,json=opts|changes).json()
        live=plan()
        self.assertTrue(live["research"])
        self.assertFalse(plan(expectations="Improve wording")["research"])
        self.assertFalse(plan(researchMode="saved")["research"])
        self.assertTrue(plan(researchMode="refresh",expectations="Fix BDD")["research"])
        self.assertTrue(plan(expectations="Update BDD using latest implementation")["research"])
        self.assertEqual(self.analyze(payload=opts|{"approvedPlan":plan(researchMode="saved")["id"]}).status_code,409)
        ask.assert_not_called()
        ask.side_effect=app.HTTPException(504,"Timed out")
        self.assertEqual(self.analyze(payload=opts|{"approvedPlan":live["id"]}).status_code,504)
        self.assertIn("timed out",self.client.get("/api/research/"+key).json()["reason"])
        ask.side_effect=None
        ask.return_value={"result":{},"evidence":{"requirements":"reviewed","bitbucket":"checked",
            "pullRequests":[{"url":"https://bitbucket.org/arthrexact/project/pull-requests/123","review":"diff"}]}}
        self.assertEqual(self.analyze(payload=opts|{"approvedPlan":plan()["id"]}).status_code,200)
        self.assertFalse(plan()["research"])
        self.assertEqual(ask.call_count,2)

    def attach(self, data=b"\x89PNG\r\n\x1a\nfixture"):
        return self.client.post("/api/attachments", headers=ORIGIN, content=data)

    def test_attachment_validation_and_cleanup(self):
        self.assertEqual(self.client.post("/api/attachments", content=b"\x89PNG\r\n\x1a\n").status_code, 403)
        for data in (b"", b"GIF89a", b"<svg onload=alert(1)>", b"RIFF1234WAVE"):
            self.assertEqual(self.attach(data).status_code, 415)
        with patch.object(app.attachments, "MAX_BYTES", 20):
            self.assertEqual(self.attach(b"\xff\xd8\xff" + b"x" * 20).status_code, 413)
        self.assertFalse(app.attachment_folder().exists())
        for data, kind in [(b"\x89PNG\r\n\x1a\n1", "image/png"), (b"\xff\xd8\xff1", "image/jpeg"),
                           (b"RIFF1234WEBP", "image/webp")]:
            name = self.attach(data).json()["id"]
            shown = self.client.get("/api/attachments/" + name)
            self.assertEqual((shown.content, shown.headers["content-type"]), (data, kind))
        self.assertEqual(self.client.get("/api/attachments/..%5Csprint.json").status_code, 422)
        self.assertEqual(self.client.delete("/api/attachments/" + name).status_code, 403)
        self.assertEqual(self.client.delete("/api/attachments/" + name, headers=ORIGIN).status_code, 200)
        self.assertEqual(self.client.get("/api/attachments/" + name).status_code, 404)
        self.assertEqual(len(list(app.attachment_folder().iterdir())), 2)
        for path in app.attachment_folder().iterdir():
            app.os.utime(path, (1, 1))
        recent = self.attach().json()["id"]
        self.assertEqual([x.name for x in app.attachment_folder().iterdir()], [recent])

    @patch("app.ask_devin")
    def test_refinement_images_bind_to_the_plan_and_fail_visibly(self, ask):
        case = self.client.post("/api/cases", headers=ORIGIN, json=dict(self.case, xray="")).json()
        image = self.attach().json()["id"]
        opts = dict(mode="refine", researchMode="saved", targets={case["id"]: case["revision"]},
                    expectations="Match the labels in the screenshot")

        def plan(**changes):
            return self.client.post("/api/authoring/plan/" + case["bug"], headers=ORIGIN, json=opts | changes)
        plain = plan().json()["id"]
        approved = opts | {"images": [image], "approvedPlan": plan(images=[image]).json()["id"]}
        self.assertNotEqual(plain, approved["approvedPlan"])
        self.assertEqual(self.analyze(payload=approved | {"approvedPlan": plain}).status_code, 409)
        self.assertEqual(plan(images=[image] * 5).status_code, 422)
        self.assertEqual(plan(images=["../../app.py"]).status_code, 422)
        ask.assert_not_called()

        ask.return_value = {case["id"]: {"notes": ["Label from tester image"]}}
        self.assertEqual(self.analyze(payload=approved).json()["proposals"][0]["notes"], ["Label from tester image"])
        self.assertIn((app.attachment_folder() / image).resolve().as_posix(), ask.call_args.args[0])
        for payload in (approved, approved | {"batch": True, "approvedPlan": plan(images=[image], batch=True).json()["id"]}):
            ask.return_value = {"blocked": "image"}
            response = self.analyze(payload=payload)
            self.assertEqual(response.status_code, 409)
            self.assertIn("could not view", response.json()["detail"])

        calls = ask.call_count
        self.client.delete("/api/attachments/" + image, headers=ORIGIN)
        self.assertIn("attach it again", plan(images=[image]).json()["detail"])
        self.assertEqual(self.analyze(payload=approved).status_code, 409)
        self.assertEqual(ask.call_count, calls)

    @patch("app.ask_devin")
    def test_generation_modes_receive_images(self, ask):
        image = self.attach().json()["id"]
        path = (app.attachment_folder() / image).resolve().as_posix()
        for mode in ("draft", "outline", "questions"):
            for blocked in ({"blocked": "image"}, {"result": {"blocked": "image"}, "evidence": {}}):
                ask.return_value = blocked
                response = self.analyze(payload={"mode": mode, "images": [image]})
                self.assertIn("could not view", response.json()["detail"])
                self.assertIn(path, ask.call_args.args[0])
        key = self.case["bug"]
        app.atomic_save(app.DATA / ".cache" / "tickets" / f"{key}.json", app.TicketPreview(
            key=key, issueType="Story", title="Saved title", description="Saved behavior", fetchedAt=app.time.time(),
            criteria=self.case["context"]["criteria"]))
        ask.return_value = [dict(self.case, xray="")]
        self.assertEqual(self.analyze(payload={"researchMode": "saved", "images": [image]}).status_code, 200)
        self.assertIn(path, ask.call_args.args[0])

    @patch("app.ask_devin")
    def test_batch_restores_shared_steps_and_isolates_unknown_ones(self, ask):
        long = ["Disconnect the test system from the network", "", "The system shows no internet connectivity anywhere"]
        cases = [self.client.post("/api/cases", headers=ORIGIN, json=dict(
            self.case, id=f"TC-REF-{n}", xray="", summary=f"Offline - Outcome {n}", steps=[long, ["Open", str(n), "Visible"]],
            controls={}, stepCriteria={})).json() for n in range(3)]
        ask.return_value = {"TC-REF-0": {"steps": ["@step0", ["Reconnect", "", "Online"]]},
                            "TC-REF-1": {"steps": ["@step9"]}, "TC-REF-2": {"steps": [["@step0", "New data", "New result"]]}}
        result = self.analyze(payload=dict(mode="refine", batch=True, expectations="Add recovery",
                                           targets={c["id"]: c["revision"] for c in cases})).json()
        self.assertIn('"@step0"', ask.call_args.args[0])
        self.assertEqual([p["id"] for p in result["proposals"]], ["TC-REF-0"])
        self.assertEqual(result["proposals"][0]["steps"], [long, ["Reconnect", "", "Online"]])
        self.assertEqual(set(result["issues"]), {"TC-REF-1", "TC-REF-2"})
        self.assertIn("could not be restored", result["issues"]["TC-REF-1"])

    @patch("app.signed_in", return_value=True)
    @patch("app.devin_path", return_value="fake")
    @patch("app.subprocess.Popen")
    def test_result_reports_images_devin_actually_viewed(self, make, *_):
        case = self.client.post("/api/cases", headers=ORIGIN, json=dict(self.case, xray="")).json()
        names = [self.attach(b"\x89PNG\r\n\x1a\n" + bytes([n])).json()["id"] for n in range(2)]
        ok = "[Image 1]\nOriginal image: 400x200 px. Sent: 400x200 px."
        def log(*contents):
            return {"session_id": "s", "steps": [{"message": "no tools"}, {
                "tool_calls": [{"tool_call_id": str(i), "function_name": "read",
                                "arguments": {"file_path": "C:\\work\\" + names[i]}} for i in range(len(contents))],
                "observation": {"results": [{"source_call_id": str(i), "content": c} for i, c in enumerate(contents)]}}]}
        body = dict(mode="refine", batch=True, targets={case["id"]: case["revision"]}, expectations="Match", images=names)
        for export, viewed in [(log(ok, ok), 2), (log(ok, "File has an image extension but no valid image data"), 1),
                               (log(), 0), (None, None), ({"session_id": "s"}, None)]:
            def start(args, export=export, **_):
                if export is not None:
                    Path(args[args.index("--export") + 1]).write_text(json.dumps(export), encoding="utf-8")
                return make.return_value
            make.side_effect = start
            make.return_value.returncode = 0
            make.return_value.communicate.return_value = (json.dumps({case["id"]: {"notes": ["New"]}}).encode(), b"")
            result = self.analyze(payload=body).json()
            self.assertEqual(result["images"], {"attached": 2, "viewed": viewed})
            self.assertEqual(app.execution(result["runId"])["preview"]["images"], result["images"])
        self.assertNotIn("images", self.analyze(payload=body | {"images": []}).json())

    @patch("app.ask_devin")
    def test_saved_only_generation_requires_local_snapshot(self, ask):
        opts={"researchMode":"saved"}
        self.assertEqual(self.analyze(payload=opts).status_code,409)
        ask.assert_not_called()
        key=self.case["bug"]
        snap=app.TicketPreview(key=key,issueType="Story",title="Saved title",description="Saved behavior",
                               criteria=self.case["context"]["criteria"],fetchedAt=app.time.time())
        app.atomic_save(app.DATA/".cache"/"tickets"/f"{key}.json",snap)
        ask.return_value=[dict(self.case,xray="")]
        item=self.analyze(payload=opts).json()["items"][0]
        self.assertEqual(item["context"]["title"],snap.title)
        self.assertIn("Saved research only",item["notes"][-1])
        self.assertNotIn("getJiraIssue",ask.call_args.args[0])

    @patch("app.ask_devin")
    def test_direct_generation_without_plan_or_criteria(self, ask):
        context = dict(issueType="Story", title="Settings", description="Display the saved room name.")
        ask.return_value = [dict(self.case, xray="", context=context, mapped=[], stepCriteria={})]
        response = self.analyze()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["items"][0]["context"]["criteria"], [])
        ask.assert_called_once()
        self.assertNotIn("fetch-jira-story", ask.call_args.args[0])
        prompt = ask.call_args.args[0]
        self.assertIn('cloudId "arthrex.atlassian.net"', prompt)
        self.assertIn('fields ["summary","issuetype","status"]', prompt)
        ask.return_value = {"blocked":"context"}
        blocked = self.analyze("ACTMG2-51", {"expectations":"Check the settings page"})
        self.assertEqual(blocked.status_code, 409)
        self.assertIn("expected result", blocked.json()["detail"])
        self.assertFalse((app.INBOX / "ACTMG2-51").exists())

    @patch("app.cli")
    def test_connections(self, cli):
        path="/api/connections"
        headers={"origin":"http://localhost"}
        servers=[{"name":"atlassian","enabled":True,"url":"private"},
                 {"name":"arthrex-dev-bitbucket","enabled":True},
                 {"name":"act-sqa-xray","enabled":True},
                 {"name":"mcp-playwright","enabled":False}]
        def run(*args, **kwargs):
            return subprocess.CompletedProcess([],0,json.dumps(servers).encode() if args[0:2]==("mcp","list") else b"OK",b"")
        cli.side_effect=run
        with patch.dict(app.os.environ,ARTHREX_DEV_BITBUCKET_BASIC_AUTH=""):
            r=self.client.get(path)
            self.assertNotIn("private",r.text)
            self.assertNotIn("act-sqa-xray",r.text)
            self.assertEqual([s["state"] for s in r.json()["servers"]],["Configured","Missing credential","Disabled"])
        data={"name":"mcp-playwright","action":"enable"}
        self.assertEqual(self.client.post(path,json=data).status_code,403)
        self.assertEqual(self.client.post(path,json=data,headers=headers).status_code,200)
        cli.assert_any_call("mcp","enable","mcp-playwright","--scope","local",timeout=12)
        self.assertEqual(self.client.post(path,json=dict(data,name="act-sqa-xray"),headers=headers).status_code,422)
        for name in ["unrelated","arthrex-dev-bitbucket"]:
            self.assertEqual(self.client.post(path,json=dict(name=name,action="login"),headers=headers).status_code,422)
        with patch("app.ask_devin",return_value={"atlassian":"connected","unknown":"private","arthrex-dev-bitbucket":"connected"}):
            result=self.client.post(path+"/check",headers=headers).json()
            self.assertEqual(result["atlassian"],"connected")
            self.assertNotEqual(result.get("arthrex-dev-bitbucket"),"connected")
            self.assertNotIn("unknown",result)
        self.assertEqual(app.connections()["checks"]["atlassian"],"connected")
        with patch("app.time.time",return_value=app.last_check["at"]+601):
            expired=app.connections()
            self.assertFalse(expired["checks"])
            self.assertIn("atlassian",expired["previous"])
        servers[0]["enabled"]=False
        self.assertFalse(app.connections()["checks"])

    @patch("app.cli")
    def test_models_list_and_cache(self, cli):
        app.models_cache.update(at=0.0, items=[])
        cli.return_value = subprocess.CompletedProcess([], 0, json.dumps({
            "families": [
                {"family_label": "SWE-2.1", "variants": [
                    {"model_uid": "swe-2-1-medium", "label": "SWE-2.1 Medium", "cost_tier": "Med cost"},
                    {"model_uid": "swe-2-1-low", "label": "SWE-2.1 Low", "cost_tier": "Med cost"},
                ]},
                {"family_label": "Claude Sonnet 5.6", "variants": [
                    {"model_uid": "claude-sonnet-5-6-medium", "label": "Claude Sonnet 5.6 Medium", "cost_tier": "Med cost"},
                ]},
            ]
        }).encode(), b"")
        res = self.client.get("/api/models")
        self.assertEqual(res.status_code, 200)
        ids = [m["id"] for m in res.json()["items"]]
        self.assertEqual(ids, ["swe-2-1-medium", "swe-2-1-low", "claude-sonnet-5-6-medium"])
        self.assertEqual(cli.call_count, 1)
        # Cached on second call
        self.assertEqual(len(self.client.get("/api/models").json()["items"]), 3)
        self.assertEqual(cli.call_count, 1)

    @patch("app.ask_devin")
    def test_ticket_preview_and_actionable_modes(self, ask):
        # Uncached preview returns cached=False without AI call
        self.assertEqual(self.client.get("/api/ticket/ACTMG2-5442").json(), {"cached": False})
        self.assertEqual(self.client.get("/api/ticket/BAD-1").status_code, 422)
        self.assertEqual(self.client.post("/api/ticket/ACTMG2-5442/preview").status_code, 403)
        ask.assert_not_called()

        # Preview uses FAST_MODEL, deduplicates linkedTestKeys, and caches atomically
        ask.return_value = {
            "key": "ACTMG2-5442",
            "issueType": "Story",
            "title": "New System Info screen",
            "status": "OPEN",
            "priority": "Medium",
            "description": "Pending UDI mockup",
            "criteria": [],
            "plan": "",
            "linkedTests": 0,
            "linkedTestKeys": ["ACTMG2-9010", "ACTMG2-9010"],
        }
        p = self.client.post("/api/ticket/ACTMG2-5442/preview", headers=ORIGIN)
        self.assertEqual(p.status_code, 200)
        body = p.json()
        self.assertTrue(body["cached"])
        self.assertEqual(body["linkedTestKeys"], ["ACTMG2-9010"])
        self.assertEqual(body["linkedTests"], 1)
        self.assertEqual(ask.call_args.kwargs.get("model"), app.FAST_MODEL)
        # Subsequent GET reads from disk with 0 AI calls
        ask.reset_mock()
        cached = self.client.get("/api/ticket/ACTMG2-5442").json()
        self.assertTrue(cached["cached"])
        self.assertEqual(cached["title"], "New System Info screen")
        ask.assert_not_called()

        # Reject invalid model names (flag injection guard)
        self.assertEqual(self.analyze("ACTMG2-5442", payload={"model": "--bad flag"}).status_code, 422)

        # Mode: PO clarification questions
        ask.return_value = {
            "story": {"title": "New System Info screen", "issueType": "Story", "status": "OPEN", "description": "Pending UDI mockup", "criteria": []},
            "questions": ["Which UDI fields must appear on the System Info screen?", "Should fields be read-only?"],
        }
        q = self.analyze("ACTMG2-5442", payload={"mode": "questions", "model": "swe-2-1-low"})
        self.assertEqual(q.status_code, 200)
        self.assertEqual(len(q.json()["questions"]), 2)
        self.assertEqual(ask.call_args.kwargs.get("model"), "swe-2-1-low")

        # Mode: Test plan outline
        ask.return_value = {
            "story": {"title": "Wall routing", "issueType": "Story", "status": "OPEN", "description": "Dynamic routing", "criteria": ["Routes update live"]},
            "outline": [
                {"category": "Positive", "title": "Wall Routing - Live Source Switch", "intent": "Switch active source on wall", "criteria": [0]},
                {"category": "Negative", "title": "Wall Routing - Offline Source Rejected", "intent": "Attempt routing an offline input", "criteria": []},
            ],
            "questions": ["What error banner appears when a source disconnects?"],
        }
        o = self.analyze("ACTMG2-4635", payload={"mode": "outline", "model": "claude-sonnet-5-6-medium"})
        self.assertEqual(o.status_code, 200)
        self.assertEqual(len(o.json()["outline"]), 2)
        self.assertEqual(ask.call_args.kwargs.get("model"), "claude-sonnet-5-6-medium")

        # Mode: Draft Story WITHOUT Jira Test Plan when allowNoPlan=True (including multi-segment ID & wrapped array)
        story_ctx = dict(self.case["context"], issueType="Story", plan="")
        draft_no_plan = dict(self.case, bug="ACTMG2-4635", id="TC-REG-INFO-001", xray="", context=story_ctx)
        ask.return_value = {"drafts": [draft_no_plan]}
        self.assertEqual(self.analyze("ACTMG2-4635", payload={"allowNoPlan": False}).status_code, 502)
        ok_draft = self.analyze("ACTMG2-4635", payload={"allowNoPlan": True, "model": "claude-sonnet-5-6-medium"})
        self.assertEqual(ok_draft.status_code, 200)
        self.assertEqual(ok_draft.json()["items"][0]["id"], "TC-REG-INFO-001")
        self.assertEqual(ok_draft.json()["items"][0]["context"]["plan"], "")
        self.assertEqual(ask.call_args.kwargs.get("model"), "claude-sonnet-5-6-medium")
