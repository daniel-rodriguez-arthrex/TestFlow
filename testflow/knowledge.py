"""Local, append-only research records. Draft text is never a product fact."""
import hashlib
import json
import re
import time
from contextlib import contextmanager

import activity


MIGRATIONS = [
    (
        """CREATE TABLE k_record(
        scope TEXT, source TEXT, version INTEGER, ticket TEXT, kind TEXT,
        body TEXT, digest TEXT, captured REAL, PRIMARY KEY(scope,source,version))""",
        "CREATE INDEX k_ticket ON k_record(scope,ticket,kind)",
        """CREATE TABLE k_head(scope TEXT,source TEXT,version INTEGER,excluded INTEGER DEFAULT 0,
        PRIMARY KEY(scope,source), FOREIGN KEY(scope,source,version) REFERENCES k_record(scope,source,version))""",
    ),
    (
        """CREATE TABLE k_edge(scope TEXT,source TEXT,version INTEGER,relation TEXT,target TEXT,
        PRIMARY KEY(scope,source,version,relation,target),
        FOREIGN KEY(scope,source,version) REFERENCES k_record(scope,source,version))""",
        "CREATE INDEX k_reverse ON k_edge(scope,target)",
    ),
    (
        """CREATE TABLE k_review(scope TEXT, source TEXT, version INTEGER, state TEXT, proposal TEXT,
        PRIMARY KEY(scope,source,version), FOREIGN KEY(scope,source,version) REFERENCES k_record(scope,source,version))""",
    ),
]


def links(text):
    for url, name, number in re.findall(r"(?:bitbucket\.org/arthrexact/([\w.-]+)/pull-requests/|(?:^|^- )([\w.-]+) PR #)(\d+)", text, re.M):
        yield "PR", f"{url or name}#{number}"
    for selector in re.findall(r"""\b(?:data-testid|data-test-id|id)=["'][\w.-]+["']""", text):
        yield "Static control", selector
    for key in re.findall(r"\b[A-Z][A-Z0-9]+-\d+\b", text):
        yield "Mentions", key


TRUST = {"research": "Prior research", "standard": "Authoring guidance", "inventory": "File index",
         "implementation": "Local Git", "preview": "Cached Jira", "receipt": "Reported by Devin",
         "selectors": "Static candidates", "team": "Team approved", "examples": "Related file names"}


class Store:
    def __init__(self, data, scope):
        self.data = data
        self.scope = scope

    @contextmanager
    def transaction(self):
        with activity.database(self.data) as db:
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TABLE IF NOT EXISTS k_schema(version INTEGER PRIMARY KEY)")
            version = db.execute("SELECT coalesce(max(version),0) FROM k_schema").fetchone()[0]
            if version > len(MIGRATIONS):
                raise ValueError("Knowledge database requires a newer TestFlow.")
            for number, statements in enumerate(MIGRATIONS[version:], version + 1):
                for statement in statements:
                    db.execute(statement)
                if number == 2:
                    for row in db.execute("SELECT * FROM k_record WHERE kind!='inventory'"):
                        self.index(db, row["scope"], row["source"], row["version"], json.loads(row["body"]))
                db.execute("INSERT INTO k_schema VALUES(?)", (number,))
            yield db

    @staticmethod
    def index(db, scope, source, version, content):
        db.executemany("INSERT OR IGNORE INTO k_edge VALUES(?,?,?,?,?)",
                       [(scope, source, version, rel, target) for rel, target in links(str(content))])

    def put(self, db, source, ticket, kind, content):
        body = json.dumps(content, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        digest = hashlib.sha256(body.encode()).hexdigest()
        old = db.execute("""SELECT version,digest,kind,ticket FROM k_head JOIN k_record
            USING(scope,source,version) WHERE scope=? AND source=?""", (self.scope, source)).fetchone()
        if old and (old["kind"], old["ticket"]) != (kind, ticket):
            raise ValueError("Conflicting knowledge identity")
        if old and old["digest"] == digest:
            return old["version"]
        version = old["version"] + 1 if old else 1
        db.execute("INSERT INTO k_record VALUES(?,?,?,?,?,?,?,?)",
                   (self.scope, source, version, ticket, kind, body, digest, time.time()))
        db.execute("""INSERT INTO k_head(scope,source,version) VALUES(?,?,?)
            ON CONFLICT(scope,source) DO UPDATE SET version=excluded.version""", (self.scope, source, version))
        if kind != "inventory":
            self.index(db, self.scope, source, version, content)
        return version

    def graph(self, db, ticket):
        rows = self.rows(db, ticket, True)
        records = []
        current = set()
        for row in rows:
            if row["kind"] in ("inventory", "input"):
                continue
            source = row["source"]
            row["current"] = source not in current
            current.add(source)
            row["trust"] = TRUST.get(row["kind"], "Unverified")
            review = db.execute("SELECT state,proposal FROM k_review WHERE scope=? AND source=? AND version=?",
                                (self.scope, source, row["version"])).fetchone()
            if review:
                row.update(review)
            row["links"] = [dict(edge) for edge in db.execute(
                "SELECT relation,target FROM k_edge WHERE scope=? AND source=? AND version=? ORDER BY relation,target",
                (self.scope, source, row["version"]))]
            records.append(row)
        return records

    def review(self, db, ticket, source, version, action, proposal=""):
        row = next((r for r in self.graph(db, ticket) if r["source"] == source and r["current"]), None)
        if (not row or row["version"] != version or row["ticket"] != ticket
                or (row["kind"] == "team" and action not in ("exclude", "restore"))):
            raise ValueError("This source changed or is read-only. Reopen the explorer.")
        args = (self.scope, source, version)
        if action in ("exclude", "restore"):
            db.execute("UPDATE k_head SET excluded=? WHERE scope=? AND source=? AND version=?",
                       (int(action == "exclude"), *args))
        elif action == "propose" and proposal.strip() and not row.get("state"):
            db.execute("INSERT INTO k_review VALUES(?,?,?,'pending',?)", (*args, proposal.strip()))
        elif action in ("approve", "reject") and row.get("state") == "pending" and row["proposal"] == proposal:
            db.execute("UPDATE k_review SET state=? WHERE scope=? AND source=? AND version=?",
                       ("approved" if action == "approve" else "rejected", *args))
        elif action == "withdraw" and row.get("state") in ("approved", "rejected"):
            db.execute("DELETE FROM k_review WHERE scope=? AND source=? AND version=?", args)
        else:
            raise ValueError("Proposal changed. Reopen the explorer and review the current text.")

    def rows(self, db, ticket, history=False):
        sql = """SELECT r.*,h.excluded FROM k_record r JOIN k_head h USING(scope,source)
                 WHERE r.scope=? AND r.ticket IN (?, '')"""
        if not history:
            sql += " AND h.version=r.version"
        else:
            sql += " AND (r.kind!='inventory' OR h.version=r.version)"
        return [dict(row) | {"body": json.loads(row["body"])}
                for row in db.execute(sql + " ORDER BY r.source,r.version DESC", (self.scope, ticket))]
