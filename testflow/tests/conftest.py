import os

import pytest

# Tests must never scan, fetch or write the developer's real clones or repository cache.
os.environ.pop("TESTFLOW_REPOS", None)
os.environ["TESTFLOW_REPO_CACHE"] = os.path.join(os.environ.get("TEMP") or "/tmp", f"testflow-test-repos-{os.getpid()}")


@pytest.fixture(autouse=True)
def no_jira_browser(monkeypatch):
    # Tests must never open the developer's signed-in Chrome profile.
    import jira_facts
    monkeypatch.setattr(jira_facts, "gather", lambda *args: None)
