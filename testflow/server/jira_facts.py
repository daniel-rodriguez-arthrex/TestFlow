"""Ticket facts read by TestFlow itself, so drafting needs no AI lookups.

Reads go through the signed-in publishing profile in a headless window. Any problem returns None
and drafting falls back to live research.
"""
import json
import re
from collections import Counter

import activity
import jira_chrome
from publish import XRAY_TESTS, adf_text
from research import clean

COMMON = {"matrix", "linux", "should", "after", "before", "with", "from", "when", "that", "enable", "disable"}
TEST_TYPES = ("test", "xray test")


def gather(data, key):
    try:
        with activity.writer(data, "chrome"), jira_chrome.Chrome(("--headless",), timeout=20) as jira:
            jira.open(f"{jira_chrome.JIRA}/browse/{key}")
            return read(jira, key)
    except (activity.Busy, jira_chrome.Stop, OSError, KeyError, TypeError, AttributeError):
        return None


def redact(text):
    # Removes addresses and mentions only, so criteria still match Jira at publish time.
    return re.sub(r"\S+@\S+|\[~accountid:[^\]]+\]", "[redacted]", text, flags=re.I)


def read(jira, key):
    fields = jira.issue(key)["fields"]
    linked_tests, plan, score, why = [], "", Counter(), {}
    for link in fields.get("issuelinks") or []:
        other = link.get("inwardIssue") or link.get("outwardIssue")
        if not other:
            continue
        kind = other["fields"]["issuetype"]["name"].lower()
        if kind in TEST_TYPES:
            linked_tests.append(other["key"])
        elif kind == "test plan":
            plan = plan or other["key"]
        elif not kind.startswith("test"):
            score[other["key"]] += 2
            why[other["key"]] = link["type"]["name"]

    def consider(rows, points, reason):
        for row in rows:
            if row["key"] != key:
                score[row["key"]] += points(row)
                why.setdefault(row["key"], reason)

    terms = [w for w in re.findall(r"[a-z0-9]{4,}", fields["summary"].lower()) if w not in COMMON][:4]
    overlap = lambda row: sum(t in row["title"].lower() for t in terms)
    parent = (fields.get("parent") or {}).get("key")
    if parent and terms:
        siblings, _ = jira.search(f"parent = {parent}", pages=1)
        consider([row for row in siblings if overlap(row)], overlap, "Same epic")
    # Command and field names such as routeSourcesToWall point at the stories that define them.
    text = adf_text(fields.get("customfield_10200")) + adf_text(fields.get("description"))
    names = sorted(set(re.findall(r"\b[a-z]+(?:[A-Z][a-z0-9]*){2,}\b", text)), key=lambda n: (-len(n), n))
    for name in names[:2]:
        mentions, _ = jira.search(f'project = ACTMG2 AND issuetype != "Xray Test" AND text ~ "{name}"', pages=1)
        consider(mentions, lambda row: 3, f"Mentions {name}")
    related = [(k, why[k]) for k, points in score.most_common() if points][:5]
    existing, complete = [], False
    if terms:
        matches = " OR ".join(f"summary ~ {json.dumps(t)}" for t in terms)
        existing, complete = jira.search(f"{XRAY_TESTS} AND ({matches}) ORDER BY created DESC", pages=1)
    comments = [clean(adf_text(c.get("body"))).strip()[:600]
                for c in (fields.get("comment") or {}).get("comments", [])[-8:]]
    return {
        "ticket": {**summarize(fields, 4000, 0), "criteria": [redact(c) for c in criteria_list(fields.get("customfield_10200"))],
                   "key": key, "plan": plan,
                   "priority": (fields.get("priority") or {}).get("name", ""),
                   "versions": [v["name"] for v in fields.get("fixVersions") or []],
                   "components": [c["name"] for c in fields.get("components") or []],
                   "labels": fields.get("labels") or [], "comments": [c for c in comments if c]},
        "linkedTests": [{"key": k, **summarize(jira.issue(k)["fields"], 1200, 0)} for k in linked_tests[:5]],
        "relatedStories": [{"key": k, "link": reason, **summarize(jira.issue(k)["fields"], 1200, 2000)}
                           for k, reason in related],
        "existingTests": [{"key": row["key"], "title": redact(row["title"])} for row in existing],
        "searchComplete": complete and len(linked_tests) <= 5,
    }


def summarize(fields, description, criteria):
    found = [redact(text)[:criteria] for text in criteria_list(fields.get("customfield_10200"))] if criteria else []
    return {"title": redact(fields.get("summary", "")), "issueType": fields["issuetype"]["name"],
            "status": (fields.get("status") or {}).get("name", ""),
            "description": clean(adf_text(fields.get("description"))).strip()[:description],
            "criteria": found}


def criteria_list(node):
    """One entry per scenario. Every block is kept, because publishing compares the whole field."""
    if not isinstance(node, dict):
        return [node] if node else []
    groups, only_headings = [], False
    for block in node.get("content", []):
        heading = block.get("type") == "heading"
        # One paragraph can hold several scenarios separated by line breaks.
        for text in re.split(r"(?i)\n(?=[ \t]*given\b)", adf_text(block)):
            text = text.strip()
            if not text:
                continue
            complete = groups and re.search(r"(?im)^\s*then\b", groups[-1])
            if not groups or (not only_headings and (heading or (complete and text.lower().startswith("given")))):
                groups.append(text)
                only_headings = heading
            else:
                groups[-1] += "\n" + text
                only_headings = only_headings and heading
    return groups
