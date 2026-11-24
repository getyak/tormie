"""Run the existing Tormie service/Web check on one reviewed Mac worker."""

import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import time

REPO = "getyak/tormie"
WORKFLOW = ".github/workflows/check.yml"
VARIABLE_PREFIX = "TORMIE_LOCAL_CHECK_ROUTE_PR_"
API = f"repos/{REPO}"


class GitHubError(RuntimeError):
    def __init__(self, method, endpoint, status):
        self.transient = status in (None, 408, 429, 500, 502, 503, 504)
        self.status = status
        super().__init__(f"GitHub REST {method} {endpoint} failed ("
                         + (f"HTTP {status}" if status else "connection error") + ").")


def gh(*args, allow_missing=False):
    method, endpoint = (args[2], args[3]) if args[1] == "--method" else ("GET", args[1])
    attempts = 4 if method in ("GET", "DELETE") else 1
    for attempt in range(attempts):
        try:
            result = subprocess.run(["gh", *args], text=True, capture_output=True, timeout=30)
        except subprocess.TimeoutExpired:
            failure = GitHubError(method, endpoint, None)
        else:
            if not result.returncode:
                return json.loads(result.stdout) if result.stdout.strip() else None
            match = re.search(r"HTTP ([0-9]{3})", result.stderr)
            status = int(match[1]) if match else None
            if allow_missing and status == 404:
                return None
            failure = GitHubError(method, endpoint, status)
        if not failure.transient or attempt == attempts - 1:
            raise failure
        time.sleep(2 ** attempt)


def run_state(run):
    return gh("api", f"{API}/actions/runs/{run}")


def attempt_job(run, attempt):
    response = gh("api", f"{API}/actions/runs/{run}/attempts/{attempt}/jobs", allow_missing=True)
    jobs = response["jobs"] if response else []
    if not jobs:
        return None
    if len(jobs) != 1 or jobs[0]["name"] != "check":
        raise RuntimeError("The selected workflow has changed its job layout.")
    return jobs[0]


def validate_review(args, repo, pr, run, merge):
    if repo["full_name"] != REPO or not repo["private"] or repo["fork"]:
        raise RuntimeError("The target must be the original private repository.")
    if (pr["state"] != "open" or pr["base"]["ref"] != "main"
            or any(pr[side]["repo"]["full_name"] != REPO
                   for side in ("head", "base"))
            or (pr["head"]["sha"], pr["base"]["sha"]) != (args.head, args.base)
            or pr["merge_commit_sha"] != args.workflow_sha
            or [p["sha"] for p in merge["parents"]] != [args.base, args.head]):
        raise RuntimeError("The current PR and merge parents must match the reviewed SHAs.")
    if (run["event"] != "pull_request" or run["path"] != WORKFLOW
            or run["head_repository"]["full_name"] != REPO
            or run["head_branch"] != pr["head"]["ref"] or run["head_sha"] != args.head
            or run["status"] != "completed" or run["conclusion"] != "failure"):
        raise RuntimeError("Select a failed service/Web run for the reviewed PR head.")


@contextmanager
def temporary_route(pr, key, label):
    name = f"{VARIABLE_PREFIX}{pr}"
    collection = f"{API}/actions/variables"
    endpoint = f"{collection}/{name}"
    labels = json.dumps([label], separators=(",", ":"))
    value = json.dumps({key: labels}, separators=(",", ":"))
    if gh("api", endpoint, allow_missing=True) is not None:
        raise RuntimeError("A route already owns this PR.")
    try:
        gh("api", "--method", "POST", collection, "-f", f"name={name}", "-f", f"value={value}")
        stored = gh("api", endpoint)
        if stored["value"] != value:
            raise RuntimeError("GitHub did not retain the expected PR route.")
        yield
    finally:
        current = gh("api", endpoint, allow_missing=True)
        if current and current["value"] == value:
            gh("api", "--method", "DELETE", endpoint, allow_missing=True)
            current = gh("api", endpoint, allow_missing=True)
            if current and current["value"] == value:
                raise RuntimeError(f"Could not remove the owned route {name}.")


def install_runner(root, cached_archive):
    downloads = gh("api", f"{API}/actions/runners/downloads")
    package = next(item for item in downloads if item["os"] == "osx"
                   and item["architecture"] == "arm64")
    if (not re.fullmatch(r"https://github\.com/actions/runner/releases/download/"
                         r"v[0-9.]+/actions-runner-osx-arm64-[0-9.]+\.tar\.gz",
                         package["download_url"])
            or not re.fullmatch(r"[0-9a-f]{64}", package["sha256_checksum"])):
        raise RuntimeError("GitHub did not provide a verifiable runner package.")
    archive = cached_archive or root / "runner.tar.gz"
    if cached_archive is None:
        subprocess.run(["/usr/bin/curl", "--fail", "--silent", "--show-error", "--location",
                        "--max-time", "900", "--output", str(archive), package["download_url"]],
                       check=True)
    with archive.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    if digest != package["sha256_checksum"]:
        raise RuntimeError("Official runner checksum mismatch.")
    runner = root / "runner"
    runner.mkdir()
    subprocess.run(["/usr/bin/tar", "-xzf", str(archive), "-C", str(runner)], check=True)
    if cached_archive is None:
        archive.unlink()
    return runner


def runner_environment(root, args, attempt):
    (root / "tmp").mkdir(mode=0o700)
    cache = args.cache_dir or root / "cache"
    cache.mkdir(mode=0o700, exist_ok=True)
    for path in ("node", "npm"):
        (cache / path).mkdir(mode=0o700, exist_ok=True)
    policy = root / "policy.json"
    policy.write_text(json.dumps({
        "repository": REPO, "pr": args.pr, "head": args.head, "base": args.base,
        "workflowShas": [args.workflow_sha],
        "runs": {str(args.run): {"attempt": str(attempt), "workflow": WORKFLOW}},
    }))
    guard = root / "runner_guard.py"
    shutil.copyfile((Path(__file__).resolve().parents[1] / "ci" / "runner_guard.py"), guard)
    hook = root / "pre-job.sh"
    hook.write_text(
        '#!/bin/bash\nset -eu\ntest "${GITHUB_JOB:-}" = check\n'
        'exec "$CI_POLICY_PYTHON" "$CI_POLICY_GUARD" --policy "$CI_POLICY_PATH"\n')
    hook.chmod(0o700)
    mac_home = Path.home()
    tools = mac_home / ".local" / "bin"
    browser_cache = args.browser_cache or mac_home / "Library" / "Caches" / "ms-playwright"
    return {
        "PATH": f"{tools}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
        "HOME": str(mac_home), "TMPDIR": str(root / "tmp") + "/",
        "GIT_CONFIG_GLOBAL": str(root / "gitconfig"), "npm_config_userconfig": "/dev/null",
        "TORMIE_LOCAL_CI_USE_INSTALLED_CHROMIUM": "1",
        "RUNNER_TOOL_CACHE": str(cache / "node"),
        "npm_config_cache": str(cache / "npm"),
        "npm_config_prefer_offline": "true",
        "PLAYWRIGHT_BROWSERS_PATH": str(browser_cache),
        "ACTIONS_RUNNER_HOOK_JOB_STARTED": str(hook),
        "CI_POLICY_PYTHON": sys.executable, "CI_POLICY_GUARD": str(guard),
        "CI_POLICY_PATH": str(policy),
    }


def unregister(label):
    result = gh("api", f"{API}/actions/runners?per_page=100")
    if result["total_count"] > len(result["runners"]):
        raise RuntimeError("Runner inventory exceeded one page; inspect the exact label.")
    for runner in result["runners"]:
        if runner["name"] == label:
            endpoint = f"{API}/actions/runners/{runner['id']}"
            for _ in range(12):
                try:
                    gh("api", "--method", "DELETE", endpoint, allow_missing=True)
                except GitHubError as error:
                    if error.status != 409:
                        raise
                    time.sleep(5)
                    continue
                if gh("api", endpoint, allow_missing=True) is None:
                    break
                time.sleep(5)
            else:
                raise RuntimeError(f"Could not remove runner {label}.")


def wait_for_job(run, attempt, label, process, seconds):
    deadline = time.monotonic() + seconds
    exited_at = None
    completed_at = None
    while time.monotonic() < deadline:
        try:
            state = run_state(run)
            job = attempt_job(run, attempt)
        except GitHubError as error:
            if not error.transient:
                raise
            print(f"{error} Waiting for GitHub to respond.", file=sys.stderr, flush=True)
            time.sleep(5)
            continue
        if state["run_attempt"] > attempt:
            raise RuntimeError("A different operator replaced the selected attempt.")
        if job and job["labels"] != [label]:
            raise RuntimeError("GitHub did not route the new attempt to the unique label.")
        if job and job["status"] == "completed":
            if job["runner_name"] != label or not job["runner_id"] or not job["steps"]:
                raise RuntimeError("The selected job did not execute on the registered worker.")
            if job["conclusion"] == "success" and not any(
                    step["name"] == "Verify temporary runner checkout"
                    and step["conclusion"] == "success" for step in job["steps"]):
                raise RuntimeError("Successful job lacked exact checkout verification.")
            return job
        if state["run_attempt"] == attempt and state["status"] == "completed" and not job:
            completed_at = completed_at or time.monotonic()
            if time.monotonic() - completed_at >= 15:
                raise RuntimeError("The workflow completed without creating the selected job.")
        if process.poll() is not None:
            exited_at = exited_at or time.monotonic()
            if time.monotonic() - exited_at >= 15:
                raise RuntimeError("The runner process exited before GitHub confirmed a result.")
        time.sleep(5)
    raise RuntimeError("Timed out waiting for the selected CI job.")


def verify_workflow_result(run, attempt, conclusion):
    for _ in range(12):
        state = run_state(run)
        if state["run_attempt"] != attempt:
            raise RuntimeError("The selected attempt was replaced before verification.")
        if state["status"] == "completed":
            if state["conclusion"] != conclusion:
                raise RuntimeError("The workflow disagrees with the observed job conclusion.")
            return
        time.sleep(5)
    raise RuntimeError("GitHub did not finalize the observed job's workflow.")


def stop_runner(process):
    if process is None:
        return
    try:
        process.wait(timeout=15)
    except subprocess.TimeoutExpired:
        pass
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(process.pid, sig)
        except ProcessLookupError:
            break
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            continue


def require_current_base(base):
    ref = gh("api", f"{API}/git/ref/heads/main")
    if ref["object"]["sha"] != base:
        raise RuntimeError("The live main ref changed since review; update the PR before rerunning.")


def run_check(args, artifact):
    require_current_base(args.base)
    pr = gh("api", f"{API}/pulls/{args.pr}")
    original = run_state(args.run)
    merge = gh("api", f"{API}/git/commits/{args.workflow_sha}")
    validate_review(args, gh("api", API), pr, original, merge)
    old_attempt = original["run_attempt"]
    job = attempt_job(args.run, old_attempt)
    if not job or job["runner_id"] or job["steps"]:
        raise RuntimeError("The previous attempt already executed; inspect its actual failure.")
    annotations = gh("api", f"{API}/check-runs/{job['id']}/annotations")
    if not any("Actions budget is preventing further use" in note["message"]
               for note in annotations):
        raise RuntimeError("The previous attempt has no Actions budget annotation.")

    attempt = old_attempt + 1
    label = f"tormie-pr{args.pr}-check-{secrets.token_hex(6)}"
    key = f"{args.pr}:{args.head}:{args.base}"
    print(f"Run {args.run}, attempt {attempt}, runner {label}", flush=True)
    with tempfile.TemporaryDirectory(prefix="tormie-ci-", dir=artifact) as directory:
        root = Path(directory)
        runner = install_runner(root, args.runner_archive)
        env = runner_environment(root, args, attempt)
        with (artifact / "runner.log").open("w") as log, temporary_route(args.pr, key, label):
            process = None
            triggered = False
            completed_job = False
            try:
                token = gh("api", "--method", "POST",
                           f"{API}/actions/runners/registration-token")["token"]
                subprocess.run(
                    ["./config.sh", "--unattended", "--ephemeral", "--no-default-labels",
                     "--disableupdate", "--url", f"https://github.com/{REPO}",
                     "--name", label, "--labels", label, "--work", "_work"],
                    cwd=runner, env={**env, "ACTIONS_RUNNER_INPUT_TOKEN": token},
                    stdout=log, stderr=subprocess.STDOUT, check=True, timeout=90)
                del token
                require_current_base(args.base)
                if run_state(args.run)["run_attempt"] != old_attempt:
                    raise RuntimeError("The run was retried by another operator.")
                triggered = True
                gh("api", "--method", "POST", f"{API}/actions/runs/{args.run}/rerun")
                process = subprocess.Popen(
                    [str(runner / "bin" / "Runner.Listener"), "run"], cwd=runner, env=env,
                    stdout=log, stderr=subprocess.STDOUT, start_new_session=True, umask=0o022)
                job = wait_for_job(args.run, attempt, label, process, args.timeout)
                completed_job = True
                verify_workflow_result(args.run, attempt, job["conclusion"])
                receipt = {field: job[field] for field in
                           ("id", "html_url", "runner_id", "runner_name", "conclusion")}
                receipt.update(run=args.run, attempt=attempt, head=args.head, base=args.base,
                               workflow_sha=args.workflow_sha)
                (artifact / "result.json").write_text(json.dumps(receipt, indent=2) + "\n")
                print(json.dumps(receipt), flush=True)
                return 0 if job["conclusion"] == "success" else 1
            finally:
                try:
                    if triggered and not completed_job:
                        state = run_state(args.run)
                        if state["run_attempt"] == attempt and state["status"] != "completed":
                            observed = attempt_job(args.run, attempt)
                            if observed and observed["labels"] == [label]:
                                gh("api", "--method", "POST", f"{API}/actions/runs/{args.run}/cancel")
                            else:
                                print(f"Check run {args.run} attempt {attempt} for an unfinished job.",
                                      file=sys.stderr)
                finally:
                    try:
                        stop_runner(process)
                    finally:
                        unregister(label)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pr", required=True, type=int)
    parser.add_argument("--run", required=True, type=int)
    parser.add_argument("--head", required=True)
    parser.add_argument("--base", required=True)
    parser.add_argument("--workflow-sha", required=True)
    parser.add_argument("--runner-archive", type=Path,
                        help="Reuse an official archive after verifying the current GitHub checksum.")
    parser.add_argument("--browser-cache", type=lambda path: Path(path).resolve(),
                        help="Read an existing trusted Playwright browser installation.")
    parser.add_argument("--cache-dir", type=Path,
                        help="Owner-controlled tool cache in a registered external artifact.")
    parser.add_argument("--timeout", type=int, default=2100)
    args = parser.parse_args()
    if (min(args.pr, args.run, args.timeout) < 1
            or any(not re.fullmatch(r"[0-9a-f]{40}", sha)
                   for sha in (args.head, args.base, args.workflow_sha))):
        parser.error("Use positive IDs and full lowercase commit SHAs.")
    artifact = os.environ.get("DEV_ARTIFACT_DIR")
    if (platform.system(), platform.machine()) != ("Darwin", "arm64") or not artifact:
        parser.error("Run on Apple Silicon through dev-heavy-run and dev-external-run.")
    if args.cache_dir is not None:
        managed = Path(artifact).resolve().parent
        cache = args.cache_dir.resolve()
        if not cache.is_relative_to(managed) or len(cache.relative_to(managed).parts) < 2:
            parser.error("Use a dedicated cache directory inside a registered external artifact.")
        args.cache_dir = cache
    os.umask(0o077)

    def interrupt(signum, _frame):
        raise KeyboardInterrupt(f"Received signal {signum}")

    signal.signal(signal.SIGTERM, interrupt)
    try:
        return run_check(args, Path(artifact))
    except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError) as error:
        print(f"Temporary CI failed: {error}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
