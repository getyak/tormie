"""Execute production Swift paths with synthetic fixtures and emit aggregate evidence."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

IOS = Path(__file__).resolve().parents[1]


def cases(prefix, count):
    return [f"{prefix}-{i:02}" for i in range(1, count + 1)]


SCALE = (0, 5092, 10000)
SUITES = {
    "storage": cases("RESTORE", 5) + cases("DRAFT", 8) + cases("OWNER", 2) + cases("MEDIA", 3)
               + [f"SCALE-{n}" for n in SCALE],
    "account-deletion": cases("DELETE", 7),
    "eval-preview": cases("PREVIEW", 2),
    "eval-capture": cases("RECEIPT", 3) + cases("LANE", 3),
    "eval-chat": cases("CHAT", 5),
    "offline": cases("OFFLINE", 3),
}


@contextlib.contextmanager
def fixture(suite, root):
    if suite not in ("eval-chat", "eval-capture"):
        yield []
        return
    port = root / "port"
    process = subprocess.Popen([sys.executable, "Tests/chat-service-fixture.py", str(port)], cwd=IOS,
                               stdout=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 15
        while not port.exists() or not port.stat().st_size:
            if process.poll() is not None or time.monotonic() >= deadline:
                raise RuntimeError("Loopback fixture failed to start")
            time.sleep(0.05)
        number = int(port.read_text().strip())
        if not 0 < number < 65536:
            raise RuntimeError("Invalid fixture port")
        yield [str(number)]
    finally:
        process.terminate()
        process.wait()


def evaluate(suite, output, status):
    required = SUITES[suite]
    found = re.findall(r"^PASS ([A-Z]+-\d+)(?: |$)", output, re.MULTILINE)
    missing = [name for name in required if found.count(name) != 1]
    unexpected = sorted(set(found) - set(required))
    metrics = [dict((key, int(value)) for key, value in re.findall(r"(\w+)=(\d+)", line))
               for line in output.splitlines() if line.startswith("METRIC ")]
    valid = not status and not missing and not unexpected and not re.search(r"^FAIL ", output, re.MULTILINE)
    if suite == "storage":
        valid = valid and [m.get("rows") for m in metrics] == list(SCALE) and all(
            m.get("baseBytes", 0) >= max(1, m["rows"] * 1900)
            and 0 < m.get("maxDraftBytes", 0) <= 1024 and "medianMicros" in m for m in metrics)
    return {"suite": suite, "pass": bool(valid), "exitCode": status,
            "verified": [name for name in required if name not in missing] if valid else [],
            "missingOrDuplicate": missing, "unexpected": unexpected, "measurements": metrics}


def run(suite):
    with tempfile.TemporaryDirectory(prefix="tormie-eval-") as tmp, fixture(suite, Path(tmp)) as args:
        command = ["bash", "test-offline.sh"] if suite == "offline" else ["bash", "test.sh", "--" + suite, *args]
        result = subprocess.run(command, cwd=IOS, env={**os.environ, "DEV_ARTIFACT_DIR": tmp},
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        report = evaluate(suite, result.stdout, result.returncode)
        if not report["pass"]:
            print(result.stdout[-4000:], file=sys.stderr)
        return report


def device_report(path):
    lines = json.loads(path.read_text())
    if (not isinstance(lines, list) or not lines or lines[0] != "START" or lines[-1] != "DONE"
            or any(not isinstance(line, str) or "\n" in line or "\r" in line
                   or not line.startswith(("PASS ", "METRIC ")) for line in lines[1:-1])):
        raise ValueError("Incomplete device run")
    return evaluate("storage", "\n".join(lines), 0)


def main():
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--suite", choices=SUITES, action="append")
    group.add_argument("--device-report", type=Path, help="Validate a separate Storage Eval app results.json")
    args = parser.parse_args()
    if args.device_report:
        try:
            result = device_report(args.device_report)
        except (OSError, ValueError) as error:
            result = {"pass": False, "error": type(error).__name__}
        print(json.dumps({"schema": 1, "platform": "imported iOS report", "synthetic": True,
                          "complete": False, "pass": result["pass"], "suites": [result]}, indent=2))
        return 0 if result["pass"] else 1
    selected = list(dict.fromkeys(args.suite or SUITES))
    results = []
    for suite in selected:
        print("Running", suite, file=sys.stderr, flush=True)
        try:
            results.append(run(suite))
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
            results.append({"suite": suite, "pass": False, "error": type(error).__name__})
    passed = all(r["pass"] for r in results)
    print(json.dumps({"schema": 1, "platform": "macOS Swift host", "synthetic": True,
                      "complete": set(selected) == set(SUITES), "pass": passed,
                      "casesPassed": sum(len(r.get("verified", [])) for r in results),
                      "suites": results}, indent=2))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
