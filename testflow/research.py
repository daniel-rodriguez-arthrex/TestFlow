"""Matrix collector. Only explicit research paths and repository test metadata are indexed."""
import hashlib
import json
import re
import subprocess
import time
from functools import lru_cache
from dataclasses import dataclass

from authoring_context import references
from knowledge import Store


@dataclass(frozen=True)
class Product:
    scope: str
    project: str
    folder: str


MATRIX = Product("ACTMG2/Linux/2.x", "ACTMG2", "matrix-2.0")


def decision(mode, instruction, status, *, gaps=False):
    if mode == "refresh":
        return True, "You selected a live check."
    if mode == "saved":
        return False, "You selected saved sources only."
    if re.search(r"\b(latest|current|refresh|jira|implementation|new evidence|updated requirements|pull requests?)\b", instruction, re.I):
        return True, "Your instructions ask for current evidence."
    if (not gaps and re.search(r"\b(wording|grammar|spelling|typos?|bdd|formatting|readability|punctuation)\b", instruction, re.I)
            and not re.search(r"\b(coverage|behavior|requirements|steps|missing|controls|workflow)\b", instruction, re.I)):
        return False, "This looks like a wording or formatting edit."
    return status["refresh"], status["reason"]


def status(engine, ticket, preview, criteria=None):
    with engine.store.transaction() as db:
        rows = engine.eligible(engine.store.graph(db, ticket))
        last = db.execute("""SELECT state,started FROM executions
            WHERE ticket=? AND json_extract(request,'$.research')=1 AND json_extract(request,'$.mode') IN ('draft','refine','gaps')
              AND state IN ('error','cancelled','done','timeout')
            ORDER BY rowid DESC LIMIT 1""", (ticket,)).fetchone()
    receipt = next((r for r in rows if r["kind"] == "receipt"), None)
    implementation = next((r for r in rows if r["kind"] == "implementation"), None)
    checked = receipt and receipt["body"].get("level") in ("implementation", "application")
    captured = receipt["captured"] if receipt else 0
    reason = ""
    if last and last["state"] != "done" and last["started"] >= captured:
        reason = "The last live request timed out." if last["state"] == "timeout" else "The last live request did not finish."
    elif not checked:
        reason = "No saved review confirms both requirements and implementation."
    elif preview.get("fetchedAt", 0) > captured and preview.get("stale") is False and criteria is None:
        reason = "The ticket preview is newer than the saved review."
    elif preview.get("cached") and criteria is not None and preview.get("criteria") != criteria:
        reason = "Cached Jira criteria differ from the saved tests."
    elif implementation and (implementation["captured"] > captured or
                             implementation["body"].get("stamp") != repository_stamp(engine.root)):
        reason = "Local repository references changed since the review."
    elif time.time() - captured > 7*86400:
        reason = "The last recorded review is more than a week old."
    return dict(refresh=bool(reason), reason=reason or "A recent review covers requirements and implementation.",
                captured=captured, implementation=bool(checked),
                sources=sum(r["kind"] != "selectors" for r in rows))


@lru_cache(maxsize=32)
def ranked_lines(text):
    # Keep qualifiers and table headings with their rows. Never deduplicate across releases.
    blocks = []
    heading = []
    table = []
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if line.startswith("#"):
            level = len(line) - len(line.lstrip("#"))
            heading = [(n, title) for n, title in heading if n < level] + [(level, line)]
            table = []
            continue
        if not line.strip():
            table = []
            continue
        if line.startswith("|") and i+1 < len(lines) and re.match(r"^\|\s*:?--", lines[i+1]):
            table = [line, lines[i+1]]
            continue
        if table and line == table[-1]:
            continue
        if not line.startswith("|"):
            table = []
        context = tuple(title for _, title in heading) + tuple(table)
        if blocks and blocks[-1][0] == context and not table and not line.startswith("|"):
            blocks[-1][1].append(line)
        else:
            blocks.append((context, [line]))
    def priority(block):
        line = "\n".join(block[1])
        return 0 if re.search(
        r"(?i)^\| (entry|feedback|state|logs) \||candidate event|host rewritten|control label|"
        r"toast|notification|select a file|navigation path|unresolved|blocked:", line) else 1 if re.search(
        r"(?i)conflict|uncertain|switch|persistence|buffer|threshold|unknown|verification", line) else 2
    result, previous = [], None
    for context, block in sorted(blocks, key=priority):
        if previous != context:
            result.extend(context)
        result.extend(block)
        previous = context
    return "\n".join(result)


def repository_stamp(root):
    digest = hashlib.sha256()
    for marker in sorted([*root.glob("repos/*/.git"), *root.glob("temp/ACTMG2-*/*/.git")]):
        if not marker.is_dir() or not marker.resolve().is_relative_to(root):
            continue
        for path in [marker/"HEAD", marker/"packed-refs", *sorted((marker/"refs").rglob("*"))]:
            if path.is_file():
                stat = path.stat()
                digest.update(f"{path.relative_to(root)}:{stat.st_size}:{stat.st_mtime_ns}".encode())
    return digest.hexdigest()


def git(repo, *args):
    return subprocess.run(["git", "--no-lazy-fetch", "--no-pager", "-C", str(repo), *args],
                          capture_output=True, timeout=5, check=True, encoding="utf-8", errors="replace").stdout


def local_changes(root, ticket):
    repos = sorted((root / "repos").glob("*/.git")) + sorted((root / "temp").glob("ACTMG2-*/*/.git"))
    seen = set()
    failures = []
    changes = []
    for marker in repos:
        repo = marker.parent
        if not marker.is_dir() or not marker.resolve().is_relative_to(root):
            continue
        relative = repo.relative_to(root).as_posix()
        try:
            commits = git(repo, "log", "--all", "--extended-regexp", "--grep=" + ticket + "([^0-9]|$)",
                          "--format=%H", "-4")
            for sha in commits.splitlines():
                if sha in seen or not re.fullmatch("[a-f0-9]{40}", sha):
                    continue
                files = git(repo, "diff", "--no-ext-diff", "--no-textconv", "--name-only", sha+"^1", sha)
                paths = [p for p in files.splitlines() if re.fullmatch(r"[\w./-]+", p)][:25]
                controls = []
                for path in [p for p in paths if p.endswith((".vue", ".html", ".tsx"))][:4]:
                    patch = git(repo, "diff", "--no-ext-diff", "--no-textconv", "-U0", sha+"^1", sha, "--", path)
                    for line in patch.splitlines():
                        if line.startswith("+"):
                            for ref in re.findall(r"""\bdata-test-?id=["'][\w.-]+["']""", line):
                                controls.append(f"{path}: {ref}")
                changes.append({"checkout": relative, "commit": sha, "files": paths, "selectors": controls[:12]})
                seen.add(sha)
        except (OSError, subprocess.SubprocessError):
            failures.append(relative)
    return {"matches": changes, "incomplete": failures}


def clean(text):
    text = re.sub(r"\S+@\S+|\[~accountid:[^\]]+\]", "[redacted]", text, flags=re.I)
    return "\n".join(line for line in text.splitlines() if not re.search(
        r"(?i)(?:bearer\s+|(?:password|secret|token|api[_ -]?key)\s*[:=]|-----BEGIN |https?://\S+\?)", line))


class Collector:
    def __init__(self, root, data, product=MATRIX):
        self.root = root.resolve()
        self.product = product
        self.store = Store(data, product.scope)
        self.folder = self.root / "test-cases" / product.folder
        self.key = re.compile(rf"{re.escape(product.project)}-[1-9]\d{{0,11}}\b")

    def documents(self, ticket):
        if not self.key.fullmatch(ticket):
            raise ValueError("Invalid project ticket")
        base = self.root / "temp" / ticket
        for path in (base / "context-anchor.md", base / "research/index.md",
                     self.folder / f"{ticket}-Context.md"):
            if not path.resolve().is_relative_to(self.root) or not path.is_file():
                continue
            with path.open(encoding="utf-8-sig", errors="replace") as stream:
                text = clean(stream.read(32000))
            if ticket in text[:500]:
                yield path.relative_to(self.root).as_posix(), text

    def ingest(self):
        tickets = set()
        catalog = {}
        for path in sorted(self.folder.rglob("*")):
            if path.suffix.lower() not in (".md", ".csv") or not path.resolve().is_relative_to(self.root):
                continue
            if key := self.key.match(path.name):
                tickets.add(key[0])
            if path.name.endswith("-Context.md") or "bulk-create" in path.name:
                continue
            with path.open(encoding="utf-8-sig", errors="replace") as stream:
                header = stream.read(1500)
            keys = sorted(set(self.key.findall(path.as_posix().split("test-cases/")[-1] + " " + header)))
            catalog[path.relative_to(self.root).as_posix()] = keys
        tickets.update(p.name for p in (self.root / "temp").glob(f"{self.product.project}-*")
                       if self.key.fullmatch(p.name))
        docs = [(ticket, name, text) for ticket in sorted(tickets) for name, text in self.documents(ticket)]
        with self.store.transaction() as db:
            self.store.put(db, "catalog", "", "inventory", catalog)
            for ticket, name, text in docs:
                self.store.put(db, name, ticket, "research", text)
            for name, text in references(self.root, "").items():
                if name != "selectorCandidates":
                    self.store.put(db, "standard:" + name, "", "standard", text)
        return {"files": len(catalog), "documents": len(docs)}

    def collect(self, ticket, title="", preview=None, scan=False):
        docs = dict(self.documents(ticket))
        if scan:
            self.ingest()
        pack = references(self.root, title)
        changes = local_changes(self.root, ticket) if scan else None
        if changes is not None:
            changes = changes | {"stamp": repository_stamp(self.root)}
        with self.store.transaction() as db:
            for old in self.store.rows(db, ticket):
                if old["kind"] == "implementation" and changes is None:
                    changes = old["body"]
                if old["kind"] == "research" and old["source"] not in docs:
                    self.store.put(db, old["source"], ticket, "research", "")
                if old["kind"] == "inventory":
                    matches = [p for p, keys in old["body"].items() if ticket in keys]
                    self.store.put(db, ticket + ":examples", ticket, "examples", matches[:25])
            for name, text in docs.items():
                self.store.put(db, name, ticket, "research", text)
            for change in (changes or {}).get("matches", []):
                pack["selectorCandidates"].extend(f"{change['commit'][:12]} {ref}" for ref in change["selectors"])
            for name, text in pack.items():
                if name == "selectorCandidates":
                    self.store.put(db, ticket + ":controls", ticket, "selectors", text)
                else:
                    self.store.put(db, "standard:" + name, "", "standard", text)
            if preview and preview.get("key") == ticket:
                self.store.put(db, ticket + ":preview", ticket, "preview",
                               {k: preview[k] for k in ("title","criteria","versions","linkedTestKeys","fetchedAt") if k in preview})
            if changes is not None:
                self.store.put(db, ticket + ":git", ticket, "implementation", changes)
            return self.store.graph(db, ticket)

    def package(self, ticket, title, preview, budget=18000):
        with self.store.transaction() as db:
            cached = self.store.rows(db, ticket)
        stamp = repository_stamp(self.root)
        scan = not any(row["kind"] == "implementation" and row["body"].get("stamp") == stamp for row in cached)
        rows = self.collect(ticket, title, preview, scan)
        active = self.eligible(rows)
        pack = self.compile_sources(active, budget)
        with self.store.transaction() as db:
            self.add_related(db, pack, ticket, title, budget)
            self.store.put(db, ticket + ":input", ticket, "input", pack)
        return pack

    @staticmethod
    def eligible(rows):
        active = []
        replaced = set()
        for row in rows:
            if not row["current"] or row["excluded"] or not row["body"]:
                continue
            if row["kind"] == "team":
                original = row["source"].split(":", 2)[2]
                local = next((r for r in rows if r["current"] and r["source"] == original), None)
                if not row["body"]["text"] or (local and (local["excluded"] or local.get("state") == "approved"
                        or local["digest"] != row["body"]["digest"])):
                    continue
                if local:
                    replaced.add(original)
            if row.get("state") == "approved":
                row = row | {"body": row["proposal"], "kind": "correction", "trust": "Locally approved", "links": []}
            active.append(row)
        # Git-derived controls have their own record. Do not reintroduce a superseded parent.
        valid = any(r["kind"] == "implementation" and r["source"] not in replaced for r in active)
        derived = {f"{m['commit'][:12]} {ref}" for r in rows if r["kind"] == "implementation"
                   for m in r["body"].get("matches", []) for ref in m.get("selectors", [])}
        return [row | {"body": [v for v in row["body"] if v not in derived]}
                if row["kind"] == "selectors" and not valid else row
                for row in active if row["source"] not in replaced]

    def compile_sources(self, active, budget):
        pack = {"selectorCandidates": [], "references": [], "priorPRs": sorted({
            link["target"] for r in active for link in r["links"] if link["relation"] == "PR"})[:12]}
        order = ["team", "correction", "selectors", "research", "receipt", "preview", "implementation", "examples", "standard"]
        for kind in order:
            # The prompt already has ticket fields. Preserve implementation evidence before duplicate AC text.
            sources = sorted((r for r in active if r["kind"] == kind),
                             key=lambda r: r["source"].endswith("context-anchor.md"))
            for r in sources:
                body = r["body"]
                if kind == "selectors":
                    pack["selectorCandidates"] = list(dict.fromkeys(body))[:12]
                    continue
                if kind == "implementation":
                    body = {"matches": [{"repo": m["checkout"], "sha": m["commit"][:12], "files": m["files"][:3]}
                                        for m in body["matches"][:5]], "incomplete": body["incomplete"][:5]}
                text = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)
                if kind == "research":
                    text = ranked_lines(text)
                remaining = budget - len(json.dumps(pack)) - 220
                if remaining < 100:
                    break
                limit = min(remaining, 9000 if kind == "research" else 3000 if kind in ("team", "correction") else 1150)
                excerpt = text[:limit]
                if len(text) > limit and "\n" in excerpt:
                    excerpt = excerpt.rsplit("\n", 1)[0]
                shortened = len(text) > len(excerpt)
                if kind == "implementation":
                    original = r["body"]
                    shortened |= (len(original["matches"]) > 5 or len(original["incomplete"]) > 5
                                  or any(len(m["files"]) > 3 or m.get("selectors") for m in original["matches"]))
                pack["references"].append({"source": r["source"], "revision": r["version"], "trust": r["trust"],
                                           "excerpt": excerpt, "partial": shortened})
        included = {r["source"] for r in pack["references"]}
        omitted = [r["source"] for r in active if r["kind"] != "selectors" and r["source"] not in included]
        partial = [r["source"] for r in pack["references"] if r["partial"]]
        selectors = [r for r in active if r["kind"] == "selectors"]
        if selectors and len(set(selectors[0]["body"])) > len(pack["selectorCandidates"]):
            partial.append(selectors[0]["source"])
        pack["manifest"] = dict(scope=self.product.scope, available=len(active),
                                included=len(included) + len(selectors), omitted=omitted, partial=partial)
        return pack

    def add_related(self, db, pack, ticket, title, budget):
        if budget - len(json.dumps(pack)) > 850:
            # Cross-ticket reuse is restricted to explicitly approved local guidance.
            terms = set(re.findall(r"[a-z0-9]{5,}", title.lower())) - {
                "matrix", "linux", "should", "after", "before", "enable", "disable", "settings", "system"}
            if terms:
                candidates = db.execute("""SELECT r.ticket,r.source,r.version,v.proposal FROM k_head h
                    JOIN k_record r USING(scope,source,version) JOIN k_review v USING(scope,source,version)
                    WHERE h.scope=? AND h.excluded=0 AND v.state='approved' AND r.ticket!=?
                    ORDER BY r.captured DESC LIMIT 200""", (self.store.scope, ticket))
                for candidate in candidates:
                    if terms.intersection(re.findall(r"[a-z0-9]+", candidate["proposal"].lower())):
                        pack["relatedGuidance"] = {"ticket": candidate["ticket"], "source": candidate["source"],
                            "revision": candidate["version"], "excerpt": candidate["proposal"][:450],
                            "trust": "Related only; confirm applicability to this release"}
                        break

    def receipt(self, ticket, evidence):
        if evidence:
            with self.store.transaction() as db:
                source = ticket + ":receipt"
                version = self.store.put(db, source, ticket, "receipt", evidence.model_dump())
                # Identical evidence is deduplicated, but the most recent check still matters.
                db.execute("UPDATE k_record SET captured=? WHERE scope=? AND source=? AND version=?",
                           (time.time(),self.store.scope,source,version))
