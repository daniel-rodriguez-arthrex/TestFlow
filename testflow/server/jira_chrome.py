"""Jira and Xray in a visible Chrome window, controlled through the Playwright MCP server.

Jira's REST API is only read (GET, from the signed-in page). Writes use the CSV import pages.
"""
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import quote, urlencode


HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parent
JIRA = "https://arthrex.atlassian.net"
IMPORTER = JIRA + ("/secure/BulkCreateSetupPage!default.jspa"
                   "?externalSystem=com.atlassian.jira.plugins.jim-plugin:bulkCreateCsv&new=true")
MAP_FIELDS = ".devin/skills/sqa-regression/map-fields.js"


class Stop(Exception):
    """An expected reason to stop. The message is shown to the user."""


class SignIn(Stop):
    pass


def stop_process(proc):
    if proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
    else:
        proc.kill()


def profile_dir():
    return Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local/share") / "TestFlow" / "chrome-profile"


def preview_matches(shown, approved):
    """The importer may shorten long sample values with an ellipsis."""
    seen, whole = " ".join(shown.split()), " ".join(approved.split())
    cut = re.sub(r"\s*(\.\.\.|…)$", "", seen)
    return seen == whole or (cut != seen and bool(cut) and whole.startswith(cut))


class Chrome:
    def __init__(self, extra=(), timeout=300):
        self.extra, self.timeout = extra, timeout

    def __enter__(self):
        cli = HERE / "node_modules" / "@playwright" / "mcp" / "cli.js"
        node = shutil.which("node")
        if not node or not cli.exists():
            raise Stop("Playwright MCP is not installed. Run npm ci in testflow.")
        self.output = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        args = [node, str(cli), "--browser", "chrome", "--output-dir", self.output.name, *self.extra]
        if "--isolated" not in self.extra:
            profile_dir().mkdir(parents=True, exist_ok=True)
            args += ["--user-data-dir", str(profile_dir())]
        self.proc = subprocess.Popen(args, cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, text=True, encoding="utf-8")
        self.replies, self.count = queue.Queue(), 0
        threading.Thread(target=self._read, daemon=True).start()
        try:
            self._send("initialize", {"protocolVersion": "2025-06-18", "capabilities": {"roots": {}},
                                      "clientInfo": {"name": "testflow", "version": "1"}})
            self._write({"method": "notifications/initialized"})
        except BaseException:
            self.__exit__()
            raise
        return self

    def __exit__(self, *exc):
        # The step importer uses the same profile, so Chrome must be fully closed here.
        try:
            self._send("tools/call", {"name": "browser_close", "arguments": {}}, timeout=15)
            self.proc.stdin.close()
            self.proc.wait(timeout=15)
        except (Stop, OSError, ValueError, subprocess.TimeoutExpired):
            pass
        finally:
            stop_process(self.proc)
            self.output.cleanup()

    def _read(self):
        for text in self.proc.stdout:
            try:
                self.replies.put(json.loads(text))
            except ValueError:
                continue
        self.replies.put(None)

    def _write(self, message):
        self.proc.stdin.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
        self.proc.stdin.flush()

    def _send(self, method, params, timeout=None):
        self.count += 1
        deadline = time.monotonic() + (timeout or self.timeout)
        try:
            self._write({"id": self.count, "method": method, "params": params})
            while True:
                reply = self.replies.get(timeout=max(0.1, deadline - time.monotonic()))
                if reply is None:
                    raise Stop("Chrome closed unexpectedly.")
                if reply.get("method") == "roots/list":
                    self._write({"id": reply["id"], "result": {
                        "roots": [{"uri": ROOT.as_uri(), "name": "workspace"}]}})
                elif reply.get("id") == self.count:
                    if "error" in reply:
                        raise Stop("Playwright MCP rejected a request.")
                    return reply["result"]
        except queue.Empty:
            raise Stop("Chrome did not respond in time.") from None
        except (OSError, ValueError):
            raise Stop("Chrome closed unexpectedly.") from None

    def _run(self, **arguments):
        result = self._send("tools/call", {"name": "browser_run_code_unsafe", "arguments": arguments})
        text = "\n".join(x.get("text", "") for x in result.get("content", []))
        if result.get("isError"):
            reason = next((x for x in text.splitlines() if x.strip() and not x.startswith("#")), "")
            raise Stop("A Chrome step failed: " + re.sub(r"\x1b\[\d+m", "", reason)[:200])
        try:
            return json.JSONDecoder().raw_decode(text.partition("### Result\n")[2].lstrip())[0]
        except ValueError:
            raise Stop("Chrome returned an unreadable result.") from None

    def js(self, body, arg=None):
        return self._run(code=f"async page => {{ const arg = {json.dumps(arg)}; {body} }}")

    def open(self, url):
        self.js("await page.goto(arg, {waitUntil: 'domcontentloaded'}); return true;", url)

    # Reads

    def get(self, path):
        if not path.startswith("/rest/api/3/"):
            raise ValueError("Read-only Jira paths only")
        for attempt in range(5):
            try:
                reply = self._get(path)
                break
            except Stop as exc:
                # Jira's importer reloads itself while it works. Repeating a read is safe.
                if attempt == 4 or "context was destroyed" not in str(exc):
                    raise
                time.sleep(1)
        if reply["status"] == 401:
            raise SignIn("Sign in to Jira in the Chrome window.")
        if reply["status"] != 200:
            raise Stop(f"Jira could not read this (HTTP {reply['status']}). Check your access.")
        return reply["body"]

    def _get(self, path):
        return self.js("""
            if (new URL(page.url()).origin !== arg.origin) return {status: 401};
            return await page.evaluate(async path => {
              const r = await fetch(path, {method: 'GET', headers: {Accept: 'application/json'}});
              return r.ok ? {status: 200, body: await r.json()} : {status: r.status};
            }, arg.path);""", {"origin": JIRA, "path": path})

    def identity(self):
        me = self.get("/rest/api/3/myself")
        return {"id": me["accountId"], "name": me.get("displayName", "")}

    def sign_in(self, ticket, waiting, cancelled, timeout=300):
        self.open(f"{JIRA}/browse/{ticket}")
        deadline = time.monotonic() + timeout
        while True:
            try:
                return self.identity()
            except SignIn:
                waiting()
            except Stop:
                if self.proc.poll() is not None:
                    raise
                # Otherwise the page is still moving between sign-in screens.
            if cancelled() or time.monotonic() > deadline:
                raise SignIn("Jira sign-in was not completed.")
            time.sleep(2)

    def missing_permissions(self):
        names = ["CREATE_ISSUES", "LINK_ISSUES"]
        found = self.get("/rest/api/3/mypermissions?projectKey=ACTMG2&permissions=" + ",".join(names))
        return [x for x in names if not found["permissions"].get(x, {}).get("havePermission")]

    def project(self):
        return self.get("/rest/api/3/project/ACTMG2")

    def issue(self, key):
        return self.get(f"/rest/api/3/issue/{quote(key)}?expand=names")

    def search(self, jql, pages=3):
        """Return the matches and whether that was all of them."""
        found, token = [], None
        for _ in range(pages):
            query = {"jql": jql, "fields": "summary", "maxResults": 100}
            if token:
                query["nextPageToken"] = token
            data = self.get("/rest/api/3/search/jql?" + urlencode(query))
            found += [{"key": x["key"], "title": x["fields"]["summary"]} for x in data.get("issues", [])]
            token = data.get("nextPageToken")
            if not token:
                return found, True
        return found, False

    def importer_ready(self):
        self.open(IMPORTER)
        return self.js("return await page.locator('#csvFile').count() === 1;")

    def steps(self, key):
        """Read every saved step from the virtualized list. Empty only if Xray says there are none."""
        self.open(f"{JIRA}/browse/{key}")
        rows = self.js("""
            const css = 'iframe[src*="test-issue-panel"]:not([src*="modals"])';
            await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
            const panel = page.frameLocator(css).first();
            const empty = panel.getByText('There are no steps defined', {exact: true}).first();
            await panel.locator('.step-fields').first().or(empty).first().waitFor({timeout: 60000});
            await page.waitForTimeout(1200);
            if (await empty.isVisible()) return [];
            const load = panel.getByText('Load All', {exact: true}).first();
            if (await load.isVisible()) await load.evaluate(e => e.click());
            await page.locator(css).first().evaluate(e => e.scrollIntoView({block: 'center'}));
            await page.waitForTimeout(1500);
            return await panel.locator('body').evaluate(async body => {
              const wait = ms => new Promise(r => setTimeout(r, ms));
              const grid = body.querySelector('.step-index').closest('.ReactVirtualized__List');
              const seen = new Map();
              if (grid) { grid.scrollTop = 0; await wait(600); }
              for (let i = 0; i < 400; i++) {
                for (const el of body.querySelectorAll('.step-fields')) {
                  const n = +el.parentElement.parentElement.querySelector('.step-index').innerText.trim();
                  seen.set(n, [n, ...Array.from(el.children, c => c.innerText.split('\\n').slice(1).join('\\n').trim())]);
                }
                if (!grid || grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 1) break;
                grid.scrollTop += Math.max(60, grid.clientHeight * 0.8);
                await wait(500);
              }
              return [...seen.values()].sort((a, b) => a[0] - b[0]);
            });""")
        if [row[0] for row in rows] != list(range(1, len(rows) + 1)) or any(len(row) != 4 for row in rows):
            raise Stop(f"Could not read every step on {key}.")
        return [[action, "" if data == "None" else data, result] for _, action, data, result in rows]

    # Writes

    def prepare(self, path, row):
        """Fill in the import wizard up to, but not including, Begin Import."""
        self.js("""
            await page.goto(arg.url, {waitUntil: 'domcontentloaded'});
            await page.locator('#csvFile').setInputFiles(arg.path);
            await page.locator('#nextButton').click();
            const field = page.locator('#CSV-select-field');
            await field.waitFor();
            await field.fill('ACTMG2');
            await page.waitForTimeout(600);
            await field.press('Enter');
            const project = await page.locator('#CSV-select').evaluate(e => e.selectedOptions[0]?.text ?? '');
            if (!project.includes('ACT Matrix Gen 2')) throw Error('Wrong import project');
            await page.locator('#nextButton').click();
            await page.waitForURL(/BulkCreateFieldMapping/);
            await page.locator('.column-name').first().waitFor();
            return true;""", {"url": IMPORTER, "path": str(path)})
        # Automation is deliberately unmapped (map-fields.js checks that), so Jira never imports it.
        shown = self._run(filename=MAP_FIELDS)
        wrong = [column for column, value in row.items()
                 if column != "Automation" and not preview_matches(str(shown.get(column, "")), value)]
        if wrong:
            raise Stop(f"Jira's import preview does not match the approved {', '.join(wrong)}.")
        self.js("""
            await page.locator('#nextButton').click();
            const label = e => e.textContent.trim();
            const next = page.locator('#nextButton:visible');
            for (let i = 0; i < 100; i++) {
              if (await next.count() === 1 && await next.evaluate(label).catch(() => '') === 'Begin Import') break;
              await page.waitForTimeout(300);
            }
            if (await page.locator('.aui-message-error:visible, .aui-message.error:visible').count())
              throw Error('Jira reported a validation problem');
            if (await next.count() !== 1 || await next.evaluate(label) !== 'Begin Import')
              throw Error('Begin Import is not available');
            return true;""")

    def submit(self):
        self.js("""
            await page.locator('#nextButton:visible').click({noWaitAfter: true});
            await page.waitForTimeout(3000);
            return true;""")


def import_steps(key):
    """Run the established importer. Its exit code is not proof, so the caller reads the steps back."""
    proc = subprocess.Popen(
        [sys.executable, "xray_csv_batch_import.py", "--keys", key, "--no-clear", "--no-screenshots",
         "--profile-dir", str(profile_dir())],
        cwd=ROOT / "scripts", env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        proc.wait(timeout=600)
    except subprocess.TimeoutExpired:
        stop_process(proc)
