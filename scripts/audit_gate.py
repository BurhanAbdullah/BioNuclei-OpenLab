"""Run pip-audit and fail on every known vulnerability except an advisory listed in
docs/security/audit-exceptions.json that still has NO fixed release.

Usage: python scripts/audit_gate.py [pip-audit arguments...]
An exception stops applying by itself the moment pip-audit reports a fix version."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

EXCEPTIONS = Path(__file__).resolve().parents[1] / "docs" / "security" / "audit-exceptions.json"


def load_exceptions(path: Path = EXCEPTIONS) -> dict[str, dict]:
    out = {}
    for e in json.loads(path.read_text())["exceptions"]:
        for key in [e["id"], *e.get("aliases", [])]:
            out[key] = e
    return out


def judge(report: dict, exceptions: dict[str, dict]) -> tuple[list[str], list[str]]:
    """Return (failures, allowed) lines for a pip-audit JSON report."""
    failures, allowed = [], []
    for dep in report.get("dependencies", []):
        for v in dep.get("vulns", []):
            ids = [v["id"], *v.get("aliases", [])]
            e = next((exceptions[i] for i in ids if i in exceptions), None)
            line = f"{dep['name']} {dep.get('version', '?')}: {v['id']}"
            if e is None:
                failures.append(f"{line} (not excepted)")
            elif e["package"].lower() != dep["name"].lower():
                failures.append(f"{line} (exception is for {e['package']})")
            elif v.get("fix_versions"):
                failures.append(f"{line} now has a fix ({', '.join(v['fix_versions'])}): upgrade and remove the exception")
            else:
                allowed.append(f"{line} allowed: no fixed release yet; {e['why_not_exposed']}")
    return failures, allowed


def main(argv: list[str]) -> int:
    proc = subprocess.run(["pip-audit", "--progress-spinner", "off", "-f", "json", *argv], capture_output=True, text=True)
    sys.stderr.write(proc.stderr)
    try:
        report = json.loads(proc.stdout)
    except json.JSONDecodeError:
        print(proc.stdout)
        print("pip-audit did not produce a report", file=sys.stderr)
        return 2
    failures, allowed = judge(report, load_exceptions())
    for a in allowed:
        print("ALLOWED", a)
    for f in failures:
        print("FAIL", f)
    if not failures:
        print("No known vulnerability without an exception.")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
