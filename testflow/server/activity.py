"""Local history and aggregate usage. Never persist CLI transcripts."""
import json
import os
import sqlite3
import time
from contextlib import closing, contextmanager
from pathlib import Path
from uuid import uuid4


SESSION = uuid4().hex


class Busy(Exception):
    pass


@contextmanager
def writer(data, purpose, wait=0):
    # Separate lock databases avoid holding the history/usage database open for a browser job.
    path = database_path(data).with_name(purpose + ".lock.db")
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, timeout=wait)) as db:
        try:
            db.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError as exc:
            raise Busy("Another TestFlow instance is writing. Reload and check status.") from exc
        yield


def database_path(data):
    if data == Path(__file__).resolve().parents[1] / "data":
        folder = Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local/share") / "TestFlow"
    else:
        folder = data / ".cache"
    return folder / "authoring.db"


@contextmanager
def database(data):
    path = database_path(data)
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("CREATE TABLE IF NOT EXISTS revisions(ticket, case_id, saved, snapshot)")
        db.execute("CREATE TABLE IF NOT EXISTS runs(session, started, ticket, purpose, model, tokens, duration)")
        db.execute("CREATE TABLE IF NOT EXISTS repairs(ticket, case_id, payload, PRIMARY KEY(ticket,case_id))")
        db.execute("CREATE TABLE IF NOT EXISTS batch_preview(slot INTEGER PRIMARY KEY, payload TEXT)")
        db.execute("""CREATE TABLE IF NOT EXISTS executions(
            id TEXT PRIMARY KEY, ticket TEXT, started REAL, request TEXT, state TEXT,
            preview TEXT, checkpoint TEXT, receipt TEXT, dismissed INTEGER DEFAULT 0)""")
        yield db


def begin(data, ticket, request):
    run = uuid4().hex
    with database(data) as db:
        db.execute("INSERT INTO executions(id,ticket,started,request,state) VALUES(?,?,?,?,?)",
                   (run, ticket, time.time(), json.dumps(request), "running"))
    return run


def update_run(data, run, state, *, checkpoint=None, receipt=None):
    if run:
        with database(data) as db:
            db.execute("""UPDATE executions SET state=?,checkpoint=coalesce(?,checkpoint),
                       receipt=coalesce(?,receipt) WHERE id=?""",
                       (state, json.dumps(checkpoint) if checkpoint is not None else None,
                        json.dumps(receipt) if receipt else None, run))


def executions(data, run=None):
    with database(data) as db:
        if run:
            row = db.execute("SELECT * FROM executions WHERE id=? AND dismissed=0", (run,)).fetchone()
            if row:
                return dict(row) | {k: json.loads(row[k]) if row[k] else None
                                    for k in ("request", "preview", "checkpoint", "receipt")}
            return None
        return [dict(row) for row in db.execute("""SELECT id,ticket,started,state,
            preview IS NOT NULL AS recoverable, json_type(checkpoint,'$.drafts') IS NOT NULL AS staged,
            json_extract(request,'$.mode') AS mode,
            json_extract(request,'$.batch') AS batch FROM executions WHERE dismissed=0
            ORDER BY started DESC LIMIT 50""")]


def dismiss_run(data, run):
    with database(data) as db:
        db.execute("UPDATE executions SET dismissed=1 WHERE id=?", (run,))


def remember_preview(data, payload):
    with database(data) as db:
        if payload and payload.get("runId"):
            db.execute("UPDATE executions SET preview=? WHERE id=?",
                       (json.dumps(payload) if payload["patches"] or payload["metadata"].get("unfinished") else None,
                        payload["runId"]))
        else:
            db.execute("INSERT OR REPLACE INTO batch_preview VALUES(1,?)", (json.dumps(payload),))


def latest_preview(data):
    with database(data) as db:
        run = db.execute("SELECT preview,dismissed FROM executions ORDER BY rowid DESC LIMIT 1").fetchone()
        if run:
            return json.loads(run[0]) if run[0] and not run[1] else None
        row = db.execute("SELECT payload FROM batch_preview WHERE slot=1").fetchone()
        return json.loads(row[0]) if row else None


def stage(data, rows):
    with database(data) as db:
        db.executemany("INSERT INTO repairs VALUES(?,?,?)",
                       [(r["bug"], r["id"], json.dumps(r)) for r in rows])


def pending(data):
    with database(data) as db:
        return [json.loads(row[0]) for row in db.execute("SELECT payload FROM repairs")]


def resolve(data, ticket, case_id):
    with database(data) as db:
        db.execute("DELETE FROM repairs WHERE ticket=? AND case_id=?", (ticket, case_id))


def remember(data, item):
    with database(data) as db:
        db.execute("INSERT INTO revisions VALUES(?,?,?,?)",
                   (item["bug"], item["id"], time.time(), json.dumps(item)))


def history(data, ticket, case_id):
    with database(data) as db:
        rows = db.execute("SELECT saved, snapshot FROM revisions WHERE ticket=? AND case_id=? "
                          "ORDER BY rowid DESC LIMIT 25", (ticket, case_id))
        return [{"saved": row["saved"], "item": json.loads(row["snapshot"])} for row in rows]


def record(data, started, ticket, purpose, model, receipt):
    with database(data) as db:
        db.execute("INSERT INTO runs VALUES(?,?,?,?,?,?,?)",
                   (SESSION, started, ticket, purpose, (receipt or {}).get("model") or model or "Default",
                    (receipt or {}).get("totalTokens") or None, round(time.time() - started, 1)))


def usage(data):
    with database(data) as db:
        def totals(condition, args=()):
            return dict(db.execute("SELECT count(*) runs, coalesce(sum(tokens),0) tokens, "
                                   "count(*)-count(tokens) unknown FROM runs WHERE " + condition, args).fetchone())
        return {
            "session": totals("session=?", (SESSION,)),
            "today": totals("date(started,'unixepoch','localtime')=date('now','localtime')"),
            "recent": [dict(row) for row in db.execute(
                "SELECT started,ticket,purpose,model,tokens,duration FROM runs ORDER BY rowid DESC LIMIT 30")],
        }
