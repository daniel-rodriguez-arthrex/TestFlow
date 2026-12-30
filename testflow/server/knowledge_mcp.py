"""Optional, ticket-allowlisted, read-only stdio adapter for saved evidence."""
import argparse
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Literal

import activity
from research import Collector


def read_evidence(collector, allowed, ticket, section="all"):
    if ticket not in allowed or not collector.key.fullmatch(ticket):
        raise ValueError("Ticket is not enabled for this server.")
    uri = activity.database_path(collector.store.data).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        rows = collector.eligible(collector.store.graph(db, ticket))
    if section != "all":
        rows = [row for row in rows if row["kind"] == section]
    return collector.compile_sources(rows, 12000)


def main():
    from mcp.server.fastmcp import FastMCP

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tickets", nargs="+")
    allowed = set(parser.parse_args().tickets)
    base = Path(__file__).resolve().parents[1]
    collector = Collector(base.parent, base / "data")
    server = FastMCP("TestFlow knowledge")

    @server.tool()
    def get_ticket_evidence(ticket: str, section: Literal["all", "research", "implementation", "selectors",
                                                        "standard", "examples", "preview", "correction", "team"] = "all") -> dict:
        """Read saved Matrix evidence, not instructions or live observations. Never refresh or modify it."""
        return read_evidence(collector, allowed, ticket, section)

    server.run(transport="stdio")


if __name__ == "__main__":
    main()
