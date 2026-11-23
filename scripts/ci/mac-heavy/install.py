#!/usr/bin/env python3
"""Install or roll back the reviewed shared-Mac launcher with byte-exact backups."""

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import runpy
import shutil
import tempfile

SOURCE = Path(__file__).with_name("dev-heavy-run")
queue = runpy.run_path(str(SOURCE))
BIN = Path.home() / ".local/bin"
LIB = Path.home() / ".local/lib/dev-heavy-run"
STATE = queue["STATE"]
UPSTREAM = queue["UPSTREAM"]
SHIMS = queue["SHIMS"]
TARGET = LIB / "dev-heavy-run"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def replace(path, source, *, link=False):
    # Rename only within the destination directory.
    with tempfile.TemporaryDirectory(prefix=".heavy-install-", dir=path.parent) as temp:
        new = Path(temp) / "replacement"
        if link:
            new.symlink_to(source)
        else:
            shutil.copy2(source, new)
        os.replace(new, path)


def is_link(path):
    return path.is_symlink() and path.readlink() == TARGET


def activate():
    if any(is_link(BIN / name) for name in SHIMS) and not all(is_link(BIN / name) for name in SHIMS):
        raise OSError("Mixed installation. Roll back first.")
    public = BIN / "dev-heavy-run"
    if public.exists() or public.is_symlink():
        if not is_link(public):
            raise OSError("The public queue command already belongs to another installation.")
    LIB.mkdir(parents=True, exist_ok=True, mode=0o700)
    UPSTREAM.mkdir(exist_ok=True, mode=0o700)
    for name in SHIMS:
        path = BIN / name
        backup = UPSTREAM / name
        if is_link(path):
            if backup.is_symlink() or not backup.is_file():
                raise OSError(f"Missing upstream backup for {name}.")
        else:
            if path.is_symlink() or not path.is_file() or not os.access(path, os.X_OK):
                raise OSError(f"Cannot back up the current {name}.")
            if backup.exists() and digest(path) != digest(backup):
                raise OSError(f"The existing backup of {name} has different bytes.")
            replace(backup, path)
    replace(TARGET, SOURCE)
    changed = []
    try:
        for name in SHIMS:
            path = BIN / name
            if not is_link(path):
                replace(path, TARGET, link=True)
                changed.append(name)
        if not is_link(public):
            replace(public, TARGET, link=True)
    except OSError:
        for name in reversed(changed):
            replace(BIN / name, UPSTREAM / name)
        raise
    return {"installed_sha256": digest(TARGET),
            "upstream_sha256": {name: digest(UPSTREAM / name) for name in SHIMS}}


def rollback():
    for name in SHIMS:
        path = BIN / name
        backup = UPSTREAM / name
        if is_link(path) and (backup.is_symlink() or not backup.is_file()):
            raise OSError(f"Missing backup for {name}.")
    restored = {}
    for name in SHIMS:
        path = BIN / name
        if is_link(path):
            backup = UPSTREAM / name
            replace(path, backup)
            restored[name] = digest(path)
    public = BIN / "dev-heavy-run"
    if is_link(public):
        public.unlink()
    return {"restored_sha256": restored}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["install", "rollback"])
    parser.add_argument("--drain-existing", action="store_true",
                        help="Enroll new jobs while allowing captured legacy jobs to finish")
    args = parser.parse_args()
    if args.drain_existing and args.action != "install":
        parser.error("--drain-existing applies only to installation")
    queue["ensure_state"](STATE)
    with os.fdopen(queue["open_lock"](STATE), "rb") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            parser.exit(75, "The slot is occupied. Wait for it to drain.\n")
        busy = queue["legacy_busy"]()
        if busy and not args.drain_existing:
            parser.exit(75, "Existing jobs are draining: " + ", ".join(busy) + "\n")
        if args.action == "install":
            already_installed = all(is_link(BIN / name) for name in SHIMS)
            captured = (queue["capture_legacy"](STATE) if not already_installed
                        or not (STATE / "legacy.json").exists() else [])
            result = {**activate(), "captured_legacy_kinds": captured}
        else:
            result = rollback()
        print(json.dumps(result, indent=2))


if __name__ == "__main__":
    try:
        main()
    except OSError as error:
        raise SystemExit(str(error)) from None
