"""Check the run identity before a disposable worker starts workflow steps."""

import json
import os
from pathlib import Path

def validate(policy, event, env):
    repository = policy["repository"]
    ref = env.get("GITHUB_REF", "")
    expected = {
        "GITHUB_REPOSITORY": repository,
        "GITHUB_RUN_ID": str(policy["run"]),
        "GITHUB_RUN_ATTEMPT": str(policy["attempt"]),
        "GITHUB_JOB": policy["slot"],
        "GITHUB_EVENT_NAME": policy["event"],
        "GITHUB_WORKFLOW_REF": f"{repository}/{policy['workflow']}@{ref}",
    }
    if "workflow_sha" in policy:
        expected.update({
            "GITHUB_REF": (f"refs/pull/{policy['pr']}/merge"
                           if policy["event"] == "pull_request" else "refs/heads/main"),
            "GITHUB_SHA": policy["workflow_sha"],
            "GITHUB_WORKFLOW_SHA": policy["workflow_sha"],
        })
    if any(env.get(key) != value for key, value in expected.items()):
        raise SystemExit("Worker run identity does not match its approved job")
    if event.get("repository", {}).get("full_name") != repository:
        raise SystemExit("Worker event repository does not match")
    if policy["event"] == "pull_request":
        pr = event["pull_request"]
        valid_source = (
            ref == f"refs/pull/{pr['number']}/merge"
            and pr["head"]["sha"] == policy["head"]
            and pr["head"]["repo"]["full_name"] == repository
            and pr["base"]["repo"]["full_name"] == repository
        )
        if "base" in policy:
            verified_bases = {policy["base"], policy.get("merge_base", policy["base"])}
            valid_source = (
                valid_source and event["number"] == policy["pr"]
                and pr["base"]["ref"] == "main" and pr["base"]["sha"] in verified_bases
            )
    else:
        valid_source = env.get("GITHUB_SHA") == policy["head"]
    if not valid_source or not event["repository"].get("private"):
        raise SystemExit("Worker commit does not match its approved repository and head")


if __name__ == "__main__":
    policy = json.loads(Path("/opt/gha-task/policy.json").read_text())
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    validate(policy, event, os.environ)
    print("Worker event matches its queued GitHub job.")
