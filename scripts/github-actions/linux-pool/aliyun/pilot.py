"""Run one reviewed Linux pull request job on the isolated Aliyun worker."""

import argparse
import json
from pathlib import Path
import secrets
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pool import api, remove_runner, wait_for_job  # noqa: E402

ROUTES = {
    "roamorrow": {
        (".github/workflows/secret-scan.yml", "gitleaks"),
        (".github/workflows/ios-ci.yml", "schema-parity"),
    },
    "leafhour": {
        (".github/workflows/ci.yml", "changes"),
        (".github/workflows/ci.yml", "catalog-sources"),
        (".github/workflows/ci.yml", "ios-release-contracts"),
        (".github/workflows/ci.yml", "gate"),
    },
    "tormie": {(".github/workflows/check.yml", "check")},
}

SSH = (
    "ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
    "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=10",
    "-o", "ServerAliveCountMax=4", "aliyun-shanghai",
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", choices=ROUTES, default="roamorrow")
    parser.add_argument("--pr", required=True, type=int)
    parser.add_argument("--run", required=True, type=int)
    parser.add_argument("--attempt", required=True, type=int)
    parser.add_argument("--job", required=True, type=int)
    parser.add_argument("--head", required=True)
    parser.add_argument("--base", required=True)
    parser.add_argument("--merge", required=True)
    args = parser.parse_args()

    repo = f"getyak/{args.repo}"
    root = f"repos/{repo}"
    endpoint = f"{root}/actions/jobs/{args.job}"
    pr = api(f"{root}/pulls/{args.pr}")
    run = api(f"{root}/actions/runs/{args.run}/attempts/{args.attempt}")
    job = api(endpoint)
    parents = api(f"{root}/git/commits/{args.merge}")["parents"]
    if len(parents) != 2 or parents[1]["sha"] != args.head:
        raise RuntimeError("The approved merge does not contain the reviewed head")
    repository = run.get("head_repository") or {}
    if (pr["state"] != "open" or pr["head"]["sha"] != args.head
            or pr["base"]["sha"] != args.base or pr["merge_commit_sha"] != args.merge
            or pr["base"]["ref"] != "main" or repository.get("full_name") != repo
            or not repository.get("private") or run["event"] != "pull_request"
            or run["head_sha"] != args.head or run["run_attempt"] != args.attempt
            or job["run_id"] != args.run or job["run_attempt"] != args.attempt
            or job["status"] != "queued"
            or not any(p["number"] == args.pr and p["head"]["sha"] == args.head
                       and p["base"]["sha"] == args.base for p in run["pull_requests"])):
        raise RuntimeError("The requested GitHub job does not match the approved pull request")
    for side in ("head", "base"):
        if pr[side]["repo"]["full_name"] != repo:
            raise RuntimeError("Only private same-repository pull requests are admitted")
    prefix = f"getyak-linux-{args.run}-{args.attempt}-"
    labels = job["labels"]
    if len(labels) != 1 or not labels[0].startswith(prefix):
        raise RuntimeError("The job has no exclusive runner label")
    path = run["path"]
    slot = labels[0].removeprefix(prefix)
    if (path, slot) not in ROUTES[args.repo]:
        raise RuntimeError("The workflow job is outside the Linux allowlist")
    policy = {
        "repository": repo, "pr": args.pr, "run": args.run, "attempt": args.attempt,
        "slot": slot, "head": args.head, "base": args.base, "workflow_sha": args.merge,
        "merge_base": parents[0]["sha"],
        "event": "pull_request", "workflow": path,
    }
    return run_approved_job(args.repo, args.job, labels[0], policy)


def run_approved_job(repo, job_id, label, policy):
    repository = f"getyak/{repo}"
    root = f"repos/{repository}"
    endpoint = f"{root}/actions/jobs/{job_id}"
    current = api(endpoint)
    if current["status"] != "queued" or current["labels"] != [label]:
        raise RuntimeError("The reviewed job changed before registration")
    name = "getyak-aliyun-" + secrets.token_hex(6)
    print(f"Aliyun runner {name} for GitHub job {job_id}.", flush=True)
    token = api(f"{root}/actions/runners/registration-token", "POST")["token"]
    worker = subprocess.Popen(
        [*SSH, "/opt/getyak-ci/launch.sh", "job", repository, label, name],
        stdin=subprocess.PIPE, text=True,
    )
    try:
        worker.stdin.write(json.dumps(policy) + "\n" + token + "\n")
        worker.stdin.close()
        del token
        result = wait_for_job(endpoint, name, worker)
        if result.get("runner_name") != name or result["status"] != "completed":
            raise RuntimeError("The Aliyun worker did not execute the requested job")
        if worker.wait(timeout=35) != 0:
            raise RuntimeError("The Aliyun runner service did not end cleanly")
        print(json.dumps({key: result[key] for key in
                          ("id", "status", "conclusion", "html_url", "runner_name")}))
        return 0 if result["conclusion"] == "success" else 1
    finally:
        try:
            subprocess.run(
                [*SSH, "/opt/getyak-ci/launch.sh", "cleanup", name], check=True, timeout=50,
            )
        finally:
            if worker.poll() is None:
                worker.terminate()
                try:
                    worker.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    worker.kill()
                    worker.wait()
            remove_runner(repo, name)
            runners = api(f"{root}/actions/runners?per_page=100")["runners"]
            if any(runner["name"] == name for runner in runners):
                raise RuntimeError("The temporary GitHub runner is still registered")


if __name__ == "__main__":
    raise SystemExit(main())
