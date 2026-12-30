"""Render a Matrix bug regression draft locally. No Jira or Xray writes."""
import argparse
import csv
import io
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
JIRA = ("Summary", "Issue Type", "Priority", "Labels", "Test Type", "Automation",
        "Link Tests", "Fix Version", "Component/s", "Description", "Reporter", "Assignee")
STEPS = ("Step", "Action", "Data", "Expected Result")


def csv_text(header, rows):
    buf = io.StringIO(newline="")
    writer = csv.writer(buf)
    writer.writerow(header)
    writer.writerows(rows)
    buf.seek(0)
    if any(len(row) != len(header) for row in csv.reader(buf, strict=True)):
        raise ValueError("Inconsistent CSV columns")
    return buf.getvalue()


def line(value):
    if not isinstance(value, str) or not value.strip() or len(value.splitlines()) != 1:
        raise ValueError("Expected a nonempty line")
    return value.strip()


def render(d):
    bug, case = d["bug"], d["id"]
    if not re.fullmatch(r"ACTMG2-[1-9]\d*", bug) or not re.fullmatch(r"TC-[A-Z0-9]+(?:-[A-Z0-9]+)*-\d+", case):
        raise ValueError("Expected ACTMG2 bug and TC-AREA-number")
    title = line(d["summary"])
    if " - " not in title or re.search(r"\b(verify|supplemental)\b", title, re.I):
        raise ValueError("Use Feature - Outcome without Verify or Supplemental")
    bdd = [line(s) for s in d["bdd"]]
    keywords = " ".join(s.partition(" ")[0] for s in bdd)
    if not re.fullmatch(r"GIVEN( AND)* WHEN( AND)* THEN( AND)*", keywords):
        raise ValueError("Expected GIVEN, WHEN, THEN in order with optional AND clauses")
    if any(not s.partition(" ")[2] for s in bdd):
        raise ValueError("Empty BDD clause")
    scenario = line(d["scenario"])
    description = f"Scenario: {scenario}\n\n" + "\n".join(bdd)
    owner = line(d["owner"])
    priority, label = line(d["priority"]), line(d["label"])
    jira = [title, "Xray Test", priority, label, line(d["type"]), "", bug,
            line(d["version"]), line(d["component"]), description, owner, owner]
    rows = []
    for i, step in enumerate(d["steps"], 1):
        if not isinstance(step, list) or len(step) != 3 or not isinstance(step[1], str):
            raise ValueError(f"Step {i}: expected action, data, result")
        action, data, result = step
        if not all(isinstance(v, str) and v.strip() for v in (action, result)):
            raise ValueError(f"Step {i}: action and result are required")
        rows.append([str(i), action.strip(), data, result.strip()])
    if not rows:
        raise ValueError("No steps")
    md = [f"# {case}: {title}", f"**Priority**: {priority}",
          f"**Bug**: [{bug}](https://arthrex.atlassian.net/browse/{bug})",
          f"**Label**: {label}", "## Feature", label, "## Scenario", scenario]
    for section, key in [("Preconditions", "preconditions"), ("Notes", "notes")]:
        if not isinstance(d[key], list) or not d[key]:
            raise ValueError(f"Missing {section}")
        md.extend([f"## {section}", "\n".join("- " + line(s) for s in d[key])])
        if key == "preconditions":
            table = ["| Step | Action | Data | Expected Result |", "|---|---|---|---|"]
            for row in rows:
                cells = [v.replace("|", r"\|").replace("\r\n", "\n").replace("\r", "\n").replace("\n", "<br>") for v in row]
                table.append("| " + " | ".join(cells) + " |")
            md.extend(["## BDD Format", "  \n".join(bdd), "## Test Steps", "\n".join(table),
                       "## Expected Outcomes", " ".join(s.split(" ", 1)[1] for s in bdd[2:])])
    files = {f"{bug}-jira-bulk-create.csv": csv_text(JIRA, [jira]),
             f"{case}.csv": csv_text(STEPS, rows), f"{case}.md": "\n\n".join(md) + "\n"}
    controls = d.get("controls", {})
    if controls:
        for step, ref in controls.items():
            if step not in {r[0] for r in rows} or not re.fullmatch(r"[\w-]+\.[\w-]+", ref):
                raise ValueError(f"Bad control reference at step {step}")
        files[f"{case}.controls.json"] = json.dumps(controls, indent=2) + "\n"
    return files


def save(files, folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name in files:
        if (folder / name).exists():
            raise FileExistsError(folder / name)
    for name, content in files.items():
        with (folder / name).open("x", encoding="utf-8", newline="") as stream:
            stream.write(content)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("draft", type=Path)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    try:
        draft = json.loads(args.draft.read_text(encoding="utf-8-sig"))
        outputs = render(draft)
        if not args.dry_run:
            folder = ROOT / "test-cases" / "matrix-2.0" / draft["bug"] / args.draft.stem
            save(outputs, folder)
            print(folder)
        print(f"{len(draft['steps'])} steps | " + ", ".join(outputs))
    except (KeyError, TypeError, ValueError, OSError) as exc:
        parser.error(str(exc))
