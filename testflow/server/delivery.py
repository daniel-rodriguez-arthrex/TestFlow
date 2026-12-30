"""Bounded request-local prompt planning. Estimates exclude CLI and external tool context."""
import hashlib
from collections import Counter

from authoring_context import compact


INPUT_LIMIT = 16500
MAX_CASES = 10


def estimate(text):
    # Conservative planning heuristic, not a model tokenizer or a billing guarantee.
    return (len(text.encode("utf-8")) + 2) // 3


def deduplicate(cases):
    if len(cases) < 2:
        return {"cases": cases}
    shared = {}
    first = next(iter(cases.values()))["references"]
    for key, value in first.items():
        if all(row["references"].get(key) == value for row in cases.values()):
            shared[key] = value
    reduced = {}
    for name, case in cases.items():
        row = case.copy()
        refs = {k: v for k, v in row.pop("references").items() if k not in shared}
        if refs:
            row["references"] = refs
        reduced[name] = row
    result = {"cases": reduced}
    if shared:
        result["sharedReferences"] = shared
    # Preserve each step and its order; intern only identical long control references.
    counts = Counter(value for row in reduced.values()
                     for value in row.get("references", {}).get("controls", {}).values() if len(value) >= 48)
    controls = {value: f"@control{i}" for i, (value, count) in enumerate(counts.items()) if count > 1}
    if controls:
        result["controlDefinitions"] = {key: value for value, key in controls.items()}
        for row in reduced.values():
            refs = row.get("references", {})
            if "controls" in refs:
                refs["controls"] = {n: controls.get(val, val) for n, val in refs["controls"].items()}
    # Only whole, identical rows can share a definition. Preserve step order and numbering.
    counts = Counter(tuple(step) for row in reduced.values() if isinstance(row.get("steps"), list)
                     for step in row["steps"] if sum(map(len, step)) >= 80)
    steps = {step: f"@step{i}" for i, (step, count) in enumerate(counts.items()) if count > 1}
    if steps:
        result["stepDefinitions"] = {key: step for step, key in steps.items()}
        for row in reduced.values():
            if isinstance(row.get("steps"), list):
                row["steps"] = [steps.get(tuple(step), step) for step in row["steps"]]
    if len(compact(result)) >= len(compact({"cases": cases})):
        return {"cases": cases}
    return result


def plan(instructions, context, suffix, split, model):
    cases = context["cases"]
    common = {k: v for k, v in context.items() if k != "cases"}
    evidence = common["standardsAndCandidates"]
    manifest = evidence.get("manifest", {})
    prompts, chunks = [], []
    fingerprint = hashlib.sha256(model.encode())

    def render(group):
        data = deduplicate(group)
        prompt = instructions + "\n" + compact(common | data)
        size = estimate(prompt + suffix)
        saved = max(0, len(compact({"cases": group})) - len(compact(data)))
        return prompt, dict(ids=list(group), inputTokens=size, savedChars=saved)

    def emit(group):
        prompt, stats = render(group)
        if stats["inputTokens"] > INPUT_LIMIT:
            raise ValueError("The selection exceeds the input budget. Narrow the scope; no AI request was made.")
        prompts.append(prompt)
        chunks.append(stats)
        fingerprint.update(hashlib.sha256((prompt + suffix).encode()).digest())

    group = {}
    for name, row in cases.items():
        if group and split and (len(group) >= MAX_CASES or render(group | {name: row})[1]["inputTokens"] > INPUT_LIMIT):
            emit(group)
            group = {}
        group[name] = row
    emit(group)
    return prompts, dict(id=fingerprint.hexdigest(), requests=len(chunks), chunks=chunks,
                         inputTokens=sum(c["inputTokens"] for c in chunks),
                         savedChars=sum(c["savedChars"] for c in chunks),
                         evidenceTokens=estimate(compact(evidence)), manifest=manifest)
