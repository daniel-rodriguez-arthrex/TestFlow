"""Integration test with a disposable local PostgreSQL installation; never uses a configured DSN."""
import os
import secrets
import socket
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from research import Collector
from team_sync import main, publish, pull


@unittest.skipUnless(os.environ.get("TESTFLOW_TEST_PG_BIN"), "Requires local PostgreSQL binaries")
class TeamSyncTests(unittest.TestCase):
    def test_scoped_replication(self):
        import psycopg
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        bin_dir = Path(os.environ["TESTFLOW_TEST_PG_BIN"]).resolve()
        password = secrets.token_hex(24)
        password_file = root / "initial"
        password_file.write_text(password)
        subprocess.run([bin_dir / "initdb", "-D", root / "pg", "-U", "testowner",
                        "--auth=scram-sha-256", f"--pwfile={password_file}", "-E", "UTF8", "--locale=C"],
                       stdout=subprocess.DEVNULL, check=True)
        password_file.unlink()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        server = subprocess.Popen([bin_dir / "postgres", "-D", root / "pg", "-p", str(port), "-h", "127.0.0.1"],
                                  stderr=subprocess.DEVNULL)
        self.addCleanup(server.wait, timeout=15)
        self.addCleanup(subprocess.run, [bin_dir / "pg_ctl", "-D", root / "pg", "-m", "fast", "stop"])
        for attempt in range(60):
            try:
                db = psycopg.connect(host="127.0.0.1", port=port, dbname="postgres", user="testowner",
                                     password=password, autocommit=True)
                break
            except psycopg.OperationalError:
                if attempt == 59:
                    raise
                time.sleep(.1)
        self.addCleanup(db.close)
        schema = Path(__file__).resolve().parents[1].joinpath("server/team.sql").read_text()
        db.execute(schema)
        db.execute(schema)
        db.execute("""CREATE ROLE reviewer; CREATE ROLE reader; CREATE ROLE outsider;
            GRANT USAGE ON SCHEMA testflow TO reviewer,reader,outsider;
            GRANT SELECT ON testflow.members,testflow.publications TO reviewer,reader,outsider;
            GRANT INSERT ON testflow.publications TO reviewer,reader,outsider""")
        sender = Collector(root, root / "sender")
        receiver = Collector(root, root / "receiver")
        store = sender.store
        ticket = "ACTMG2-1"
        db.execute("INSERT INTO testflow.members VALUES(%s,'reviewer',true),(%s,'reader',false)",
                   (store.scope, store.scope))
        db.execute("SET ROLE reviewer")
        with patch("team_sync.Collector", return_value=receiver), patch.dict(os.environ, {"TESTFLOW_TEAM_DSN": ""}), \
                patch.object(psycopg, "connect", return_value=db) as connect, \
                patch("sys.argv", ["team_sync", "pull", ticket]):
            with patch.object(type(db), "__exit__", return_value=False):
                main()
            self.assertEqual(connect.call_args.kwargs["sslmode"], "verify-full")
        with self.assertRaises(ValueError):
            publish(store, db, ticket, None, 1, 0)
        with self.assertRaises(ValueError):
            publish(store, db, ticket, "missing", 1, 0)
        with store.transaction() as local:
            store.put(local, "source", ticket, "research", "private draft")
            store.review(local, ticket, "source", 1, "propose", "public finding")
        with self.assertRaises(ValueError):
            publish(store, db, ticket, "source", 1, 0)
        with store.transaction() as local:
            store.review(local, ticket, "source", 1, "approve", "public finding")
        self.assertEqual(publish(store, db, ticket, "source", 1, 0), 1)
        with self.assertRaises(ValueError):
            publish(store, db, ticket, "source", 1, 0)
        db.execute("SET ROLE outsider")
        self.assertEqual(pull(receiver.store, db, ticket), 0)
        db.execute("SET ROLE reader")
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            publish(store, db, ticket, "source", 1, 1)
        for _ in range(2):
            self.assertEqual(pull(receiver.store, db, ticket), 1)
        prompt = str(receiver.package(ticket, "", {}))
        self.assertIn("public finding", prompt)
        self.assertNotIn("private draft", prompt)
        db.execute("SET ROLE reviewer")
        self.assertEqual(publish(store, db, ticket, "source", 1, 1, True), 2)
        pull(receiver.store, db, ticket)
        self.assertNotIn("public finding", str(receiver.package(ticket, "", {})))
