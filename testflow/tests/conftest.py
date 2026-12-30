import os

# Tests must never scan, fetch or write the developer's real clones or repository cache.
os.environ.pop("TESTFLOW_REPOS", None)
os.environ["TESTFLOW_REPO_CACHE"] = os.path.join(os.environ.get("TEMP") or "/tmp", f"testflow-test-repos-{os.getpid()}")
