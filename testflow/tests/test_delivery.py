import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import delivery
from knowledge_mcp import main, read_evidence
from research import Collector


class DeliveryTests(unittest.TestCase):
    def test_suite_blocks_expand_into_standalone_drafts(self):
        setup = [["Open Routing.", "", "Routing opens."], ["Record the source name.", "", "Recorded."]]
        suite = {"shared": {"context": {"title": "T"}, "preconditions": ["Wall mode is on"], "setup": {"S1": setup}},
                 "drafts": [{"id": "A", "setup": "S1", "steps": [["Send.", "", "Shown."]],
                             "preconditions": ["Wall mode is on", "Display connected"], "stepCriteria": {"1": [0]}},
                            {"id": "B", "steps": [["Look.", "", "Seen."]]}]}
        first, second = delivery.expand_suite(suite)
        self.assertEqual(first["steps"], setup + [["Send.", "", "Shown."]])
        self.assertEqual(first["stepCriteria"], {"3": [0]})
        self.assertEqual(first["preconditions"], ["Wall mode is on", "Display connected"])
        self.assertEqual(second["preconditions"], ["Wall mode is on"])
        self.assertEqual(second["context"], {"title": "T"})
        self.assertNotIn("setup", first)
        moved = delivery.expand_suite({"shared": {"setup": {"S1": setup}}, "drafts": [
            {"setup": "S1", "steps": [["Note the value.", "", "Noted."], ["Compare with steps 1 and 2.", "", "Same as step 1."]]}]})
        self.assertEqual(moved[0]["steps"][-1], ["Compare with steps 3 and 4.", "", "Same as step 3."])
        nested = {"shared": {"context": {"title": "T"}, "drafts": [{"id": "C", "steps": []}]}}
        self.assertEqual(delivery.expand_suite(nested)[0]["context"], {"title": "T"})
        self.assertEqual(delivery.expand_suite([{"id": "A"}]), [{"id": "A"}])
        with self.assertRaises(ValueError):
            delivery.expand_suite({"shared": {}, "drafts": [{"setup": "S9", "steps": []}]})

    def test_mcp_registers_only_the_scoped_reader(self):
        sdk = MagicMock()
        server = sdk.FastMCP.return_value
        server.tool.return_value.side_effect = lambda fn: fn
        with patch.dict("sys.modules", {"mcp.server.fastmcp": sdk}), \
                patch("sys.argv", ["knowledge_mcp", "ACTMG2-1"]), patch("knowledge_mcp.read_evidence") as read:
            main()
            server.run.assert_called_once_with(transport="stdio")
            server.tool.assert_called_once_with()
            server.tool.return_value.call_args.args[0]("ACTMG2-1", "selectors")
            self.assertEqual(read.call_args.args[1:], ({"ACTMG2-1"}, "ACTMG2-1", "selectors"))

    def test_lossless_compression_preserves_case_order_and_step_data(self):
        control = "Source only: system-event-logging-switch on the Logs screen"
        row = ["Open Settings", "Use the device under test", "Exit Kiosk Mode appears alongside the other settings"]
        cases = {str(i): {"steps": [row, ["Open", str(i), "Visible"], row],
                          "references": {"workflow": ["Settings"], "controls": {str(i+1): control}}}
                 for i in range(50)}
        context = {"cases": cases, "standardsAndCandidates":{"references":["Source evidence"]}}
        prompts, plan, _ = delivery.plan("instructions", context, "suffix", True, "model")
        self.assertEqual(plan["requests"], 5)
        self.assertGreater(plan["savedChars"], 0)
        restored = {}
        for prompt in prompts:
            chunk = json.loads(prompt.split("\n")[1])
            self.assertEqual(chunk["standardsAndCandidates"], context["standardsAndCandidates"])
            for name, item in chunk["cases"].items():
                refs = item["references"] | chunk["sharedReferences"]
                refs["controls"] = {k: chunk["controlDefinitions"][v] for k,v in refs["controls"].items()}
                restored[name] = dict(references=refs, steps=[
                    chunk["stepDefinitions"][s] if isinstance(s, str) else s for s in item["steps"]])
        self.assertEqual(restored, cases)
        self.assertEqual(list(restored), list(cases))
        with self.assertRaises(ValueError):
            delivery.plan("x"*50000, context, "", True, "")

    def test_shared_steps_returned_as_ids_are_restored_or_flagged(self):
        row = ["Open Settings", "Use the device under test", "Exit Kiosk Mode appears alongside the other settings"]
        cases = {str(i): {"steps": [row, ["Open", str(i), "Visible"]], "references": {}} for i in range(12)}
        _, plan, definitions = delivery.plan("x", {"cases": cases, "standardsAndCandidates": {}}, "", True, "")
        self.assertEqual(len(definitions), plan["requests"])
        name = next(iter(definitions[0]))
        for returned in (name, f" {name} ", [name], [name, "", ""]):
            for response in ({"1": {"steps": [returned, ["A", "", "B"]]}}, [{"steps": [returned, ["A", "", "B"]]}],
                             {"proposals": [{"steps": [returned, ["A", "", "B"]]}]}):
                restored = delivery.restore(response, definitions[0])
                rows = restored if isinstance(restored, list) else restored.get("proposals") or [restored["1"]]
                self.assertEqual(rows[0]["steps"], [row, ["A", "", "B"]])
                self.assertFalse(delivery.unresolved(rows[0]["steps"]))
        for returned in ("@step99", [name, "Other data", "Other result"]):
            kept = delivery.restore({"1": {"steps": [returned]}}, definitions[0])["1"]["steps"]
            self.assertEqual(kept, [returned])
            self.assertTrue(delivery.unresolved(kept))
        self.assertFalse(delivery.unresolved([["Email qa@step1.example", "", "Sent"]]))
        for odd in (None, "text", {"blocked": "jira"}, {"1": {"steps": None}}, {"1": "bad"}):
            self.assertEqual(delivery.restore(odd, definitions[0]), odd)

    def test_read_only_evidence_never_returns_superseded_or_excluded_content(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        collector = Collector(root, root/"data")
        key = "ACTMG2-1"
        with collector.store.transaction() as db:
            collector.store.put(db, "notes", key, "research", "old item")
            collector.store.put(db, "notes", key, "research", "new item")
            collector.store.put(db, "other", key, "research", "rejected")
            collector.store.review(db, key, "other", 1, "exclude")
            collector.store.put(db, key+":input", key, "input", "prompt")
        with self.assertRaises(ValueError):
            read_evidence(collector, {key}, "ACTMG2-2")
        result = read_evidence(collector, {key}, key, "research")
        self.assertEqual([r["excerpt"] for r in result["references"]], ["new item"])
        self.assertNotIn("prompt", str(read_evidence(collector, {key}, key)))
