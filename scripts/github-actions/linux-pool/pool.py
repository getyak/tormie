"""Run approved Actions jobs in disposable Linux VMs without host mounts."""

import argparse
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tarfile
import tempfile
import time

REPOS = {
    "tormie": ("arm64", {"check.yml": {"check"}}),
    "leafhour": ("x64", {"ci.yml": {
        "changes", "catalog-sources", "test", "ios-release-contracts", "gate",
    }}),
    "roamorrow": ("arm64", {
        "ci.yml": {"build", "go-security", "nearby-postgis"},
        "ios-ci.yml": {"schema-parity"},
        "secret-scan.yml": {"gitleaks"},
    }),
}
GUEST_DIR = "/opt/gha-task"
GUEST_IMAGE = "getyak-ci-amd64:ubuntu24"
MAX_LEAFHOUR_COPY_EVIDENCE = 64 * 1024 * 1024
LEAFHOUR_COPY_EVIDENCE = (
    "build/copy/lint-report.json", "build/copy/manifest.json",
    ".reader-runtime/manifest.json", "docs/copy/copy-inventory.csv",
    "docs/copy/copy-candidates.csv",
)
LEAFHOUR_COPY_BASE = "43187d0ecaa63aa6575700677744c7cf4b3d099e"
IGNORE_GUEST_PORTS = {"guestIP": "0.0.0.0", "guestIPMustBeZero": False,
                      "proto": "any", "ignore": True}


@dataclass(frozen=True)
class Job:
    repo: str
    run: int
    attempt: int
    job: int
    label: str
    created: str
    workflow: str
    head: str
    event: str


def api(endpoint, method="GET", missing=False):
    for attempt in range(4 if method == "GET" else 1):
        result = subprocess.run(
            ["gh", "api", "--method", method, endpoint], capture_output=True, text=True,
            timeout=35)
        if result.returncode == 0:
            return json.loads(result.stdout) if result.stdout.strip() else None
        if missing and "HTTP 404" in result.stderr:
            return None
        if method == "GET" and attempt < 3:
            time.sleep(2 ** attempt)
    raise RuntimeError(f"GitHub {method} failed for {endpoint}")


def choose_job(repo, run, jobs, workflows):
    head_repository = run.get("head_repository") or {}
    if head_repository.get("full_name") != f"getyak/{repo}" or not head_repository.get("private"):
        return None
    if run["event"] == "push" and run["head_branch"] != "main":
        return None
    if run["event"] not in ("pull_request", "push", "workflow_dispatch"):
        return None
    path = run["path"]
    if not path.startswith(".github/workflows/"):
        return None
    slots = workflows.get(path.removeprefix(".github/workflows/"), set())
    prefix = f"getyak-linux-{run['id']}-{run['run_attempt']}-"
    accepted = {prefix + slot for slot in slots}
    for job in jobs:
        if (job["status"] == "queued" and len(job["labels"]) == 1
                and job["labels"][0] in accepted):
            return Job(repo, run["id"], run["run_attempt"], job["id"], job["labels"][0],
                       job["created_at"], path, run["head_sha"], run["event"])
    return None


def queued(repo):
    root = f"repos/getyak/{repo}"
    workflows = REPOS[repo][1]
    for status in ("queued", "in_progress"):
        response = api(f"{root}/actions/runs?status={status}&per_page=35")
        for run in response["workflow_runs"]:
            if run["path"] not in {f".github/workflows/{file}" for file in workflows}:
                continue
            jobs = api(f"{root}/actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs",
                       missing=True)
            if jobs:
                job = choose_job(repo, run, jobs["jobs"], workflows)
                if job:
                    yield job


def command(*args, timeout=180, capture=False, **kwargs):
    return subprocess.run(args, check=True, timeout=timeout,
                          text=True, capture_output=capture, **kwargs)


def lima_env(pool, alias):
    if alias.resolve(strict=True) != (pool / "l").resolve(strict=True):
        raise RuntimeError("Lima alias points outside its registered state directory")
    host_env = {key: value for key, value in os.environ.items()
                if key.lower() not in {"http_proxy", "https_proxy", "all_proxy", "no_proxy"}}
    return {**host_env, "LIMA_HOME": str(alias), "XDG_CACHE_HOME": str(pool / "cache"),
            "TMPDIR": str(pool / "t"),
            "PATH": f"{pool / 'tools/lima/bin'}:{os.environ['PATH']}"}


def archive(pool, arch):
    releases = json.loads((pool / "packages" / "releases.json").read_text())
    release = next(p for p in releases if p["architecture"] == arch and p["os"] == "linux")
    file = pool / "packages" / release["filename"]
    with file.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != release["sha256_checksum"]:
            raise RuntimeError("Linux runner package checksum mismatch")
    return file


def remove_runner(repo, name):
    runners = api(f"repos/getyak/{repo}/actions/runners?per_page=100")["runners"]
    for runner in runners:
        if runner["name"] == name and not runner["busy"]:
            api(f"repos/getyak/{repo}/actions/runners/{runner['id']}", "DELETE", missing=True)


def wait_for_job(endpoint, name, worker):
    start = time.monotonic()
    unaffiliated_until = start + 150
    while time.monotonic() < start + 2700:
        try:
            current = api(endpoint)
        except (RuntimeError, subprocess.TimeoutExpired):
            time.sleep(5)
            continue
        if current["status"] == "completed":
            return current
        actual_runner = current.get("runner_name")
        if actual_runner and actual_runner != name:
            raise RuntimeError("The selected job was assigned to a different runner")
        if not actual_runner and time.monotonic() >= unaffiliated_until:
            raise RuntimeError("GitHub did not assign the selected job within 150 seconds")
        if worker.poll() not in (None, 0):
            raise RuntimeError("Runner process stopped before job completion")
        time.sleep(8)
    raise RuntimeError("Timed out waiting for GitHub job completion")


def verify_vm_config(env, alias, instance):
    cfg = alias / instance / "lima.yaml"
    settings = command("limactl", "template", "yq", str(cfg),
                       '(.mounts // [] | length) == 0 and (.ssh.forwardAgent != true) '
                       'and (.networkOpts.hostLoopback == false) '
                       'and ((.portForwards | length) == 1) '
                       'and (.portForwards[0].ignore == true) '
                       'and (.portForwards[0].guestIP == "0.0.0.0") '
                       'and (.portForwards[0].guestIPMustBeZero == false) '
                       'and (.portForwards[0].proto == "any")',
                       capture=True, env=env)
    if settings.stdout.strip() != "true":
        raise RuntimeError("Runner VM host mounts, loopback, SSH agent and port forwarding must be disabled")


def remove_instance(env, alias, instance):
    if not (alias / instance / "lima.yaml").is_file():
        return
    try:
        command("limactl", "stop", instance, env=env, timeout=75)
    finally:
        command("limactl", "delete", "--force", instance, env=env, timeout=90)


def preserve_leafhour_copy_evidence(shell, env, name, require_complete):
    private_store = Path.home() / ".local" / "bin" / "dev-private-store"
    command(sys.executable, str(private_store), "check", capture=True)
    destination = (
        Path("/Volumes/AgentColdStore/Evidence/TaskRuns")
        / "GET-419-leafhour-copy" / name
    )
    destination.mkdir(mode=0o700, parents=True)
    archive = destination / "copy-guardrails.tar"
    gather = """
import sys
import tarfile
from pathlib import Path

root = Path(sys.argv[1])
if not root.is_dir() or root.resolve() != root:
    raise SystemExit("Leafhour evidence workspace is unavailable")
files = []
for relative in sys.argv[3:]:
    source = root / relative
    if source.is_file() and source.resolve() == source:
        files.append(source)
if sum(source.stat().st_size for source in files) > int(sys.argv[2]):
    raise SystemExit("Leafhour copy diagnostics exceed the evidence transfer limit")
with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as output:
    for source in files:
        output.add(source, arcname=str(source.relative_to(root)), recursive=False)
"""
    partial = archive.with_suffix(".tar.part")
    try:
        with partial.open("wb") as output:
            subprocess.run(
                [*shell, "sudo", "-n", "python3", "-c", gather,
                 f"{GUEST_DIR}/runner/_work/leafhour/leafhour",
                 str(MAX_LEAFHOUR_COPY_EVIDENCE), *LEAFHOUR_COPY_EVIDENCE],
                env=env, stdout=output, check=True, timeout=60,
            )
        if partial.stat().st_size > MAX_LEAFHOUR_COPY_EVIDENCE + 64 * 1024:
            raise RuntimeError("Leafhour copy evidence transfer exceeded the archive limit")
        with tarfile.open(partial) as saved:
            members = saved.getmembers()
            if any(member.name not in LEAFHOUR_COPY_EVIDENCE or not member.isfile()
                   for member in members):
                raise RuntimeError("Unexpected Leafhour evidence member")
            present = {member.name for member in members if member.size > 0}
            if require_complete and present != set(LEAFHOUR_COPY_EVIDENCE):
                raise RuntimeError("A successful Leafhour job did not preserve every copy diagnostic")
        if not members:
            print("The Leafhour run did not produce copy diagnostics.", flush=True)
            return None
        partial.replace(archive)
        return archive
    finally:
        partial.unlink(missing_ok=True)



def approved_leafhour_mirror(job, checkout):
    if (job.repo != "leafhour" or job.event != "pull_request"
            or job.workflow != ".github/workflows/ci.yml"
            or job.label != f"getyak-linux-{job.run}-{job.attempt}-test"):
        raise RuntimeError("The source mirror is only for the reviewed Leafhour Web job")
    source, number, merge = checkout
    if not number.isdecimal() or not re.fullmatch(r"[0-9a-f]{40}", merge):
        raise RuntimeError("Provide a pull request number and a full merge SHA")
    root = "repos/getyak/leafhour"
    pr = api(f"{root}/pulls/{number}")
    live = api(f"{root}/git/ref/heads/main")["object"]["sha"]
    run = api(f"{root}/actions/runs/{job.run}/attempts/{job.attempt}")
    if (pr["state"] != "open" or pr["base"]["ref"] != "main"
            or pr["base"]["sha"] != live or pr["head"]["sha"] != job.head
            or pr["merge_commit_sha"] != merge
            or any(pr[side]["repo"]["full_name"] != "getyak/leafhour" for side in ("head", "base"))
            or run["event"] != job.event or run["path"] != job.workflow
            or run["head_sha"] != job.head or run["run_attempt"] != job.attempt
            or not any(str(item["number"]) == number for item in run["pull_requests"])):
        raise RuntimeError("The reviewed PR or its GitHub job changed")
    parents = api(f"{root}/git/commits/{merge}")["parents"]
    if [parent["sha"] for parent in parents] != [live, job.head]:
        raise RuntimeError("The GitHub merge does not contain the exact reviewed parents")
    return Path(source).resolve(strict=True), {"pr": int(number), "base": live, "workflow_sha": merge}


def stage_leafhour_mirror(source, merge, shell, env, instance, artifact):
    with tempfile.TemporaryDirectory(prefix="source-", dir=artifact) as temporary:
        mirror = Path(temporary) / "source.git"
        command("git", "init", "--bare", str(mirror), capture=True)
        command("git", "-C", str(mirror), "fetch", "--depth=1", "--no-tags",
                source.as_uri(), f"{merge}:refs/heads/ci", f"{LEAFHOUR_COPY_BASE}:refs/heads/copy-base",
                timeout=300, capture=True)
        command("git", "-C", str(mirror), "fsck", "--connectivity-only", timeout=120, capture=True)
        command("limactl", "copy", "-r", str(mirror), f"{instance}:{GUEST_DIR}/source.git",
                env=env, timeout=240)
    command(*shell, "git", "-C", f"{GUEST_DIR}/source.git", "fsck", "--connectivity-only",
            env=env, timeout=120)


def serve(job, pool, alias, base, checkout=None):
    env = lima_env(pool, alias)
    private_store = Path.home() / ".local" / "bin" / "dev-private-store"
    command(sys.executable, str(private_store), "check", capture=True)
    name = "getyak-linux-" + secrets.token_hex(6)
    instance = "j" + name[-9:]
    repo_path = f"repos/getyak/{job.repo}"
    endpoint = f"{repo_path}/actions/jobs/{job.job}"
    current = api(endpoint)
    if current["status"] != "queued" or current["labels"] != [job.label]:
        raise RuntimeError("The reviewed queue entry changed before VM boot")
    package = archive(pool, REPOS[job.repo][0])
    preserve_copy = job.repo == "leafhour" and job.label.endswith("-test")
    scripts = Path(__file__).resolve().parent
    log_dir = pool / "runs" / name
    log_dir.mkdir(mode=0o700, parents=True)
    source, source_policy = approved_leafhour_mirror(job, checkout) if checkout else (None, {})
    try:
        command("limactl", "clone", "--yes", "--mount-none", "--set",
                f".portForwards = {json.dumps([IGNORE_GUEST_PORTS])}", base, instance,
                env=env, timeout=300)
        verify_vm_config(env, alias, instance)
        command("limactl", "start", "--yes", "--timeout", "5m", instance,
                env=env, timeout=360)
        shell = ("limactl", "shell", "--workdir", "/tmp", instance, "--")
        if job.repo == "roamorrow" and job.label.endswith(("-go-security", "-nearby-postgis")):
            # The disposable guest can fetch the existing pinned Docker Hub
            # manifests through Google's public cache when the origin drops TLS.
            command(*shell, "sudo", "bash", "-ec", r'''
                config=/etc/docker/daemon.json
                test -f "$config" || printf '{}\n' > "$config"
                jq '."registry-mirrors" = (["https://mirror.gcr.io"] +
                    ((."registry-mirrors" // []) | map(select(. != "https://mirror.gcr.io"))))' \
                    "$config" > "$config.getyak-ci"
                dockerd --validate --config-file "$config.getyak-ci"
                mv -T "$config.getyak-ci" "$config"
                systemctl restart docker
                docker info --format '{{json .RegistryConfig.Mirrors}}' |
                    jq -e '.[0] | rtrimstr("/") == "https://mirror.gcr.io"'
            ''', env=env, timeout=120)
        command(*shell, "bash", "-ec",
                f"sudo install -d -m 0700 -o \"$(id -u)\" -g \"$(id -g)\" {GUEST_DIR}", env=env)
        if source is not None:
            stage_leafhour_mirror(source, source_policy["workflow_sha"], shell, env, instance, log_dir)
        policy = log_dir / "policy.json"
        policy.write_text(json.dumps({
            "repository": f"getyak/{job.repo}", "run": job.run, "attempt": job.attempt,
            "slot": job.label.split("-", 4)[4], "head": job.head, "event": job.event,
            "workflow": job.workflow, **source_policy,
        }))
        for file, target in (
            (package, "runner.tar.gz"), (scripts / "guest-runner.sh", "run.sh"),
            (scripts / "job-guard.py", "job-guard.py"), (scripts / "pre-job.sh", "pre-job.sh"),
            (policy, "policy.json"),
        ):
            command("limactl", "copy", str(file), f"{instance}:{GUEST_DIR}/{target}", env=env)
        command(*shell, "chmod", "0700", f"{GUEST_DIR}/pre-job.sh", env=env)
        browsers = pool / "packages" / "playwright-chromium-arm64.tar"
        if job.repo == "tormie" and browsers.is_file():
            command("limactl", "copy", str(browsers), f"{instance}:{GUEST_DIR}/browsers.tar",
                    env=env, timeout=180)
            command(*shell, "bash", "-ec",
                    f"cd {GUEST_DIR}; mkdir browsers; tar -xf browsers.tar -C browsers; rm browsers.tar",
                    env=env, timeout=180)
        runner = ("bash", f"{GUEST_DIR}/run.sh", f"getyak/{job.repo}", job.label, name)
        if REPOS[job.repo][0] == "x64":
            command(*shell, "sudo", "chown", "-R", "1501:1501", GUEST_DIR, env=env)
            local_evidence = "-e GETYAK_LOCAL_EVIDENCE=1 " if preserve_copy else ""
            local_source = (
                "-e GIT_CONFIG_COUNT=2 -e GIT_CONFIG_KEY_0=url.file:///opt/gha-task/source.git.insteadOf "
                "-e GIT_CONFIG_VALUE_0=https://github.com/getyak/leafhour "
                "-e GIT_CONFIG_KEY_1=protocol.file.allow -e GIT_CONFIG_VALUE_1=always "
            ) if source is not None else ""
            runner = (
                "bash", "-ec",
                'exec sudo docker run -i --rm --init --platform linux/amd64 --network host '
                '--user 1501:1501 --group-add "$(stat -c %g /var/run/docker.sock)" '
                '-v /var/run/docker.sock:/var/run/docker.sock '
                f'{local_evidence}{local_source}-v {GUEST_DIR}:{GUEST_DIR} {GUEST_IMAGE} setsid --fork --wait "$@"',
                "bash", *runner,
            )
        else:
            runner = ("bash", "-ec", 'exec sudo -n /usr/bin/setpriv --reuid="$(id -u)" --regid=docker --init-groups -- "$@"', "bash",
                      *runner)
        current = api(endpoint)
        if current["status"] != "queued" or current["labels"] != [job.label]:
            raise RuntimeError("The workflow no longer needs this booted runner")
        token = api(f"{repo_path}/actions/runners/registration-token", "POST")["token"]
        with (log_dir / "runner.log").open("w") as log:
            worker = subprocess.Popen([*shell, *runner], stdin=subprocess.PIPE, text=True,
                                      stdout=log, stderr=subprocess.STDOUT, env=env)
            try:
                worker.stdin.write(token + "\n")
                worker.stdin.close()
                del token
                current = wait_for_job(endpoint, name, worker)
                if worker.poll() is None:
                    try:
                        worker.wait(timeout=25)
                    except subprocess.TimeoutExpired:
                        pass
            finally:
                if worker.poll() is None:
                    worker.terminate()
                    try:
                        worker.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        worker.kill()
                        worker.wait()
        receipt = {field: current[field] for field in
                   ("id", "status", "conclusion", "html_url", "runner_id", "runner_name")}
        if preserve_copy and current.get("runner_name") == name:
            saved = preserve_leafhour_copy_evidence(
                shell, env, name, require_complete=current["conclusion"] == "success",
            )
            if saved is not None:
                with saved.open("rb") as source:
                    receipt["copy_evidence_sha256"] = hashlib.file_digest(source, "sha256").hexdigest()
                receipt["copy_evidence"] = str(saved)
        (log_dir / "result.json").write_text(json.dumps(receipt, indent=2) + "\n")
        print(json.dumps(receipt), flush=True)
        if current["runner_name"] != name or current["status"] != "completed":
            raise RuntimeError("Worker did not finish the selected job")
        return 0 if current["conclusion"] == "success" else 1
    finally:
        try:
            remove_instance(env, alias, instance)
        finally:
            remove_runner(job.repo, name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pool", required=True, type=Path)
    parser.add_argument("--lima-alias", required=True, type=Path)
    parser.add_argument("--base", default="b24")
    parser.add_argument("--repo", choices=REPOS)
    parser.add_argument("--watch", action="store_true")
    parser.add_argument("--job", help=argparse.SUPPRESS)
    parser.add_argument("--reviewed-source", nargs=3, metavar=("CHECKOUT", "PR", "MERGE"),
                        help="Stage exact source for an explicitly selected Leafhour Web job")
    args = parser.parse_args()
    os.umask(0o077)
    if args.job:
        job = Job(**json.loads(args.job))
        return serve(job, args.pool, args.lima_alias, args.base, args.reviewed_source)
    if args.reviewed_source:
        parser.error("--reviewed-source requires an explicitly selected job")
    while True:
        try:
            repos = (args.repo,) if args.repo else REPOS
            jobs = [job for repo in repos for job in queued(repo)]
            if jobs:
                job = min(jobs, key=lambda candidate: candidate.created)
                child = [
                    str(Path.home() / ".local" / "bin" / "dev-heavy-run"), "run",
                    "--project", job.repo, "--kind", "ci", "--task", f"GET-419-{job.job}",
                    "--", sys.executable, str(Path(__file__).resolve()),
                    "--pool", str(args.pool), "--lima-alias", str(args.lima_alias),
                    "--base", args.base, "--job", json.dumps(vars(job)),
                ]
                status = subprocess.run(child).returncode
                if not args.watch:
                    return status
            elif not args.watch:
                print("No eligible Linux jobs are queued")
                return 0
        except (RuntimeError, subprocess.SubprocessError, OSError) as error:
            print(str(error), file=sys.stderr, flush=True)
            if not args.watch:
                return 1
        time.sleep(15)


if __name__ == "__main__":
    sys.exit(main())
