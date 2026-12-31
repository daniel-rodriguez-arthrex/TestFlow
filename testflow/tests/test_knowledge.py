import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import app
import authoring_context
import repositories
from knowledge import Store
from research import Collector, ranked_lines


class KnowledgeTests(unittest.TestCase):
    def test_repeated_values_keep_their_release_and_table_context(self):
        doc = "## A\nEnabled\n\n## B\nDisabled\n## C\nEnabled\n| Setting | Value |\n| --- | --- |\n| Logging | Switch |"
        ranked = ranked_lines(doc)
        for section in ("## A\nEnabled", "## B\nDisabled", "## C\nEnabled",
                        "## C\n| Setting | Value |\n| --- | --- |\n| Logging | Switch |"):
            self.assertIn(section, ranked)

    def test_ref_update_refreshes_git_controls(self):
        marker = self.root / "repos/test/.git/refs/heads"
        marker.mkdir(parents=True)
        c = Collector(self.root, self.root/"db")
        hit = dict(checkout="test", commit="a"*40, files=["Logs.vue"], selectors=["old-switch"])
        with patch("research.local_changes",side_effect=[dict(matches=[hit],incomplete=[]),
                                                        dict(matches=[],incomplete=[])]) as scan:
            self.assertIn("old-switch",str(c.package("ACTMG2-1","",{})))
            c.package("ACTMG2-1","",{})
            (marker/"main").write_text("b"*40)
            self.assertNotIn("old-switch",str(c.package("ACTMG2-1","",{})))
            self.assertEqual(scan.call_count,2)

    def test_configured_clone_supplies_pull_request_diff_as_evidence(self):
        repo = self.root / "outside" / "demo"
        repo.mkdir(parents=True)
        def run(*args):
            subprocess.run(["git", "-C", str(repo), "-c", "user.name=T", "-c", "user.email=t@example.invalid",
                            "-c", "init.defaultBranch=main", *args], check=True, capture_output=True)
        run("init")
        run("remote", "add", "origin", "git@ssh.bitbucket.org:arthrexact/demo.git")
        (repo / "README.md").write_text("start\n")
        run("add", "."); run("commit", "-m", "start")
        run("checkout", "-b", "ACTMG2-7-thumbs")
        (repo / "docs").mkdir(); (repo / "docs/thumbs.md").write_text("Thumbnails refresh every 10 s.\n")
        (repo / "thumbs.ts").write_text("const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024\n"
                                        + "".join(f"const filler{i} = {i}\n" for i in range(40))
                                        + "return failedReply('INVALID_REQUEST', routing)\n")
        (repo / "thumbs.spec.ts").write_text("it('rejects an unknown source and changes nothing', run)\n")
        run("add", "."); run("commit", "-m", "ACTMG2-7: add thumbnails")
        run("checkout", "main")
        (repo / "gpio.ts").write_text("const UNRELATED_GPIO_LIMIT = 4\n")
        run("add", "."); run("commit", "-m", "unrelated")
        run("checkout", "ACTMG2-7-thumbs")
        run("merge", "--no-ff", "main", "-m", "Merge branch 'main' into ACTMG2-7-thumbs")
        run("checkout", "main")
        run("merge", "--no-ff", "ACTMG2-7-thumbs", "-m", "Merged in ACTMG2-7-thumbs (pull request #12)")
        with patch.dict(os.environ, TESTFLOW_REPOS=str(self.root / "outside")):
            pack = Collector(self.root, self.root / "db").package("ACTMG2-7", "", {})
        self.assertIn("Thumbnails refresh every 10 s.", str(pack))
        self.assertIn("MAX_THUMBNAIL_BYTES", str(pack))
        self.assertIn("INVALID_REQUEST", str(pack))
        self.assertIn("rejects an unknown source and changes nothing", str(pack))
        self.assertNotIn("UNRELATED_GPIO_LIMIT", str(pack))
        url = "https://bitbucket.org/arthrexact/demo/pull-requests/12"
        self.assertEqual([m["pr"] for m in pack["localGit"]], [url])
        reported = app.AnalysisEvidence(requirements="reviewed", bitbucket="unavailable")
        evidence = app.with_local_git(reported, pack)
        self.assertEqual((evidence.localGit, evidence.level), ("checked", "implementation"))
        self.assertEqual(evidence.pullRequests[0].review, "diff")
        self.assertEqual(app.with_local_git(reported, {}).level, "requirements")

    def test_managed_mirrors_follow_the_ticket_project_pool(self):
        origin = self.root / "origin"
        def repo(name, message):
            path = origin / name
            path.mkdir(parents=True)
            def run(*args):
                subprocess.run(["git", "-C", str(path), "-c", "user.name=T", "-c", "user.email=t@example.invalid",
                                "-c", "init.defaultBranch=main", *args], check=True, capture_output=True)
            run("init")
            (path / "a.ts").write_text("const START = 1\n")
            run("add", "."); run("commit", "-m", "start")
            (path / "b.ts").write_text(f"const {name.upper().replace('-', '_')} = 2\n")
            run("add", "."); run("commit", "-m", message)
        repo("app", "ACTMG2-7: product change")
        repo("app-tests", "ACTMG2-7: automation change")
        repo("orc", "ACTMG2-7: mentioned in another project")
        pools = self.root / "pools.json"
        pools.write_text(json.dumps({"remote": str(origin / "{name}"), "projects": {
            "ACTMG2": {"repositories": [{"name": "app", "role": "product"},
                                        {"name": "app-tests", "role": "automation"},
                                        {"name": "absent", "role": "legacy"}]},
            "ACTORC": {"repositories": [{"name": "orc", "role": "product"}]}}}))
        with patch.object(repositories, "POOLS", pools), \
                patch.dict(os.environ, TESTFLOW_REPO_CACHE=str(self.root / "cache")):
            for name in ("app", "app-tests", "orc", "absent"):
                repositories.update(name)
            states = {r["name"]: r["state"] for p in repositories.status({"ACTMG2"})["projects"]
                      for r in p["repositories"]}
            self.assertEqual(states, {"app": "ready", "app-tests": "ready", "absent": "failed", "orc": "ready"})
            pack = Collector(self.root, self.root / "db").package("ACTMG2-7", "", {})
        self.assertIn("APP_TESTS", str(pack))
        self.assertNotIn("const ORC", str(pack))
        self.assertEqual([m["repo"] for m in pack["localGit"]], ["app"])

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = Store(self.root, "matrix/linux")

    def test_ingestion(self):
        collector = Collector(self.root, self.root / "db")
        collector.folder.mkdir(parents=True)
        (collector.folder / "ACTMG2-1-Context.md").write_text("ACTMG2-1\nKnown outcome\nname@example.invalid")
        (collector.folder / "TC-TEST-001.md").write_text("Story ACTMG2-1")
        (collector.folder / "ACTMG2-1-jira-bulk-create.csv").write_text("not a reference")
        self.assertEqual(collector.ingest(), {"files": 1, "documents": 1})
        collector.ingest()
        with collector.store.transaction() as db:
            rows = collector.store.rows(db, "ACTMG2-1", True)
            self.assertEqual(len(rows), 2)
            self.assertNotIn("example.invalid", str(rows))
        with self.assertRaises(ValueError):
            list(collector.documents("../other"))

    def test_bundled_standards_supply_all_authoring_sections(self):
        pack = authoring_context.references(Path(__file__).resolve().parents[2], "")
        for section in ("UI Terminology", "Manual tests are UI-first", "Input Field Checklist"):
            with self.subTest(section=section):
                self.assertTrue(pack[section].strip())

    def test_static_candidates_require_matched_attributes(self):
        templates = self.root / "repos/matrix-app-linux/src/app"
        templates.mkdir(parents=True)
        (templates / "logs.component.html").write_text(
            '<div id="unrelated"></div>\n<button data-testid="event-logging"></button>')
        (self.root / "standards").mkdir()
        (self.root / "standards/XRAY_TEST_CASE_GOLD_STANDARD.md").write_text(
            "## Manual tests are UI-first\nOne action\n## Other\nDo not include")
        pack = authoring_context.references(self.root, "Enable logging")
        self.assertEqual(pack["Manual tests are UI-first"], "One action")
        candidate, = pack["selectorCandidates"]
        self.assertIn('data-testid=event-logging', candidate)
        self.assertNotIn('unrelated', candidate)

    def test_migration_history_and_isolation(self):
        with self.store.transaction() as db:
            for text, version in [("first", 1), ("first", 1), ("second", 2)]:
                self.assertEqual(self.store.put(db, "doc", "T-1", "reference", text), version)
        with self.assertRaises(ValueError), self.store.transaction() as db:
            self.store.put(db, "doc", "T-1", "reference", "uncommitted")
            self.store.put(db, "doc", "T-2", "reference", "bad")
        with self.store.transaction() as db:
            self.assertEqual([r["body"] for r in self.store.rows(db, "T-1", True)], ["second", "first"])
            self.assertEqual(Store(self.root, "other").rows(db, "T-1"), [])
            self.assertEqual(self.store.rows(db, "T-2"), [])

    def test_graph_preserves_superseded_links(self):
        with self.store.transaction() as db:
            self.store.put(db, "notes", "T-1", "research", "app PR #71 ACTMG2-2")
            self.store.put(db, "notes", "T-1", "research", 'data-testid="logs-switch"')
            latest, old = self.store.graph(db, "T-1")
            self.assertTrue(latest["current"])
            self.assertFalse(old["current"])
            self.assertEqual(latest["trust"], "Prior research")
            self.assertEqual(latest["links"][0]["relation"], "Static control")
            self.assertIn({"relation": "PR", "target": "app#71"}, old["links"])

    def test_prompt_reuses_current_evidence_only(self):
        collector = Collector(self.root, self.root / "db")
        collector.folder.mkdir(parents=True)
        doc = collector.folder / "ACTMG2-1-Context.md"
        doc.write_text("ACTMG2-1\n- matrix-app PR #10\nUI from PR #10")
        first = collector.package("ACTMG2-1", "", {})
        self.assertEqual(first["priorPRs"], ["matrix-app#10"])
        self.assertEqual(first, collector.package("ACTMG2-1", "", {}))
        doc.write_text("ACTMG2-1\nNew decision")
        revised = collector.package("ACTMG2-1", "", {})
        self.assertEqual(revised["priorPRs"], [])
        self.assertIn("New decision", str(revised))

    def test_prioritize_navigation_and_feedback_over_repeated_story_text(self):
        c = Collector(self.root, self.root / "db")
        base = self.root / "temp/ACTMG2-1"
        (base / "research").mkdir(parents=True)
        (base / "context-anchor.md").write_text("ACTMG2-1\n" + "acceptance " * 300)
        (base / "research/index.md").write_text("ACTMG2-1\n" + "other evidence " * 300 +
            '\n| Entry | Admin > Logs |\n| Feedback | "Logging enabled" |')
        pack = c.package("ACTMG2-1", "", {}, budget=800)
        self.assertIn("Admin > Logs", str(pack))
        self.assertIn("Logging enabled", str(pack))

    def test_approval_is_revision_bound_and_exclusion_survives_refresh(self):
        c = Collector(self.root, self.root / "db")
        c.folder.mkdir(parents=True)
        doc = c.folder / "ACTMG2-1-Context.md"
        doc.write_text("ACTMG2-1 old behavior")
        ticket = "ACTMG2-1"
        name = doc.relative_to(self.root).as_posix()
        def prompt():
            return str(c.package(ticket, "", {}))
        def apply(action, value=""):
            with c.store.transaction() as db:
                c.store.review(db, ticket, name, 1, action, value)
        self.assertIn("old behavior", prompt())
        apply("propose", "replacement")
        self.assertNotIn("replacement", prompt())
        with self.assertRaises(ValueError):
            apply("approve", "wrong")
        apply("approve", "replacement")
        self.assertIn("relatedGuidance", c.package("ACTMG2-2", "Replacement", {}))
        self.assertIn("replacement", prompt())
        self.assertNotIn("old behavior", prompt())
        apply("exclude")
        self.assertNotIn("relatedGuidance", c.package("ACTMG2-2", "Replacement", {}))
        self.assertNotIn("replacement", prompt())
        apply("restore")
        self.assertIn("replacement", prompt())
        apply("exclude")
        doc.write_text("ACTMG2-1 changed behavior")
        self.assertNotIn("changed behavior", prompt())
        with self.assertRaises(ValueError):
            apply("restore")
        with c.store.transaction() as db:
            c.store.review(db, ticket, name, 2, "restore")
        self.assertIn("changed behavior", prompt())
        self.assertNotIn("replacement", prompt())

    def test_git_and_dashboard(self):
        c = Collector(self.root, self.root / "db")
        (self.root / "repos/app/.git").mkdir(parents=True)
        (self.root / "repos/other/.git").mkdir(parents=True)
        (self.root / "repos/app/src").mkdir()
        client = TestClient(app.app, base_url="http://localhost")
        headers = {"origin": "http://localhost"}
        path = "/api/knowledge/ACTMG2-8"
        with patch("app.collector", return_value=c), patch.object(app, "DATA", self.root / "db"), \
                patch("research.fetch_remotes", return_value=[]), \
                patch("research.git", side_effect=["a"*40, "ui/Logs.vue", '+ data-testid="toggle"',
                                                   "1\t0\tui/Logs.vue", '+ data-testid="toggle"', "", OSError()]):
            self.assertEqual(client.post(path+"/collect").status_code, 403)
            result = client.post(path+"/collect", headers=headers).json()
            self.assertEqual(result["records"], client.get(path).json()["records"])
            self.assertIn("toggle", str(result))
            self.assertIn("repos/other", str(result))
            parent = {"source":"ACTMG2-8:git","action":"exclude","version":1}
            self.assertEqual(client.post(path+"/review", headers=headers, json=parent).status_code,200)
            self.assertNotIn("toggle", str(c.package("ACTMG2-8", "", {})))
            self.assertEqual(client.post(path+"/review", headers=headers, json=parent | {"action":"restore"}).status_code,200)
            edit = {"source": "ACTMG2-8:controls", "action": "exclude", "version": 1}
            self.assertEqual(client.post(path+"/review", headers=headers, json=edit).status_code, 200)
            self.assertEqual(client.post(path+"/review", headers=headers, json=edit | {"version": 2}).status_code, 409)
            self.assertNotIn("toggle", str(c.package("ACTMG2-8", "", {})))
