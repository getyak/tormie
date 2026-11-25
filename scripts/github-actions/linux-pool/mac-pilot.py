"""Run an exact Leafhour native-ios job on the managed Mac."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import pwd
import re
import secrets
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from run_temporary_check import GitHubError, gh, stop_runner

REPOSITORY = "getyak/leafhour"
REPO = f"repos/{REPOSITORY}"
WORKFLOW = ".github/workflows/ci.yml"
MANAGED = Path("/Volumes/DataSSD/BuildArtifacts/managed")
NATIVE_STEP = "Run native checks on the managed Primary iPhone"
ANDROID_WORKFLOW = ".github/workflows/platform-typography.yml"
ANDROID_JOB = "actual-android-api34"
ANDROID_STEP = "Observe actual anonymous product typography in task-owned stock Chrome on the AVD"
OUTPUTS = (
    "leafhour-core.log", "leafhour-ios.log", "leafhour-share.log",
    "leafhour-share.xcresult", "leafhour-narration.log", "leafhour-narration.xcresult",
)


def read(endpoint, allow_missing=False):
    return gh("api", f"{REPO}/{endpoint}", allow_missing=allow_missing)


def job_contract(args):
    if getattr(args, "android_sdk_artifact", None) is not None:
        return ANDROID_WORKFLOW, ANDROID_JOB, ANDROID_STEP, "GETYAK_MAC_ANDROID_CI", ("typography-android",)
    return WORKFLOW, "native-ios", NATIVE_STEP, "GETYAK_MAC_CI", OUTPUTS


def approved_job(args, label):
    repository = gh("api", REPO)
    if (repository["full_name"] != REPOSITORY or repository["private"] is not True
            or repository["fork"]):
        raise RuntimeError("The original private Leafhour repository is required.")
    workflow, slot, _, variable, _ = job_contract(args)
    route = read(f"actions/variables/{variable}")
    route_value = args.head if args.pr is not None else "enabled"
    if route["value"] != route_value:
        raise RuntimeError("The repository's native route does not match the selected job.")
    if read("git/ref/heads/main")["object"]["sha"] != args.base:
        raise RuntimeError("The live main ref differs from the reviewed base.")

    run = read(f"actions/runs/{args.run}")
    source = run.get("head_repository") or {}
    if (run["id"] != args.run or run["run_attempt"] != args.attempt
            or run["path"] != workflow or run["head_sha"] != args.head
            or source.get("full_name") != REPOSITORY or source.get("private") is not True):
        raise RuntimeError("The selected run does not match the reviewed source and attempt.")
    if args.pr is None:
        if (slot != "native-ios" or run["event"] != "push" or run["head_branch"] != "main"
                or args.head != args.base or args.workflow_sha != args.head):
            raise RuntimeError("The runner can only execute the current main push.")
    else:
        approve_pull_request(args, run)

    job = read(f"actions/jobs/{args.job}")
    if (job["id"] != args.job or job["run_id"] != args.run or job["run_attempt"] != args.attempt
            or job["name"] != slot or job["head_sha"] != args.head
            or job["status"] != "queued" or job["labels"] != [label] or job.get("runner_id")):
        raise RuntimeError("The selected native job is not queued with exactly the expected label.")


def approve_pull_request(args, run):
    pr = read(f"pulls/{args.pr}")
    merge = read(f"git/commits/{args.workflow_sha}")
    if (pr["state"] != "open" or pr["base"]["ref"] != "main"
            or pr["merge_commit_sha"] != args.workflow_sha
            or [parent["sha"] for parent in merge["parents"]] != [args.base, args.head]
            or any(pr[side]["repo"]["full_name"] != REPOSITORY
                   or pr[side]["sha"] != getattr(args, side) for side in ("head", "base"))):
        raise RuntimeError("The current PR and merge parents must match the reviewed SHAs.")

    if (run["event"] != "pull_request" or run["head_branch"] != pr["head"]["ref"]
            or args.pr not in {p["number"] for p in run["pull_requests"]}):
        raise RuntimeError("The workflow run must belong to the reviewed PR and attempt.")


def host_context():
    if (platform.system(), platform.machine()) != ("Darwin", "arm64") or os.getuid() == 0:
        raise RuntimeError("Run as the Mac login user on an Apple Silicon host.")
    home = Path(pwd.getpwuid(os.getuid()).pw_dir)
    tools = home / ".local/bin"
    owner = json.loads(subprocess.check_output([tools / "dev-heavy-run", "status"], timeout=10))
    if (not owner["active"] or not owner["owner"]
            or (owner["owner"]["project"], owner["owner"]["kind"]) != ("leafhour", "ci")):
        raise RuntimeError("Acquire the Leafhour CI slot via dev-heavy-run first.")

    parent = os.getppid()
    while parent > 1 and parent != owner["owner"]["pid"]:
        parent = int(subprocess.check_output(["/bin/ps", "-p", str(parent), "-o", "ppid="],
                                             timeout=5).strip())
    if parent != owner["owner"]["pid"]:
        raise RuntimeError("The active Leafhour CI slot belongs to another task.")

    subprocess.run([sys.executable, tools / "dev-private-store", "check"],
                   check=True, stdout=subprocess.DEVNULL, timeout=20)
    configured = Path(os.environ["DEV_ARTIFACT_DIR"])
    artifact = configured.resolve(strict=True)
    registry = home / ".local/state/dev-storage-guard/artifacts.list"
    if (artifact != configured or artifact.parent != MANAGED or not artifact.name.startswith("ai-test-")
            or not artifact.is_dir() or artifact.stat().st_dev != MANAGED.stat().st_dev
            or str(artifact) not in registry.read_text().splitlines()):
        raise RuntimeError("DEV_ARTIFACT_DIR must be a live registered external artifact.")
    return home, artifact


def install_runner(root, supplied):
    package = next(item for item in read("actions/runners/downloads")
                   if item["os"] == "osx" and item["architecture"] == "arm64")
    expected = package["sha256_checksum"]
    if not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise RuntimeError("GitHub did not supply a valid Mac runner checksum.")
    archive = root / "runner.tar.gz"
    shutil.copyfile(supplied, archive)
    with archive.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != expected:
            raise RuntimeError("The supplied archive differs from the current official Mac runner.")
    runner = root / "runner"
    runner.mkdir()
    subprocess.run(["/usr/bin/tar", "-xzf", archive, "-C", runner], check=True, timeout=120)
    archive.unlink()
    return runner


def runner_environment(root, args, home, artifact):
    for name in ("tmp", "node", "npm"):
        (root / name).mkdir(mode=0o700)
    policy = root / "policy.json"
    workflow, slot, _, _, outputs = job_contract(args)
    policy_fields = ("pr", "head", "base", "workflow_sha", "run", "attempt", "job")
    policy.write_text(json.dumps({
        **{key: getattr(args, key) for key in policy_fields}, "outputs": outputs,
        "workflow": workflow, "slot": slot,
    }))
    guard = root / "mac-pre-job.py"
    shutil.copyfile(Path(__file__).resolve().with_name(guard.name), guard)
    launch = root / "pre-job.sh"
    complete = root / "completed-job.sh"
    verify = [sys.executable, str(guard), str(policy)]
    for script, command in ((launch, verify), (complete, [*verify, "--preserve"])):
        script.write_text("#!/bin/bash\nexec " + shlex.join(command) + "\n")
        script.chmod(0o700)
    gitconfig = root / "gitconfig"
    gitconfig.touch(mode=0o600)
    env = {
        "PATH": f"{home / '.local/bin'}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
        "HOME": str(home),
        "TMPDIR": str(root / "tmp") + "/",
        "DEV_ARTIFACT_DIR": str(artifact),
        "GIT_CONFIG_GLOBAL": str(gitconfig),
        "npm_config_userconfig": "/dev/null",
        "RUNNER_TOOL_CACHE": str(root / "node"),
        "npm_config_cache": str(root / "npm"),
        "ACTIONS_RUNNER_HOOK_JOB_STARTED": str(launch),
        "ACTIONS_RUNNER_HOOK_JOB_COMPLETED": str(complete),
    }
    if slot == ANDROID_JOB:
        sdk_root = args.android_sdk_artifact.resolve(strict=True)
        registry = home / ".local/state/dev-storage-guard/artifacts.list"
        if (sdk_root != args.android_sdk_artifact.absolute() or sdk_root.parent != MANAGED
                or not sdk_root.name.startswith("ai-test-GET-419-android-mac-probe.")
                or str(sdk_root) not in registry.read_text().splitlines()):
            raise RuntimeError("The Android SDK must be in the verified task-owned artifact.")
        sdk = sdk_root / "sdk"
        if not (sdk / "emulator/emulator").is_file() or not (sdk / "platform-tools/adb").is_file():
            raise RuntimeError("The approved Android SDK is incomplete.")
        isolated_home = root / "home"
        isolated_home.mkdir(mode=0o700)
        env.update(HOME=str(isolated_home), ANDROID_HOME=str(sdk), ANDROID_SDK_ROOT=str(sdk),
                   ADB_SERVER_SOCKET="tcp:127.0.0.1:15037", ANDROID_ADB_SERVER_PORT="15037",
                   ADB_USB="0", ADB_MDNS_AUTO_CONNECT="0", ADB_LOCAL_TRANSPORT_MAX_PORT="5553")
        if args.android_checkout is not None:
            source = args.android_checkout.resolve(strict=True)
            mirror = root / "source.git"
            git = ("/usr/bin/git",)
            subprocess.run([*git, "init", "--bare", str(mirror)], env=env, check=True,
                           stdout=subprocess.DEVNULL, timeout=30)
            subprocess.run([*git, "-C", str(mirror), "fetch", "--depth=1", "--no-tags",
                            source.as_uri(), f"{args.head}:refs/heads/approved"],
                           env=env, check=True, timeout=180)
            subprocess.run([*git, "-C", str(mirror), "fsck", "--connectivity-only"],
                           env=env, check=True, timeout=100)
            env.update(GIT_CONFIG_COUNT="2", GIT_CONFIG_KEY_0=f"url.{mirror.as_uri()}.insteadOf",
                       GIT_CONFIG_VALUE_0=f"https://github.com/{REPOSITORY}",
                       GIT_CONFIG_KEY_1="protocol.file.allow", GIT_CONFIG_VALUE_1="always")
    return env


def start_android_server(env, artifact):
    binary = Path(env["ANDROID_HOME"]) / "platform-tools/adb"
    endpoint = ("-iTCP:15037", "-sTCP:LISTEN")
    lsof = ("/usr/sbin/lsof", "-nPt")
    current = subprocess.run([*lsof, *endpoint], capture_output=True, text=True, timeout=5)
    if current.returncode != 1 or current.stdout.strip() or current.stderr.strip():
        raise RuntimeError("The task-owned ADB port must be free before registration.")
    with (artifact / "android-adb.log").open("x") as log:
        process = subprocess.Popen([
            str(binary), "-L", "tcp:15037", "--one-device", "getyak-ci-no-usb",
            "server", "nodaemon",
        ], env=env, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    try:
        for _ in range(40):
            if process.poll() is not None:
                break
            owned = subprocess.run([*lsof, "-a", "-p", str(process.pid), *endpoint],
                                   capture_output=True, text=True, timeout=5)
            if owned.returncode == 0 and owned.stdout.split() == [str(process.pid)]:
                sockets = subprocess.run([
                    "/usr/sbin/lsof", "-nP", "-a", "-p", str(process.pid), *endpoint, "-Fn",
                ], capture_output=True, text=True, check=True, timeout=5)
                addresses = [line[1:] for line in sockets.stdout.splitlines() if line.startswith("n")]
                if not addresses or any(address not in {"127.0.0.1:15037", "[::1]:15037"}
                                        for address in addresses):
                    raise RuntimeError("The task-owned ADB server must listen only on loopback.")
                env["GETYAK_ANDROID_ADB_PID"] = str(process.pid)
                return process
            time.sleep(0.25)
        raise RuntimeError("The task-owned Android ADB server did not bind its port.")
    except BaseException:
        stop_runner(process)
        raise


def remove_runner(name):
    endpoint = "actions/runners?per_page=100"
    for _ in range(12):
        inventory = read(endpoint)
        if inventory["total_count"] > len(inventory["runners"]):
            raise RuntimeError(f"Inspect the exact runner {name}; runner inventory spans multiple pages.")
        worker = next((r for r in inventory["runners"] if r["name"] == name), None)
        if worker is None:
            return
        target = f"actions/runners/{worker['id']}"
        try:
            gh("api", "--method", "DELETE", f"{REPO}/{target}", allow_missing=True)
        except GitHubError as error:
            if error.status != 409:
                raise
        if read(target, allow_missing=True) is None:
            return
        time.sleep(5)
    raise RuntimeError(f"GitHub still lists the task-owned runner {name}.")


def wait_for_job(args, name, label, process):
    start = time.monotonic()
    listener_exit = None
    while time.monotonic() - start < args.timeout:
        try:
            job = read(f"actions/jobs/{args.job}")
        except GitHubError as error:
            if not error.transient:
                raise
            print(f"{error} Waiting for GitHub.", file=sys.stderr, flush=True)
        else:
            selected_runner = job.get("runner_name")
            if (job["run_id"] != args.run or job["run_attempt"] != args.attempt or job["labels"] != [label]
                    or (selected_runner and selected_runner != name)):
                raise RuntimeError("The original GitHub job changed or was accepted by another runner.")
            if job["status"] == "completed":
                if selected_runner != name or not job["runner_id"] or not job["steps"]:
                    raise RuntimeError("The selected job completed without this worker.")
                if job["conclusion"] == "success" and not any(
                        step["name"] == job_contract(args)[2] and step["conclusion"] == "success"
                        for step in job["steps"]):
                    raise RuntimeError("The job did not run the managed native check.")
                return job
            if not selected_runner and time.monotonic() - start > 120:
                raise RuntimeError("The worker did not receive the selected job within 120 seconds.")
        if process.poll() is not None:
            listener_exit = listener_exit or time.monotonic()
            if time.monotonic() - listener_exit > 15:
                raise RuntimeError("The worker exited before GitHub confirmed a job result.")
        time.sleep(5)
    raise RuntimeError("Timed out waiting for the selected native job.")


def preserve_evidence(runner, artifact, outputs):
    temporary = runner / "_work/_temp"
    evidence = artifact / "native-evidence"
    evidence.mkdir(mode=0o700, exist_ok=True)
    for name in outputs:
        item = temporary / name
        if item.exists() and not item.is_symlink():
            item.rename(evidence / name)


def execute(args, home, artifact):
    _, slot, _, _, outputs = job_contract(args)
    label = f"getyak-mac-{args.run}-{args.attempt}-{slot}"
    approved_job(args, label)
    name = f"leafhour-native-{args.run}-{secrets.token_hex(4)}"
    print(f"Job {args.job}, run {args.run}/{args.attempt}, runner {name}", flush=True)
    with tempfile.TemporaryDirectory(prefix="leafhour-mac-", dir=artifact) as directory:
        root = Path(directory)
        runner = install_runner(root, args.runner_archive)
        env = runner_environment(root, args, home, artifact)
        process = None
        adb = None
        try:
            approved_job(args, label)
            if slot == ANDROID_JOB:
                adb = start_android_server(env, artifact)
            with (artifact / "mac-listener.log").open("x") as log:
                token = gh("api", "--method", "POST", f"{REPO}/actions/runners/registration-token")["token"]
                subprocess.run([
                    "./config.sh", "--unattended", "--ephemeral", "--no-default-labels", "--disableupdate",
                    "--url", f"https://github.com/{REPOSITORY}", "--name", name, "--labels", label,
                    "--work", "_work",
                ], cwd=runner, env={**env, "ACTIONS_RUNNER_INPUT_TOKEN": token}, stdout=log,
                    stderr=subprocess.STDOUT, check=True, timeout=90)
                del token
                process = subprocess.Popen([str(runner / "bin/Runner.Listener"), "run"], cwd=runner,
                                           env=env, stdout=log, stderr=subprocess.STDOUT,
                                           start_new_session=True, umask=0o022)
                job = wait_for_job(args, name, label, process)
            evidence = artifact / "native-evidence"
            if job["conclusion"] == "success":
                for output in outputs:
                    path = evidence / output
                    if path.suffix == ".xcresult":
                        path /= "Info.plist"
                    if slot == ANDROID_JOB:
                        path /= "receipt.json"
                    if not path.is_file() or path.resolve() != path or not path.stat().st_size:
                        raise RuntimeError(f"The native success receipt is missing {output}.")
            receipt = {key: job[key] for key in
                       ("id", "run_id", "run_attempt", "head_sha", "status",
                        "conclusion", "html_url", "runner_id", "runner_name")}
            receipt.update(base=args.base, workflow_sha=args.workflow_sha,
                           evidence=str(evidence),
                           steps=[{"name": s["name"], "conclusion": s["conclusion"]} for s in job["steps"]])
            (artifact / "mac-result.json").write_text(json.dumps(receipt, indent=2) + "\n")
            print(json.dumps({key: receipt[key] for key in ("id", "html_url", "conclusion")}), flush=True)
            return 0 if job["conclusion"] == "success" else 1
        finally:
            try:
                stop_runner(process)
            finally:
                try:
                    stop_runner(adb)
                finally:
                    try:
                        preserve_evidence(runner, artifact, outputs)
                    finally:
                        remove_runner(name)


def main():
    parser = argparse.ArgumentParser(description=__doc__, epilog=(
        "Run inside dev-heavy-run run --project leafhour --kind ci --task GET-419-leafhour-native -- "
        "dev-external-run GET-419-leafhour-native -- python3 /path/to/mac-pilot.py ... . "
        "Set an exact reviewed SHA route for a PR or use the enabled route for the current main push."))
    parser.add_argument("--pr", type=int, help="Reviewed PR number. Omit only for a current main push.")
    for name in ("run", "attempt", "job"):
        parser.add_argument(f"--{name}", required=True, type=int)
    for name in ("head", "base", "workflow-sha"):
        parser.add_argument(f"--{name}", required=True)
    parser.add_argument("--runner-archive", required=True, type=Path)
    parser.add_argument("--android-sdk-artifact", type=Path)
    parser.add_argument("--android-checkout", type=Path,
                        help="Stage only the reviewed PR head from this local Git checkout.")
    parser.add_argument("--timeout", type=int, default=2850)
    args = parser.parse_args()
    if ((args.pr is not None and args.pr < 1)
            or (args.android_sdk_artifact is not None and args.pr is None)
            or (args.android_checkout is not None and args.android_sdk_artifact is None)
            or min(args.run, args.attempt, args.job, args.timeout) < 1
            or any(not re.fullmatch(r"[0-9a-f]{40}", sha)
                   for sha in (args.head, args.base, args.workflow_sha))):
        parser.error("Use positive IDs and full lowercase SHAs.")
    os.umask(0o077)

    def interrupt(signum, _frame):
        raise KeyboardInterrupt(f"Received signal {signum}")

    signal.signal(signal.SIGTERM, interrupt)
    try:
        return execute(args, *host_context())
    except (OSError, RuntimeError, ValueError, KeyError, StopIteration, subprocess.SubprocessError) as error:
        print(f"Native pilot failed: {error}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
