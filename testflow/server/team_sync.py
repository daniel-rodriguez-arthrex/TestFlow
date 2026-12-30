"""Explicit per-ticket team exchange. Never upload raw context or local drafts."""
import argparse
import json
import os
import sys
from pathlib import Path

from research import Collector, clean


def pull(store, remote, ticket):
    entries = remote.execute("""SELECT DISTINCT ON (source) source,revision,source_digest,content
        FROM testflow.publications WHERE scope=%s AND ticket=%s ORDER BY source,revision DESC""",
                             (store.scope, ticket)).fetchall()
    with store.transaction() as db:
        for source, revision, digest, content in entries:
            name = f"team:{ticket}:{source}"
            row = db.execute("""SELECT body FROM k_head JOIN k_record USING(scope,source,version)
                WHERE scope=? AND source=?""", (store.scope, name)).fetchone()
            if row and json.loads(row[0])["revision"] >= revision:
                continue
            store.put(db, name, ticket, "team", {"revision": revision, "digest": digest, "text": content})
    return len(entries)


def publish(store, remote, ticket, source, version, expected, withdraw=False):
    if not source or expected is None or expected < 0:
        raise ValueError("Specify source and expected team revision (0 for first publication).")
    with store.transaction() as db:
        row = next((r for r in store.graph(db, ticket) if r["source"] == source and r["current"]
                    and r["ticket"] == ticket and r["kind"] != "team"), None)
        if not row or row["version"] != version:
            raise ValueError("Recheck local source revision.")
        if not withdraw and (row.get("state") != "approved" or row["excluded"] or
                             clean(row["proposal"]) != row["proposal"]):
            raise ValueError("Only reviewed, non-excluded replacement text may be shared.")
        result = remote.execute("""INSERT INTO testflow.publications(scope,ticket,source,revision,source_digest,content)
            SELECT %s,%s,%s,%s,%s,%s WHERE
            (SELECT coalesce(max(revision),0) FROM testflow.publications WHERE scope=%s AND ticket=%s AND source=%s)=%s
            ON CONFLICT DO NOTHING RETURNING revision""",
            (store.scope, ticket, source, expected+1, row["digest"], "" if withdraw else row["proposal"],
             store.scope, ticket, source, expected)).fetchone()
        if not result:
            raise ValueError("Team revision changed. Pull and review before publishing.")
        return result[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["pull", "publish", "withdraw"])
    parser.add_argument("ticket")
    parser.add_argument("--source")
    parser.add_argument("--version", type=int)
    parser.add_argument("--expected", type=int)
    args = parser.parse_args()
    base = Path(__file__).resolve().parents[1]
    collector = Collector(base.parent, base / "data")
    if not collector.key.fullmatch(args.ticket):
        parser.error("Invalid ticket.")
    try:
        import psycopg
        with psycopg.connect(os.environ["TESTFLOW_TEAM_DSN"], sslmode="verify-full", connect_timeout=8) as db:
            if args.action == "pull":
                print("Team sources:", pull(collector.store, db, args.ticket))
            else:
                print("Team revision:", publish(collector.store, db, args.ticket, args.source,
                                                args.version, args.expected, args.action == "withdraw"))
    except Exception:
        sys.exit("Sync failed. Check revisions, approval, driver, TLS and membership. No automatic retry.")


if __name__ == "__main__":
    main()
