"""Verify the selected Leafhour native job before checkout on the shared Mac."""

import json
import os
from pathlib import Path
import sys


def verify(policy, env, event):
    repository = "getyak/leafhour"
    workflow = policy.get("workflow", ".github/workflows/ci.yml")
    slot = policy.get("slot", "native-ios")
    pr = policy["pr"]
    if ((workflow, slot) not in {
            (".github/workflows/ci.yml", "native-ios"),
            (".github/workflows/platform-typography.yml", "actual-android-api34"),
        } or (slot == "actual-android-api34" and pr is None)):
        raise ValueError("The selected workflow is outside the managed Mac routes.")
    ref = f"refs/pull/{pr}/merge" if pr is not None else "refs/heads/main"
    expected = {
        "GITHUB_REPOSITORY": repository,
        "GITHUB_WORKFLOW_REF": f"{repository}/{workflow}@{ref}",
        "GITHUB_WORKFLOW_SHA": policy["workflow_sha"],
        "GITHUB_SHA": policy["workflow_sha"],
        "GITHUB_REF": ref,
        "GITHUB_RUN_ID": str(policy["run"]),
        "GITHUB_RUN_ATTEMPT": str(policy["attempt"]),
        "GITHUB_JOB": slot,
        "GITHUB_EVENT_NAME": "pull_request" if pr is not None else "push",
    }
    if any(env.get(key) != value for key, value in expected.items()):
        raise ValueError("GitHub context differs from the approved native job.")

    repo = event["repository"]
    if repo["full_name"] != repository or repo["private"] is not True or repo["fork"]:
        raise ValueError("GitHub event must belong to the private Leafhour repository.")
    if pr is None:
        if (event["ref"] != ref or event["after"] != policy["head"]
                or policy["head"] != policy["workflow_sha"] or policy["base"] != policy["head"]):
            raise ValueError("GitHub push event differs from the approved main commit.")
        return

    pull = event["pull_request"]
    if (event["number"] != pr or pull["number"] != pr
            or pull["base"]["ref"] != "main"
            or pull["head"]["sha"] != policy["head"] or pull["base"]["sha"] != policy["base"]
            or any(pull[side]["repo"]["full_name"] != repository for side in ("head", "base"))):
        raise ValueError("GitHub pull request event differs from the approved source.")


def preserve(policy, scratch, artifact):
    if not scratch.is_dir() or not scratch.is_relative_to(artifact) or scratch == artifact:
        raise ValueError("The native result directory is outside the approved external artifact.")
    evidence = artifact / "native-evidence"
    evidence.mkdir(mode=0o700, exist_ok=True)
    for name in policy["outputs"]:
        source = scratch / name
        if source.exists() and not source.is_symlink():
            source.rename(evidence / name)


if __name__ == "__main__":
    try:
        policy_path = Path(sys.argv[1])
        policy = json.loads(policy_path.read_text())
        event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
        verify(policy, os.environ, event)
        if sys.argv[2:] == ["--preserve"]:
            preserve(policy, Path(os.environ["RUNNER_TEMP"]).resolve(strict=True), policy_path.parent.parent)
            print("Preserved the available managed native evidence before runner cleanup.")
        else:
            print(f"Approved Leafhour native job {policy['job']} context matched before checkout.")
    except (OSError, KeyError, ValueError):
        sys.exit("Native worker rejected a job outside its approved GitHub context.")
