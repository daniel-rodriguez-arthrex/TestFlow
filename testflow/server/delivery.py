"""Bounded request-local prompt planning. Estimates exclude CLI and external tool context."""
import hashlib
import re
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


REFERENCE = re.compile(r"@(?:step|control)\d+")


def restore(response, definitions):
    """Expand shared step IDs that the model returned instead of the full row."""
    if not definitions:
        return response
    groups = response
    if isinstance(response, dict):
        groups = response["proposals"] if isinstance(response.get("proposals"), list) else response.values()
    if not isinstance(response, (dict, list)):
        return response

    def expand(step):
        cells = [step] if isinstance(step, str) else [c for c in step if c] if isinstance(step, list) else []
        name = cells[0].strip() if len(cells) == 1 and isinstance(cells[0], str) else None
        return list(definitions[name]) if name in definitions else step

    for row in groups:
        if isinstance(row, dict) and isinstance(row.get("steps"), list):
            row["steps"] = [expand(step) for step in row["steps"]]
    return response


def unresolved(steps):
    return isinstance(steps, list) and any(
        isinstance(cell, str) and REFERENCE.fullmatch(cell.strip())
        for step in steps for cell in (step if isinstance(step, list) else [step]))


STEP_REFERENCE = re.compile(r"\b[Ss]teps? \d+(?:(?:, | and | through | to |-)\d+)*")


def shift_references(step, offset):
    """Renumber "step 2" style text, which the model wrote counting only the draft's own steps."""
    if not isinstance(step, list):
        return step
    move = lambda found: re.sub(r"\d+", lambda n: str(int(n[0]) + offset), found[0])
    return [STEP_REFERENCE.sub(move, cell) if isinstance(cell, str) else cell for cell in step]


def expand_suite(payload):
    """Rebuild standalone drafts from blocks the model wrote once. Other shapes pass through.

    ``stepCriteria`` and ``controls`` number only a draft's own steps, so setup steps shift them.
    """
    if isinstance(payload, dict) and isinstance(payload.get("shared"), dict) and "drafts" not in payload:
        nested = payload["shared"].get("drafts")
        payload = payload | {"drafts": nested} if isinstance(nested, list) else payload
    if not (isinstance(payload, dict) and isinstance(payload.get("drafts"), list)):
        if isinstance(payload, list) and any(isinstance(d, dict) and d.get("setup") for d in payload):
            raise ValueError("A draft refers to a setup block that was not returned.")
        return payload
    shared = payload["shared"] if isinstance(payload.get("shared"), dict) else {}
    rows = []
    blocks = shared.get("setup") if isinstance(shared.get("setup"), dict) else {}
    for draft in payload["drafts"]:
        if not isinstance(draft, dict):
            rows.append(draft)
            continue
        row = dict(draft)
        name = row.pop("setup", None)
        if name:
            setup = blocks.get(name) if isinstance(name, str) else None
            if not isinstance(setup, list) or not isinstance(row.get("steps"), list):
                raise ValueError("A draft refers to a setup block that was not returned.")
            row["steps"] = setup + [shift_references(step, len(setup)) for step in row["steps"]]
            for field in ("stepCriteria", "controls"):
                if isinstance(row.get(field), dict):
                    row[field] = {str(int(n) + len(setup)) if n.isdigit() else n: v for n, v in row[field].items()}
        common, own = shared.get("preconditions"), row.get("preconditions", [])
        if isinstance(common, list) and isinstance(own, list):
            row["preconditions"] = common + [p for p in own if p not in common]
        if "context" in shared:
            row.setdefault("context", shared["context"])
        rows.append(row)
    return rows


def plan(instructions, context, suffix, split, model):
    cases = context["cases"]
    common = {k: v for k, v in context.items() if k != "cases"}
    evidence = common["standardsAndCandidates"]
    manifest = evidence.get("manifest", {})
    prompts, chunks, definitions = [], [], []
    fingerprint = hashlib.sha256(model.encode())

    def render(group):
        data = deduplicate(group)
        prompt = instructions + "\n" + compact(common | data)
        size = estimate(prompt + suffix)
        saved = max(0, len(compact({"cases": group})) - len(compact(data)))
        return prompt, dict(ids=list(group), inputTokens=size, savedChars=saved), data.get("stepDefinitions", {})

    def emit(group):
        prompt, stats, shared = render(group)
        if stats["inputTokens"] > INPUT_LIMIT:
            raise ValueError("The selection exceeds the input budget. Narrow the scope; no AI request was made.")
        prompts.append(prompt)
        chunks.append(stats)
        definitions.append(shared)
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
                         evidenceTokens=estimate(compact(evidence)), manifest=manifest), definitions
