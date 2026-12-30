"""TestFlow-managed, read-only mirrors of each project's Bitbucket repositories.

Mirrors live outside the user's working folders, so research never depends on where or whether
someone cloned a repository, and never touches their branches.
"""
import json
import os
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path

POOLS = Path(__file__).with_name("repositories.json")
ROLE_ORDER = {"product": 0, "legacy": 1, "automation": 2}
NAME = re.compile(r"[A-Za-z0-9][\w.-]{0,99}")
_lock = threading.Lock()
_sync = {"running": False, "current": ""}


def pools():
    data = json.loads(POOLS.read_text(encoding="utf-8"))
    for project in data["projects"].values():
        project["repositories"] = [r for r in project["repositories"]
                                   if NAME.fullmatch(r["name"]) and r.get("role") in ROLE_ORDER]
    return data


def roles():
    return {r["name"]: r["role"] for p in pools()["projects"].values() for r in p["repositories"]}


def cache_root():
    configured = os.environ.get("TESTFLOW_REPO_CACHE")
    if configured:
        return Path(configured)
    return Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local/share") / "TestFlow" / "repos"


def mirror_path(name):
    return cache_root() / f"{name}.git"


def ready(name):
    return (mirror_path(name) / "HEAD").is_file()


def mirrors(project=None):
    found = {}
    for key, data in pools()["projects"].items():
        if project and key != project:
            continue
        for repo in data["repositories"]:
            if ready(repo["name"]):
                found.setdefault(repo["name"], (mirror_path(repo["name"]), repo["name"], repo["role"]))
    return list(found.values())


def location(repo):
    """Git arguments for a working clone or a bare mirror. Bare repositories must be named explicitly."""
    return ["-C", str(repo)] if (Path(repo) / ".git").exists() else ["--git-dir", str(repo)]


def network_env():
    env = os.environ | {"GIT_TERMINAL_PROMPT": "0"}
    # Never wait on an SSH passphrase or host prompt inside a background request.
    env.setdefault("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ConnectTimeout=15")
    return env


def problem(stderr):
    text = (stderr or "").lower()
    if "not found" in text or "does not exist" in text:
        return "missing"
    if any(s in text for s in ("permission denied", "publickey", "could not read from remote", "authentication")):
        return "access"
    if any(s in text for s in ("could not resolve", "timed out", "network", "connection")):
        return "network"
    return "failed"


def _status_file():
    return cache_root() / "status.json"


def _saved():
    try:
        return json.loads(_status_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def record(name, issue=""):
    with _lock:
        data = _saved()
        entry = data.get(name, {}) | {"at": time.time(), "problem": issue}
        if not issue:
            entry["okAt"] = entry["at"]
        data[name] = entry
        path = _status_file()
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data), encoding="utf-8")
        tmp.replace(path)


def _git(*args, timeout):
    return subprocess.run(["git", "--no-pager", *args], stdin=subprocess.DEVNULL, capture_output=True,
                          timeout=timeout, env=network_env(), encoding="utf-8", errors="replace")


def seeds(candidates):
    """Map repository names to existing local clones, so first setup copies instead of downloading."""
    found = {}
    for path in candidates:
        try:
            url = subprocess.run(["git", "-C", str(path), "remote", "get-url", "origin"], capture_output=True,
                                 timeout=5, encoding="utf-8", errors="replace").stdout.strip()
        except (OSError, subprocess.SubprocessError):
            continue
        match = re.search(r"arthrexact/([\w.-]+?)(?:\.git)?/?$", url)
        if match:
            found.setdefault(match[1], path)
    return found


def update(name, seed=None):
    dest = mirror_path(name)
    url = pools()["remote"].format(name=name)
    try:
        if ready(name):
            result = _git("--git-dir", str(dest), "fetch", "--prune", "--quiet", "origin", timeout=600)
            record(name, problem(result.stderr) if result.returncode else "")
            return
        shutil.rmtree(dest, ignore_errors=True)
        partial = dest.with_name(dest.name + ".partial")
        shutil.rmtree(partial, ignore_errors=True)
        partial.parent.mkdir(parents=True, exist_ok=True)
        cloned = _git("clone", "--mirror", "--quiet", "--no-hardlinks", str(seed or url), str(partial), timeout=1800)
        if cloned.returncode:
            shutil.rmtree(partial, ignore_errors=True)
            record(name, problem(cloned.stderr))
            return
        result = cloned
        if seed:
            _git("--git-dir", str(partial), "remote", "set-url", "origin", url, timeout=30)
            # A seeded copy is still useful offline; keep it and report that it could not update.
            result = _git("--git-dir", str(partial), "fetch", "--prune", "--quiet", "origin", timeout=1800)
        partial.replace(dest)
        record(name, problem(result.stderr) if result.returncode else "")
    except subprocess.TimeoutExpired:
        record(name, "network")
    except OSError:
        record(name, "failed")


def start(projects, candidates):
    """Create or update mirrors for the given projects in the background. False if already running."""
    with _lock:
        if _sync["running"]:
            return False
        _sync["running"] = True
    data = pools()["projects"]
    names = list(dict.fromkeys(r["name"] for key in projects if key in data for r in data[key]["repositories"]))

    def work():
        try:
            local = seeds(candidates())
            for name in names:
                _sync["current"] = name
                update(name, None if ready(name) else local.get(name))
        finally:
            _sync.update(running=False, current="")

    threading.Thread(target=work, daemon=True).start()
    return True


def status(supported):
    saved = _saved()
    projects = []
    for key, data in pools()["projects"].items():
        rows = []
        for repo in data["repositories"]:
            name = repo["name"]
            entry = saved.get(name, {})
            if _sync["running"] and _sync["current"] == name:
                state = "updating"
            elif ready(name):
                state = "stale" if entry.get("problem") else "ready"
            else:
                state = "failed" if entry.get("problem") else "missing"
            rows.append(dict(name=name, role=repo["role"], state=state, problem=entry.get("problem", ""),
                             updatedAt=entry.get("okAt") if ready(name) else None))
        projects.append(dict(key=key, title=data.get("title", key), used=key in supported, repositories=rows))
    return {"running": _sync["running"], "cacheDir": str(cache_root()), "projects": projects}
