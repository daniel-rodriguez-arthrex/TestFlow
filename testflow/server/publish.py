"""Publish reviewed tests, then prove what Jira and Xray saved.

Every write is journaled before it happens. An uncertain result is never replayed.
"""
import csv
import difflib
import hashlib
import importlib.util
import io
import json
import os
import re
import secrets
import threading
import time

import activity
from jira_chrome import ROOT, Chrome, Stop, import_steps


PRIORITIES = {"Critical", "Major", "Minor", "Idea"}
APPROVAL_SECONDS = 600
RETRYABLE = {"failed", "absent"}
SETTLED = RETRYABLE | {"verified"}
COLUMNS = ("ticket", "case_id", "title", "state", "key", "csv", "sha", "detail", "reasons", "updated",
           "bulk_sha", "revision", "source_hash")
XRAY_TESTS = 'project = ACTMG2 AND issuetype = "Xray Test"'


def renderer():
    spec = importlib.util.spec_from_file_location("sqa_regression", ROOT / "scripts" / "sqa_regression.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.render


def same(a, b):
    """Compare content, not the blank lines and padding Jira adds when it renders text."""
    a, b = ([" ".join(x.split()) for x in str(v or "").replace("\r", "\n").split("\n") if x.strip()] for v in (a, b))
    return a == b


def adf_text(node):
    if not isinstance(node, dict):
        return str(node or "")
    if node.get("type") == "text":
        return node.get("text", "")
    if node.get("type") == "hardBreak":
        return "\n"
    text = "".join(adf_text(x) for x in node.get("content", []))
    return text + "\n" if node.get("type") in ("paragraph", "heading", "listItem") else text


def words(text):
    return " ".join(re.findall(r"\w+", text))


def read_csv(text):
    return list(csv.reader(io.StringIO(text, newline="")))


def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()


def journal(data, ticket):
    with activity.database(data) as db:
        db.execute(f"CREATE TABLE IF NOT EXISTS publishes({', '.join(COLUMNS)}, PRIMARY KEY(ticket, case_id))")
        columns = {row[1] for row in db.execute("PRAGMA table_info(publishes)")}
        for column in COLUMNS:
            if column not in columns:
                db.execute(f"ALTER TABLE publishes ADD COLUMN {column}")
        rows = db.execute("SELECT * FROM publishes WHERE ticket=? ORDER BY case_id", (ticket,))
        return {row["case_id"]: dict(row) for row in rows}


def record(data, ticket, case_id, **values):
    row = {**dict.fromkeys(COLUMNS, ""), **journal(data, ticket).get(case_id, {}), "updated": time.time(),
           "detail": "", **values, "ticket": ticket, "case_id": case_id}
    with activity.database(data) as db:
        db.execute(f"INSERT OR REPLACE INTO publishes({','.join(COLUMNS)}) VALUES({','.join('?' * len(COLUMNS))})",
                   [row[c] for c in COLUMNS])


class Publisher:
    def __init__(self, data, load, link, *, root=ROOT, browser=Chrome, importer=import_steps, pause=time.sleep,
                 on_verified=None):
        self.data, self.load, self.link = data, load, link
        self.on_verified = on_verified
        self.root, self.browser, self.importer, self.pause = root, browser, importer, pause
        self.render = renderer()
        self.lock, self.state_lock = threading.Lock(), threading.Lock()
        self.job, self.approval, self.cancelled = {"state": "idle"}, None, False

    # Shown in the UI

    def view(self, ticket):
        with self.state_lock:
            job = json.loads(json.dumps(self.job))
        running = job["state"] == "running"
        history = journal(self.data(), ticket)
        for row in history.values():
            if not running and row["state"] in ("submitting", "created", "importing"):
                row.update(state="unknown", detail="This was interrupted. Check Jira before doing anything else.")
        cases = [self.preview(x, history.get(x["id"])) for x in self.load(ticket)]
        if job.get("ticket") != ticket:
            job = {"state": "busy" if running else "idle", "ticket": job.get("ticket")}
        shown = ("case_id", "title", "state", "key", "detail", "updated")
        return {"ticket": ticket, "cases": cases, "job": job,
                "history": [{k: row[k] for k in shown} for row in history.values()]}

    def preview(self, case, row=None):
        problem = ""
        if row and row["state"] not in RETRYABLE:
            problem = f"Published as {row['key']}" if row["state"] == "verified" else "Check its status in Jira first"
        elif case["xray"]:
            problem = f"Already linked to {case['xray']}"
        elif any(data == "None" or data.strip() != data for _, data, _ in case["steps"]):
            problem = "Xray readback cannot distinguish literal None or outer whitespace. Describe the exact input explicitly."
        elif case["priority"] not in PRIORITIES:
            problem = "Priority must be Critical, Major, Minor or Idea"
        else:
            try:
                self.files(case, "owner")
            except (KeyError, TypeError, ValueError) as exc:
                problem = str(exc) or "Some fields are not valid"
        if not problem and case["review"] != "Reviewed":
            problem = "Review this test first"
        fields = ("id", "revision", "summary", "priority", "type", "version", "component", "label", "preconditions", "steps")
        return {**{k: case[k] for k in fields}, "problem": problem,
                "description": f"Scenario: {case['scenario']}\n\n" + "\n".join(case["bdd"])}

    def unchanged(self, case):
        """True when the local copy still says exactly what was published and verified."""
        row = journal(self.data(), case["bug"]).get(case["id"])
        if not row or row["state"] != "verified" or row["key"] != case["xray"]:
            return False
        try:
            fields, steps = self.approved_files(case["bug"], row)
            return self.files(case, fields["Reporter"])[1:] == (fields, steps)
        except (Stop, KeyError, TypeError, ValueError):
            return False

    def files(self, case, owner):
        rendered = self.render({**case, "steps": [list(x) for x in case["steps"]], "owner": owner})
        header, row = read_csv(rendered[f"{case['bug']}-jira-bulk-create.csv"])
        return rendered, dict(zip(header, row)), rendered[f"{case['id']}.csv"]

    # One background job at a time, because Chrome's profile cannot be shared

    def update(self, **values):
        with self.state_lock:
            self.job.update(values)

    def start(self, kind, ticket, work):
        if not self.lock.acquire(blocking=False):
            raise Stop("Another Jira check or publish is already running.")
        self.cancelled = False
        self.verified_keys = set()
        with self.state_lock:
            self.job = {"state": "running", "kind": kind, "ticket": ticket, "stage": "Opening Chrome", "startedAt": time.time()}

        def run():
            try:
                # Drafting may be reading Jira with the same Chrome profile. It finishes quickly.
                with activity.writer(self.data(), "publish"), activity.writer(self.data(), "chrome", wait=90):
                    end = {**(work() or {}), "state": "done"}
            except (Stop, activity.Busy) as exc:
                end = {"state": "error", "error": str(exc)}
            except Exception:
                end = {"state": "error", "error": "Something unexpected stopped this. Check Jira before trying again."}
            # Even a stopped batch may have verified earlier tests. Never retry a write for a cache failure.
            if self.verified_keys and self.on_verified:
                try:
                    self.on_verified(ticket, self.verified_keys)
                except Exception:
                    end["sprintWarning"] = "Sprint refresh could not start. Refresh manually."
            self.update(**end, stage="", finishedAt=time.time())
            self.lock.release()
        thread = threading.Thread(target=run, daemon=True)
        thread.start()
        return thread

    def cancel(self):
        self.cancelled = True
        self.update(stopping=True)

    def sign_in(self, jira, ticket, owner=None):
        me = jira.sign_in(ticket, lambda: self.update(stage="Waiting for you to sign in to Jira in Chrome"), lambda: self.cancelled)
        if owner and me["id"] != owner:
            raise Stop("A different Jira account is signed in.")
        return me

    # Read-only checks that can end in a one-use approval

    def check(self, ticket, picks):
        self.approval = None
        chosen = self.selected(ticket, picks)
        reasons = {p["id"]: {k: v.strip() for k, v in p["distinct"].items() if v.strip()} for p in picks}
        return self.start("check", ticket, lambda: self._check(ticket, chosen, reasons))

    def selected(self, ticket, picks):
        current, history = {x["id"]: x for x in self.load(ticket)}, journal(self.data(), ticket)
        chosen = []
        for pick in picks:
            case = current.get(pick["id"])
            if not case or case["revision"] != pick["revision"]:
                raise Stop(f"{pick['id']} changed. Reload and review it again.")
            if problem := self.preview(case, history.get(case["id"]))["problem"]:
                raise Stop(f"{case['id']}: {problem}.")
            chosen.append(case)
        if not chosen or len({words(x["summary"]).lower() for x in chosen}) != len(chosen):
            raise Stop("Select tests with different titles." if chosen else "Select at least one test.")
        return chosen

    def source(self, jira, ticket):
        fields = jira.issue(ticket)["fields"]
        linked = {x["inwardIssue"]["key"]: x["inwardIssue"].get("fields", {}).get("summary", "")
                  for x in fields.get("issuelinks") or [] if x["type"]["name"] == "Test" and x.get("inwardIssue")}
        versions = sorted(x["name"] for x in fields.get("fixVersions") or [])
        content = [fields.get(k) for k in ("summary", "description", "customfield_10200")]
        return {"linked": linked, "versions": versions, "criteria": adf_text(fields.get("customfield_10200")),
                "print": sha(json.dumps([content, versions], sort_keys=True))}

    def matches(self, jira, case, linked):
        title = case["summary"]
        siblings = {x["xray"] for x in self.load(case["bug"]) if x["xray"] and x["id"] != case["id"]}
        exact, exhaustive = jira.search(f"{XRAY_TESTS} AND summary ~ " + json.dumps(f'"{words(title)}"'))
        if not exhaustive:
            raise Stop("Exact-title search incomplete. Check Jira again before publishing.")
        nearby, complete = jira.search(f"{XRAY_TESTS} AND summary ~ " + json.dumps(words(title.split(" - ")[0])) + " ORDER BY created DESC")
        found = []
        for key, other in ({x["key"]: x["title"] for x in exact + nearby} | linked).items():
            score = difflib.SequenceMatcher(None, title.lower(), other.lower()).ratio()
            same_title = words(title).lower() == words(other).lower()
            if same_title or (key not in siblings and score >= (0.6 if key in linked else 0.75)):
                found.append({"key": key, "title": other, "linked": key in linked, "exact": same_title})
        return sorted(found, key=lambda x: (not x["exact"], x["key"])), complete

    def _check(self, ticket, chosen, reasons):
        checks, warnings, found = [], [], {}

        def add(name, problem=""):
            checks.append({"name": name, "ok": not problem, "detail": problem or ""})
            self.update(checks=checks)
        add("Test content and step files are valid")
        with self.browser() as jira:
            me = self.sign_in(jira, ticket)
            add(f"Signed in as {me['name']}, who will be reporter and assignee")
            self.update(stage="Checking permissions and release")
            missing = jira.missing_permissions()
            add("You can create and link tests in ACTMG2", missing and f"Missing: {', '.join(missing)}")
            source, project = self.source(jira, ticket), jira.project()
            changed = [case["id"] for case in chosen if
                       " ".join(source["criteria"].split()) != " ".join(" ".join(case["context"]["criteria"]).split())]
            add("Acceptance criteria match the reviewed snapshot",
                "Refresh and review changed criteria for " + ", ".join(changed) if changed else "")
            active = {x["name"] for x in project["versions"] if not x.get("released") and not x.get("archived")}
            bad = sorted({x["version"] for x in chosen} - active)
            add("Fix version is an active release", bad and f"{', '.join(bad)} is released, archived or missing in Jira.")
            bad = sorted({x["component"] for x in chosen} - {x["name"] for x in project["components"]})
            add("Component exists", bad and f"{', '.join(bad)} was not found in ACTMG2.")
            if other := sorted({x["version"] for x in chosen} - set(source["versions"])):
                warnings.append(f"{ticket} has fix version {', '.join(source['versions']) or 'none'}, but you are publishing to {', '.join(other)}.")
            self.update(stage="Looking for duplicates")
            unresolved = 0
            for case in chosen:
                found[case["id"]], complete = self.matches(jira, case, source["linked"])
                unresolved += sum(m["exact"] or m["key"] not in reasons[case["id"]] for m in found[case["id"]])
                if not complete:
                    warnings.append(f"{case['id']}: only the newest 300 tests for this feature were compared for similar titles. Its exact title was searched in full.")
            add("No unresolved duplicates", unresolved and f"{unresolved} possible {'match' if unresolved == 1 else 'matches'} to resolve.")
            self.update(stage="Checking the importers")
            ready = jira.importer_ready() is True and importlib.util.find_spec("playwright")
            add("CSV and step importers are available", "" if ready else "Jira's CSV importer did not open, or Python Playwright is not installed.")
        result = {"checks": checks, "matches": found, "warnings": warnings}
        if all(x["ok"] for x in checks):
            result |= self.approve("create", ticket, me, chosen, source=source["print"], reasons=reasons)
        return result

    def approve(self, mode, ticket, me, cases, **extra):
        self.approval = {"token": secrets.token_urlsafe(24), "mode": mode, "ticket": ticket, "owner": me["id"],
                         "expires": time.time() + APPROVAL_SECONDS, "cases": cases, **extra}
        return {"approval": self.approval["token"], "expiresAt": self.approval["expires"], "approves": mode,
                "approvedIds": [x["id"] for x in cases]}

    # Approved writes, one test at a time. Any surprise stops the whole batch.

    def publish(self, ticket, token):
        with self.state_lock:
            approval = self.approval
            if (not approval or approval["ticket"] != ticket or approval["expires"] < time.time()
                    or not secrets.compare_digest(approval["token"].encode(), token.encode())):
                raise Stop("This approval has expired or was already used. Check Jira again.")
            self.approval = None
        work = self._create if approval["mode"] == "create" else self._retry_steps
        return self.start("publish", ticket, lambda: work(approval))

    def _create(self, approval):
        ticket, data = approval["ticket"], self.data()
        for index, case in enumerate(approval["cases"]):
            if self.cancelled:
                raise Stop("Stopped. No further tests were submitted.")
            name, title = case["id"], case["summary"]
            if journal(data, ticket).get(name, {}).get("state", "absent") not in RETRYABLE:
                raise Stop("Another instance already submitted this test. Check Jira first.")
            rendered, row, steps = self.files(case, approval["owner"])
            earlier = {x["summary"] for x in approval["cases"][:index]}
            with self.browser() as jira:
                try:
                    before, path = self.ready_to_submit(jira, approval, case, rendered, row, earlier)
                except Stop as exc:
                    record(data, ticket, name, title=title, state="failed", key="", detail=f"Not submitted. {exc}")
                    raise
                record(data, ticket, name, title=title, state="submitting", key="", csv=path, sha=sha(steps),
                       revision=case["revision"], source_hash=approval["source"],
                       bulk_sha=sha(rendered[f"{ticket}-jira-bulk-create.csv"]),
                       reasons=json.dumps(approval["reasons"][name]))
                self.update(stage=f"Creating {name}")
                try:
                    with activity.writer(data, "cases"):
                        if not any(c["id"] == name and c["revision"] == case["revision"] for c in self.load(ticket)):
                            self.fail(ticket, name, "failed", "Not submitted: local revision changed.", "Changed after approval.")
                        jira.submit()
                except Stop:
                    if journal(data, ticket)[name]["state"] == "failed":
                        raise
                    pass  # The click may still have reached Jira. Only reading it back can tell.
                key = self.find_created(jira, ticket, title, before)
                if not key:
                    record(data, ticket, name, state="unknown", detail="Jira has not confirmed this test yet. It will not be resubmitted.")
                    raise Stop(f"Could not confirm {name} in Jira.")
                record(data, ticket, name, state="created", key=key)
                self.confirm(jira, ticket, name, key, row)
                self.link(ticket, name, key)
                self.expect_empty(jira, ticket, name, key)
            self.add_steps(ticket, name, key, path, steps, approval["owner"])

    def ready_to_submit(self, jira, approval, case, rendered, row, earlier):
        ticket, name = approval["ticket"], case["id"]
        self.update(stage=f"Checking {name} again")
        self.sign_in(jira, ticket, approval["owner"])
        if not any(x["id"] == name and x["revision"] == case["revision"] for x in self.load(ticket)):
            raise Stop(f"{name} changed after approval.")
        source = self.source(jira, ticket)
        if source["print"] != approval["source"]:
            raise Stop(f"{ticket} changed after approval.")
        found, _ = self.matches(jira, case, source["linked"])
        if any(m["exact"] or (m["key"] not in approval["reasons"][name] and m["title"] not in earlier) for m in found):
            raise Stop(f"A possible duplicate of {name} appeared after approval.")
        root = self.root / "test-cases"
        folder = root / "matrix-2.0" / ticket / f"testflow-{name}-{case['revision'][:8]}"
        folder.mkdir(parents=True, exist_ok=True)
        for filename, text in rendered.items():
            target = folder / filename
            if target.exists() and target.read_bytes() != text.encode():
                raise Stop(f"{filename} already exists with different content.")
            target.write_bytes(text.encode())
        self.update(stage=f"Preparing {name} in Jira")
        jira.prepare(folder / f"{ticket}-jira-bulk-create.csv", row)
        if self.cancelled:
            raise Stop("You stopped it.")
        latest = self.source(jira, ticket)
        if time.time() >= approval["expires"] or latest["print"] != approval["source"]:
            raise Stop(f"{ticket} changed after approval or approval expired.")
        if latest["linked"] != source["linked"]:
            raise Stop("Linked tests changed during preparation. Check Jira again.")
        if self.cancelled:
            raise Stop("You stopped it.")
        if any((folder / filename).read_bytes() != text.encode() for filename, text in rendered.items()):
            raise Stop("Prepared files changed after approval.")
        return set(source["linked"]), (folder / f"{name}.csv").relative_to(root).as_posix()

    def find_created(self, jira, ticket, title, before=frozenset(), tries=18):
        """Match on exact title, never on creation order. More than one match is not an answer."""
        for attempt in range(tries):
            if attempt:
                self.pause(5)
            try:
                found = [k for k, v in self.source(jira, ticket)["linked"].items() if v == title and k not in before]
                if not found:
                    recent, complete = jira.search(f"{XRAY_TESTS} AND creator = currentUser() AND created >= -7d AND summary ~ " + json.dumps(f'"{words(title)}"'))
                    if not complete:
                        return ""
                    found = [x["key"] for x in recent if x["title"] == title and x["key"] not in before]
            except Stop:
                continue
            if found:
                return found[0] if len(found) == 1 else ""
        return ""

    def fail(self, ticket, name, state, detail, message):
        record(self.data(), ticket, name, state=state, detail=detail)
        raise Stop(message)

    def confirm(self, jira, ticket, name, key, row):
        """Compare every published field, and the link from both sides."""
        issue = jira.issue(key)
        f, ids = issue["fields"], {v: k for k, v in issue.get("names", {}).items()}

        def named(value, attribute="name"):
            if isinstance(value, list):
                return ", ".join(x["name"] for x in value)
            return value.get(attribute) or value.get("value") if isinstance(value, dict) else value
        actual = {
            "Summary": f.get("summary"), "Issue Type": named(f.get("issuetype")), "Priority": named(f.get("priority")),
            "Labels": " ".join(f.get("labels") or []), "Test Type": named(f.get(ids.get("Test Type", ""))),
            "Fix Version": named(f.get("fixVersions")), "Component/s": named(f.get("components")),
            "Description": adf_text(f.get("description")), "Reporter": named(f.get("reporter"), "accountId"),
            "Assignee": named(f.get("assignee"), "accountId"),
        }
        wrong = [column for column, value in actual.items() if not same(value, row[column])]
        outward = any(x["type"]["name"] == "Test" and (x.get("outwardIssue") or {}).get("key") == ticket for x in f.get("issuelinks") or [])
        source = self.source(jira, ticket)
        expected = journal(self.data(), ticket)[name].get("source_hash")
        if not expected or source["print"] != expected:
            wrong.append("source story")
        if not outward or key not in source["linked"]:
            wrong.append(f"link to {ticket}")
        if wrong:
            self.fail(ticket, name, "mismatch", f"Created, but these differ from the preview: {', '.join(wrong)}. Fix them in Jira, then check again.",
                      f"{key} does not match what you approved, so its steps were not checked or imported.")

    def expect_empty(self, jira, ticket, name, key):
        if jira.steps(key):
            self.fail(ticket, name, "mismatch", "It already has steps, so they were left alone.", f"{key} already has steps, so none were imported.")

    def add_steps(self, ticket, name, key, path, text, owner):
        self.approved_files(ticket, journal(self.data(),ticket)[name])
        self.add_to_manifest(ticket, name, key, path)
        record(self.data(), ticket, name, state="importing")
        self.update(stage=f"Importing steps into {key}")
        self.importer(key)
        self.update(stage=f"Reading {key} back")
        with self.browser() as jira:
            self.sign_in(jira, ticket, owner)
            fields, _ = self.approved_files(ticket, journal(self.data(),ticket)[name])
            self.confirm(jira, ticket, name, key, fields)
            self.compare(jira, ticket, name, key, text)

    def compare(self, jira, ticket, name, key, text):
        expected, saved = [x[1:] for x in read_csv(text)[1:]], jira.steps(key)
        if not saved:
            self.fail(ticket, name, "steps_missing", "Created, but it has no steps yet.", f"{key} has no steps yet.")
        bad = [i for i, (x, y) in enumerate(zip(expected, saved), 1)
               if len(y) != 3 or x[1] != y[1] or not same(x[0], y[0]) or not same(x[2], y[2])]
        if bad or len(saved) != len(expected):
            first = bad[0] if bad else min(len(saved), len(expected)) + 1
            self.fail(ticket, name, "mismatch", f"Xray has {len(saved)} steps and you approved {len(expected)}. The first difference is step {first}. Fix it in Xray, then check again.",
                      f"The steps on {key} do not match what you approved.")
        record(self.data(), ticket, name, state="verified", detail=f"All {len(expected)} steps match")
        self.verified_keys.add(key)

    def add_to_manifest(self, ticket, name, key, path):
        manifest = self.root / "scripts" / "xray-manifest.json"
        try:
            text = manifest.read_bytes().decode("utf-8-sig").replace("\r\n", "\n")
        except FileNotFoundError:
            text = "[]"
        entries, entry = json.loads(text), {"testCaseId": name, "xrayKey": key, "csvFile": path}
        if entry in entries:
            return
        if any(x["xrayKey"] == key or x["testCaseId"] == name for x in entries):
            self.fail(ticket, name, "steps_missing", f"{name} or {key} is already in scripts/xray-manifest.json with a different file. Fix that entry, then check again.",
                      "The shared import list has a conflicting entry, so no steps were imported.")
        # Append only, so the rest of the shared file keeps its formatting.
        block = "\n".join("    " + x for x in json.dumps(entry, indent=4, ensure_ascii=False).splitlines())
        updated = text.rstrip()[:-1].rstrip() + ("," if entries else "") + "\n" + block + "\n]\n"
        if json.loads(updated) != [*entries, entry]:
            self.fail(ticket, name, "steps_missing", "Created, but it has no steps yet.", "Could not update scripts/xray-manifest.json safely.")
        temporary = manifest.with_suffix(".testflow.tmp")
        temporary.write_bytes(updated.encode())
        os.replace(temporary, manifest)

    # Recovery is read-only, except for a separately approved steps-only import

    def reconcile(self, ticket):
        self.approval = None
        return self.start("reconcile", ticket, lambda: self._reconcile(ticket))

    def approved_files(self, ticket, row):
        path = self.root / "test-cases" / row["csv"]
        bulk = path.with_name(f"{ticket}-jira-bulk-create.csv")
        if not row["csv"] or not path.is_file() or not bulk.is_file():
            raise Stop("The approved files for this test are missing or changed.")
        fields, steps = bulk.read_bytes().decode(), path.read_bytes().decode()
        if sha(steps) != row["sha"] or sha(fields) != row.get("bulk_sha"):
            raise Stop("The approved files for this test are missing or changed. Recheck legacy approvals manually.")
        return dict(zip(*read_csv(fields))), steps

    def _reconcile(self, ticket):
        data, waiting = self.data(), []
        with self.browser() as jira:
            me = self.sign_in(jira, ticket)
            for name, row in journal(data, ticket).items():
                if row["state"] in SETTLED:
                    continue
                self.update(stage=f"Checking {name} in Jira")
                key = row["key"] or self.find_created(jira, ticket, row["title"], tries=2)
                if not key:
                    self.not_found(ticket, name, row, jira)
                    continue
                record(data, ticket, name, state="created", key=key)
                try:
                    fields, steps = self.approved_files(ticket, row)
                    self.confirm(jira, ticket, name, key, fields)
                    self.link(ticket, name, key)
                    self.compare(jira, ticket, name, key, steps)
                except Stop as exc:
                    state = journal(data, ticket)[name]["state"]
                    if state == "steps_missing":
                        waiting.append({"id": name, "key": key, "sha": row["sha"]})
                    elif state == "created":
                        record(data, ticket, name, state="unknown", detail=str(exc))
        return self.approve("steps", ticket, me, waiting) if waiting else {}

    def not_found(self, ticket, name, row, jira):
        """Only call a test absent after successful searches, once Jira's index has had time to catch up."""
        found, complete = jira.search(f"{XRAY_TESTS} AND summary ~ " + json.dumps(f'"{words(row["title"])}"'))
        linked = self.source(jira, ticket)["linked"]
        if not complete:
            record(self.data(), ticket, name, state="unknown", updated=row["updated"], detail="Incomplete search. Check again.")
        elif row["title"] in linked.values() or any(x["title"] == row["title"] for x in found):
            record(self.data(), ticket, name, state="unknown", updated=row["updated"], detail="Jira has more than one possible match. Compare them in Jira.")
        elif time.time() - row["updated"] > 120:
            record(self.data(), ticket, name, state="absent", detail="Jira has no such test, so you can check and publish it again.")
        else:
            record(self.data(), ticket, name, state="unknown", updated=row["updated"], detail="Not found yet. Jira can take a couple of minutes, so check again shortly.")

    def _retry_steps(self, approval):
        ticket = approval["ticket"]
        for item in approval["cases"]:
            if self.cancelled:
                raise Stop("Stopped. No further steps were imported.")
            row = journal(self.data(), ticket)[item["id"]]
            if (row["state"], row["key"], row["sha"]) != ("steps_missing", item["key"], item["sha"]):
                raise Stop("This changed after approval. Check Jira again.")
            fields, steps = self.approved_files(ticket, row)
            self.update(stage=f"Checking {item['key']} again")
            with self.browser() as jira:
                self.sign_in(jira, ticket, approval["owner"])
                self.confirm(jira, ticket, item["id"], item["key"], fields)
                self.expect_empty(jira, ticket, item["id"], item["key"])
            self.add_steps(ticket, item["id"], item["key"], row["csv"], steps, approval["owner"])
