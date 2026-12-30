"""Serve intercepted Playwright API requests over stdin/stdout with throwaway data and fake Jira."""
import json
import sys
import tempfile
import time
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

import app
import publish
from test_publish import PILOT, TICKET, FakeJira


class SlowJira(FakeJira):
    """Slow enough for the UI to show progress. The second test's steps are lost once."""

    def sign_in(self, *args):
        time.sleep(1.2)
        return super().sign_in(*args)

    def submit(self):
        super().submit()
        self.skip_import = len(self.issues) == 3

    def importer(self, root):
        run = super().importer(root)

        def once(key):
            run(key)
            self.skip_import = False
        return once


with tempfile.TemporaryDirectory() as folder:
    root = Path(folder)
    (root / "scripts").mkdir()
    (root / "scripts/xray-manifest.json").write_text("[]")
    app.DATA, app.INBOX = root / "data", root / "inbox"
    (app.DATA / "local").mkdir(parents=True)
    titles = [("Settings - Regulatory Tab Opens", "Reviewed"), ("About - Legacy Text Is Removed", "Reviewed"),
              ("Settings - Regulatory Tab Requires an Administrator", "Draft")]
    for number, (title, review) in enumerate(titles, 1):
        case = {**PILOT, "bug": TICKET, "id": f"TC-REG-00{number}", "summary": title, "review": review, "xray": ""}
        (app.DATA / "local" / f"{TICKET}-{case['id']}.json").write_text(json.dumps(case))
    jira = SlowJira()
    app.publisher = publish.Publisher(lambda: app.DATA, app.ticket_cases, app.link_created, root=root, browser=jira,
                                      importer=jira.importer(root), pause=lambda s: None)
    row = app.publisher.files(app.ticket_cases(TICKET)[0], "x")[1]
    jira.add(row | {"Summary": "Settings - Regulatory Tabs Open"}, "ACTMG2-700")
    with TestClient(app.app, base_url="http://127.0.0.1:8765") as client:
        for line in sys.stdin:
            request = json.loads(line)
            response = client.request(request["method"], request["path"], json=request["body"],
                                      headers={"origin": "http://127.0.0.1:8765"})
            print(json.dumps({"status": response.status_code, "json": response.json()}), flush=True)
