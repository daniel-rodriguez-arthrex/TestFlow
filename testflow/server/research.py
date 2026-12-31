"""Matrix collector. Only explicit research paths and repository test metadata are indexed."""
import hashlib
import json
import os
import re
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from dataclasses import dataclass
from pathlib import Path

from authoring_context import references
from knowledge import Store
import repositories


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


def local_clones(root):
    """Workspace checkouts plus clones listed in TESTFLOW_REPOS (a clone or a folder of clones)."""
    found = [(m.parent, m.parent.relative_to(root).as_posix())
             for m in sorted([*root.glob("repos/*/.git"), *root.glob("temp/ACTMG2-*/*/.git")])
             if m.is_dir() and m.resolve().is_relative_to(root)]
    for entry in filter(None, (e.strip() for e in os.environ.get("TESTFLOW_REPOS", "").split(os.pathsep))):
        base = Path(entry).expanduser()
        if (base / ".git").is_dir():
            found.append((base, base.name))
        elif base.is_dir():
            found.extend((p, p.name) for p in sorted(base.iterdir()) if (p / ".git").is_dir())
    return found


def clones(root, project=None):
    """Managed mirrors for the project's pool first, then local clones not already mirrored.

    Returns (path, name, role) tuples. Without a project, every mirror is included.
    """
    managed = repositories.mirrors(project)
    names = {name for _, name, _ in managed}
    known = repositories.roles()
    unique = {}
    for repo, name, role in managed:
        unique.setdefault(repo.resolve(), (repo, name, role))
    for repo, name in local_clones(root):
        base = Path(name).name
        # A managed mirror of the same repository replaces the user's clone.
        if repo.resolve() != root and base not in names:
            unique.setdefault(repo.resolve(), (repo, name, known.get(base, "product")))
    return list(unique.values())


def git_dir(repo):
    return repo / ".git" if (repo / ".git").is_dir() else repo


def repository_stamp(root):
    # Bump the label when diff extraction changes, so cached evidence is rebuilt.
    digest = hashlib.sha256(b"excerpt-v2")
    for repo, name, _ in clones(root):
        marker = git_dir(repo)
        for path in [marker/"HEAD", marker/"packed-refs", *sorted((marker/"refs").rglob("*"))]:
            if path.is_file():
                stat = path.stat()
                digest.update(f"{name}/{path.relative_to(marker).as_posix()}:{stat.st_size}:{stat.st_mtime_ns}".encode())
    return digest.hexdigest()


_fetched = {}
FETCH_INTERVAL = 600
RULE_LINE = re.compile(r"(?i)invalid|error|fail|reject|throw|unknown|duplicate|unavailable|limit|\bmax|\bmin\b|"
                       r"\blength\b|\brange\b|[<>]=?\s*\d")
TEST_TITLE = re.compile(r"""^(?:it|test)\(\s*(['"`])(.{8,160}?)\1""")
BACK_MERGE = re.compile(r"Merge (?:remote-tracking )?branch '(?:origin/)?(?:dev|develop|main|master|release[\w./-]*)'",
                        re.I)


def fetch_remotes(root, project=None):
    """Update the project's mirrors and local clones so merged pull requests are visible.

    Returns names that could not be updated.
    """
    def fetch(item):
        repo, name, _ = item
        key = str(repo.resolve())
        # Throttle attempts, including failures, so an offline network does not slow every request.
        if time.time() - _fetched.get(key, 0) < FETCH_INTERVAL:
            return None
        _fetched[key] = time.time()
        mirror = git_dir(repo) == repo
        try:
            result = subprocess.run(["git", "--no-pager", *repositories.location(repo), "fetch", "--quiet", "--no-tags",
                                     *(["--prune"] if mirror else []), "origin"],
                                    stdin=subprocess.DEVNULL, capture_output=True, timeout=60,
                                    env=repositories.network_env(), encoding="utf-8", errors="replace")
            issue = repositories.problem(result.stderr) if result.returncode else ""
        except (OSError, subprocess.SubprocessError):
            issue = "network"
        if mirror:
            repositories.record(name, issue)
        return name if issue else None
    with ThreadPoolExecutor(4) as pool:
        return [name for name in pool.map(fetch, clones(root, project)) if name]


def git(repo, *args):
    return subprocess.run(["git", "--no-lazy-fetch", "--no-pager", *repositories.location(repo), *args],
                          capture_output=True, timeout=5, check=True, encoding="utf-8", errors="replace").stdout


def pull_request(remote, subject):
    repo = re.search(r"bitbucket\.org[:/]arthrexact/([A-Za-z0-9][\w.-]*?)(?:\.git)?/?$", remote.strip())
    number = re.search(r"\(pull request #([1-9]\d*)\)", subject)
    return f"https://bitbucket.org/arthrexact/{repo[1]}/pull-requests/{number[1]}" if repo and number else ""


def diff_excerpt(repo, sha, paths, limit=6000):
    """Error and limit rules first, then test titles, changed docs and added source lines.

    Lockfiles and data files are skipped. Rules come first so later trimming cannot drop them.
    """
    test_path = r"(^|/)tests?/|\.(test|spec)\."
    code = [p for p in paths if not re.search(r"\.(md|json|lock|ya?ml|svg|png)$|" + test_path, p.lower())]
    try:
        # Files with the most added lines usually carry the behavior; small edits are mostly wiring.
        added_counts = {}
        for row in git(repo, "diff", "--no-ext-diff", "--no-textconv", "--numstat", sha+"^1", sha).splitlines():
            count, _, path = row.split("\t", 2)
            added_counts[path] = int(count) if count.isdigit() else 0
        code.sort(key=lambda p: -added_counts.get(p, 0))
    except (OSError, subprocess.SubprocessError, ValueError):
        pass

    def added_lines(path):
        try:
            patch = git(repo, "diff", "--no-ext-diff", "--no-textconv", "-U0", sha+"^1", sha, "--", path)
        except (OSError, subprocess.SubprocessError):
            return []
        # Selectors reach the model only through their own reviewable record, never through excerpts.
        return [re.sub(r"""\s*\bdata-test-?id=["'][^"']*["']""", "", line[1:]).strip()
                for line in patch.splitlines() if line.startswith("+") and not line.startswith("+++")]

    rules, files = [], []
    for position, path in enumerate(code[:8]):
        added = [line for line in added_lines(path)
                 if len(line) > 2 and not re.match(r"(import|from|export \{|\}|//\s*$)", line)]
        rules += [line for line in added if RULE_LINE.search(line)][:10]
        if added and position < 4:
            files.append(f"{path} (added lines):\n" + "\n".join(added[:25]))
    titles = [match[2] for path in [p for p in paths if re.search(test_path, p.lower())][:4]
              for match in map(TEST_TITLE.search, added_lines(path)) if match]
    parts = []
    if rules:
        parts.append("Error, limit and validation rules (added lines):\n" + "\n".join(dict.fromkeys(rules))[:2200])
    if titles:
        parts.append("Behaviors covered by developer tests:\n" + "\n".join(dict.fromkeys(titles))[:1800])
    for path in [p for p in paths if p.lower().endswith(".md")][:2]:
        try:
            parts.append(f"{path}:\n{git(repo, 'show', f'{sha}:{path}')[:1400]}")
        except (OSError, subprocess.SubprocessError):
            continue
    return clean("\n\n".join(parts + files))[:limit]


def local_changes(root, ticket):
    seen = set()
    failures = []
    changes = []
    project = ticket.split("-")[0]
    for repo, relative, role in clones(root, project):
        try:
            log = git(repo, "log", "--all", "--extended-regexp", "--grep=" + ticket + "([^0-9]|$)",
                      "--format=%H %P%x09%s", "-20")
            entries = []
            for line in log.splitlines():
                head, _, subject = line.partition("\t")
                sha, *parents = head.split()
                if re.fullmatch("[a-f0-9]{40}", sha) and sha not in seen:
                    entries.append((sha, len(parents) > 1, subject))
            # Merging the main line into a feature branch brings in other tickets' changes.
            entries = [e for e in entries if not (e[1] and BACK_MERGE.match(e[2]))]
            # A merge diff covers the whole pull request, so its individual commits are redundant.
            entries = [e for e in entries if e[1]] or entries
            if not entries:
                continue
            remote = None
            for sha, _, subject in entries[:4]:
                files = git(repo, "diff", "--no-ext-diff", "--no-textconv", "--name-only", sha+"^1", sha)
                paths = [p for p in files.splitlines() if re.fullmatch(r"[\w./-]+", p)][:25]
                controls = []
                for path in [p for p in paths if p.endswith((".vue", ".html", ".tsx"))][:4]:
                    patch = git(repo, "diff", "--no-ext-diff", "--no-textconv", "-U0", sha+"^1", sha, "--", path)
                    for line in patch.splitlines():
                        if line.startswith("+"):
                            for ref in re.findall(r"""\bdata-test-?id=["'][\w.-]+["']""", line):
                                controls.append(f"{path}: {ref}")
                excerpt = diff_excerpt(repo, sha, paths)
                if remote is None:
                    try:
                        remote = git(repo, "remote", "get-url", "origin")
                    except (OSError, subprocess.SubprocessError):
                        remote = ""
                changes.append({"checkout": relative, "role": role, "commit": sha, "subject": clean(subject)[:200],
                                "pr": pull_request(remote, subject), "files": paths, "selectors": controls[:12],
                                "excerpt": excerpt})
                seen.add(sha)
        except (OSError, subprocess.SubprocessError):
            failures.append(relative)
    # Product code describes behavior; automation repositories only show how it is tested.
    changes.sort(key=lambda c: repositories.ROLE_ORDER.get(c["role"], 0))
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

    def collect(self, ticket, title="", preview=None, scan=False, failed=()):
        docs = dict(self.documents(ticket))
        if scan:
            self.ingest()
        pack = references(self.root, title)
        changes = local_changes(self.root, ticket) if scan else None
        if changes is not None:
            changes = changes | {"stamp": repository_stamp(self.root),
                                 "incomplete": changes["incomplete"] + [f"{name} (fetch failed)" for name in failed]}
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

    def package(self, ticket, title, preview, budget=18000, fetch=False):
        failed = fetch_remotes(self.root, ticket.split("-")[0]) if fetch else []
        with self.store.transaction() as db:
            cached = self.store.rows(db, ticket)
        stamp = repository_stamp(self.root)
        scan = bool(failed) or not any(row["kind"] == "implementation" and row["body"].get("stamp") == stamp for row in cached)
        rows = self.collect(ticket, title, preview, scan, failed)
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
                    matches = body["matches"][:4]
                    share = 10000 // max(1, len(matches))
                    body = {"note": "Diffs TestFlow read from local git at these commits. Role automation is test "
                                    "code, not product behavior.",
                            "matches": [{"repo": m["checkout"], "role": m.get("role", "product"), "sha": m["commit"][:12],
                                         "subject": m.get("subject", ""),
                                         "pr": m.get("pr", ""), "files": m["files"][:8],
                                         "excerpt": m.get("excerpt", "")[:share]} for m in matches],
                            "incomplete": body["incomplete"][:5]}
                text = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)
                if kind == "research":
                    text = ranked_lines(text)
                remaining = budget - len(json.dumps(pack)) - 220
                if remaining < 100:
                    break
                limit = min(remaining, 9000 if kind == "research" else 3000 if kind in ("team", "correction")
                            else 12000 if kind == "implementation" else 1150)
                excerpt = text[:limit]
                if len(text) > limit and "\n" in excerpt:
                    excerpt = excerpt.rsplit("\n", 1)[0]
                shortened = len(text) > len(excerpt)
                if kind == "implementation":
                    original = r["body"]
                    shortened |= (len(original["matches"]) > 4 or len(original["incomplete"]) > 5
                                  or any(len(m["files"]) > 8 or m.get("selectors")
                                         or len(m.get("excerpt", "")) > share for m in original["matches"][:4]))
                    # TestFlow read these diffs itself; evidence records them independent of the model's report.
                    pack["localGit"] = [{"repo": m["checkout"], "commit": m["commit"], "pr": m.get("pr", "")}
                                        for m in original["matches"][:4] if m["commit"][:12] in excerpt
                                        and m.get("role", "product") != "automation"]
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
