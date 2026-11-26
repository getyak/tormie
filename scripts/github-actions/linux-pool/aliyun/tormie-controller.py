"""Serve Tormie CI with the Ubuntu x64 worker and a local GitHub login."""

import argparse
import os
from pathlib import Path
import signal
import stat
import subprocess
import time

from pilot import api, run_approved_job
from pool import queued

REPO = "tormie"
REPOSITORY = "getyak/tormie"
ROOT = f"repos/{REPOSITORY}"
WORKFLOW = ".github/workflows/check.yml"
APPROVAL = Path(__file__).with_name("approved-pr-head")


def approve(job):
    label = f"getyak-linux-{job.run}-{job.attempt}-check"
    if job.repo != REPO or job.workflow != WORKFLOW or job.label != label:
        return None
    policy = {
        "repository": REPOSITORY, "run": job.run, "attempt": job.attempt,
        "slot": "check", "head": job.head, "event": job.event, "workflow": WORKFLOW,
    }
    if job.event == "pull_request":
        return approve_pull_request(job, policy)
    if job.event != "push" or api(f"{ROOT}/git/ref/heads/main")["object"]["sha"] != job.head:
        return None
    return {**policy, "workflow_sha": job.head}


def approve_pull_request(job, policy):
    run = api(f"{ROOT}/actions/runs/{job.run}/attempts/{job.attempt}")
    source = run.get("head_repository") or {}
    if (run["event"] != "pull_request" or run["path"] != WORKFLOW
            or run["head_sha"] != job.head or run["run_attempt"] != job.attempt
            or source.get("full_name") != REPOSITORY or not source.get("private")):
        return None
    matches = [pr for pr in run["pull_requests"]
               if pr["head"]["sha"] == job.head and pr["base"]["ref"] == "main"]
    if len(matches) != 1:
        return None
    recorded = matches[0]
    pr = api(f"{ROOT}/pulls/{recorded['number']}")
    if (pr["state"] != "open" or pr["head"]["sha"] != job.head
            or pr["base"]["ref"] != "main"
            or any(pr[side]["repo"]["full_name"] != REPOSITORY for side in ("head", "base"))):
        return None
    merge = pr.get("merge_commit_sha")
    if not merge:
        return None
    parents = api(f"{ROOT}/git/commits/{merge}")["parents"]
    if len(parents) != 2 or parents[1]["sha"] != job.head:
        return None
    merge_base = parents[0]["sha"]
    if not approve_workflow(merge, merge_base, job.head):
        return None
    return {
        **policy, "pr": pr["number"], "base": recorded["base"]["sha"],
        "workflow_sha": merge, "merge_base": merge_base,
    }


def approve_workflow(merge, base, head):
    contents = f"{ROOT}/contents/{WORKFLOW}"
    original = api(f"{contents}?ref={base}", missing=True)
    candidate = api(f"{contents}?ref={merge}", missing=True)
    if not candidate:
        return False
    if original and candidate["sha"] == original["sha"]:
        return True
    try:
        info = APPROVAL.lstat()
    except FileNotFoundError:
        return False
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
        return False
    return APPROVAL.read_text().strip() == head


def stop(_signal, _frame):
    raise SystemExit(0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--inspect", action="store_true", help="admit jobs without requesting a runner")
    args = parser.parse_args()
    signal.signal(signal.SIGTERM, stop)
    connected = False
    while True:
        try:
            jobs = sorted(queued(REPO), key=lambda job: job.created)
            if not connected:
                print("Tormie CI controller connected to GitHub.", flush=True)
                connected = True
            for job in jobs:
                policy = approve(job)
                if not policy:
                    continue
                if args.inspect:
                    print(f"Approved Tormie job {job.job} at {policy['workflow_sha']}.", flush=True)
                    continue
                returncode = run_approved_job(REPO, job.job, job.label, policy)
                if args.once:
                    return returncode
                break
        except (RuntimeError, OSError, subprocess.SubprocessError) as error:
            print(f"Tormie runner controller: {error}", flush=True)
            if args.once or args.inspect:
                return 1
        if args.once or args.inspect:
            return 0
        time.sleep(20)


if __name__ == "__main__":
    raise SystemExit(main())
