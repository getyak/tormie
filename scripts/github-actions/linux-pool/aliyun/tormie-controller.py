"""Serve Tormie CI with the Ubuntu x64 worker and a local GitHub login."""

import argparse
import signal
import subprocess
import time

from pilot import api, run_approved_job
from pool import queued

REPO = "tormie"
REPOSITORY = "getyak/tormie"
ROOT = f"repos/{REPOSITORY}"
WORKFLOW = ".github/workflows/check.yml"


def approve(job):
    label = f"getyak-linux-{job.run}-{job.attempt}-check"
    if job.event != "push" or job.workflow != WORKFLOW or job.label != label:
        return None
    if api(f"{ROOT}/git/ref/heads/main")["object"]["sha"] != job.head:
        return None
    return {
        "repository": REPOSITORY, "run": job.run, "attempt": job.attempt,
        "slot": "check", "head": job.head, "event": "push", "workflow": WORKFLOW,
        "workflow_sha": job.head,
    }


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
