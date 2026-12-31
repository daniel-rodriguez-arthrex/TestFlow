"""Deterministic checks on new AI drafts. Failures go back to the model once for repair."""
import re

LABEL = re.compile(r"<[A-Z]+_(?:[A-Z]|\d+)>|\b(?:Source|Baseline|Sign-in|Event) [A-H]\b")
COMBINED = re.compile(r"(?i)\b(?:and|then)\s+(?:then\s+)?(?:tap|click|select|choose|assign|send|enter|press|open|close|"
                      r"reopen|save|toggle|power|restart|reconnect|disconnect|wait|record|note|observe|verify|confirm|"
                      r"check)\b")
# State the tester should create with steps, not assume.
ASSUMED = re.compile(r"(?i)\b(?:already|previously|has been|have been|is set to|are set to|is routed|are routed)\b")
UNDECIDED = re.compile(r"(?i)\b(?:is|are) (?:recorded|noted)\b|\brecord(?:s)? (?:what|whether|the (?:result|outcome|"
                       r"behaviou?r))|\beither\b.+\bor\b")
VAGUE_REFERENCE = re.compile(r"(?i)\b(?:first|previous|earlier|last|prior) step\b")
STEP_NUMBER = re.compile(r"(?i)\bsteps? (\d+)")
TEST_ID = re.compile(r"\bTC(?:-[A-Z0-9]+)*-\d+\b")


def problems(draft):
    found = []
    text = "\n".join([*draft.preconditions, *draft.bdd, *(cell for step in draft.steps for cell in step)])
    if labels := sorted(set(LABEL.findall(text))):
        found.append(f"Invented labels: {', '.join(labels)}. Use real names or describe the recorded item.")
    if others := sorted(set(TEST_ID.findall(text)) - {draft.id}):
        found.append(f"Relies on {', '.join(others)}. Set up everything in this test's own steps.")
    for line in draft.preconditions:
        if not line.lower().startswith("blocked:") and ASSUMED.search(line):
            found.append(f"Precondition assumes state the steps should create: '{line}'.")
    for number, (action, _, expected) in enumerate(draft.steps, 1):
        if COMBINED.search(action):
            found.append(f"Step {number} combines actions; split it.")
        if UNDECIDED.search(expected) and not re.search(r"(?i)\b(?:note|record|write down)\b", action):
            found.append(f"Step {number} has no pass or fail. State the observable result, or move the unknown "
                         "into a Blocked: precondition and drop the step.")
        cells = f"{action} {expected}"
        if VAGUE_REFERENCE.search(cells) or any(int(n) >= number for n in STEP_NUMBER.findall(cells)):
            found.append(f"Step {number} must refer to an earlier step by its own number.")
    return found


def review(drafts, criteria):
    """Problems per draft ID, and the criteria no draft covers."""
    failed = {d.id: found for d in drafts if (found := problems(d))}
    covered = set().union(*(d.mapped for d in drafts)) if drafts else set()
    return failed, [i for i in range(len(criteria)) if i not in covered]
