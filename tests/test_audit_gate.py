"""The dependency-audit gate: every advisory fails the build except a listed one with no fixed release,
and the reason given for each exception holds in the code."""
from __future__ import annotations

import importlib.util
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("audit_gate", ROOT / "scripts" / "audit_gate.py")
gate = importlib.util.module_from_spec(spec); spec.loader.exec_module(gate)

EXC = gate.load_exceptions()


def report(name, version, vid, fixes=(), aliases=()):
    return {"dependencies": [{"name": name, "version": version, "vulns": [{"id": vid, "aliases": list(aliases), "fix_versions": list(fixes)}]}]}


def test_listed_advisory_without_a_fix_is_allowed():
    fail, ok = gate.judge(report("Pillow", "13.0.0", "CVE-2026-137940"), EXC)
    assert fail == [] and len(ok) == 1


def test_the_alias_matches_too():
    fail, ok = gate.judge(report("pillow", "13.0.0", "GHSA-rr9w-vmjp-9cg9"), EXC)
    assert fail == [] and len(ok) == 1


def test_exception_ends_when_a_fix_is_published():
    fail, _ = gate.judge(report("pillow", "13.0.0", "CVE-2026-137940", fixes=["13.1.0"]), EXC)
    assert fail and "now has a fix" in fail[0]


def test_any_other_advisory_fails():
    fail, _ = gate.judge(report("pillow", "13.0.0", "CVE-2099-1"), EXC)
    assert fail and "not excepted" in fail[0]
    fail, _ = gate.judge(report("numpy", "2.0", "CVE-2026-137940"), EXC)  # right id, wrong package
    assert fail


def test_no_vulnerabilities_passes():
    assert gate.judge({"dependencies": [{"name": "numpy", "version": "2.0", "vulns": []}]}, EXC) == ([], [])


def test_every_exception_is_documented():
    data = json.loads((ROOT / "docs/security/audit-exceptions.json").read_text())
    for e in data["exceptions"]:
        for k in ("id", "package", "summary", "why_not_exposed", "first_seen", "rechecked", "decision"):
            assert e.get(k), (e.get("id"), k)


def test_pillow_imagemath_is_never_used():
    """The Pillow exception rests on this: no project code touches PIL.ImageMath."""
    pat = re.compile(r"ImageMath")
    hits = [str(p) for d in ("src", "webapp", "scripts", "docs/assets") for p in (ROOT / d).rglob("*")
            if p.suffix in {".py", ".js", ".mjs"} and p.name != "audit_gate.py" and pat.search(p.read_text(errors="ignore"))]
    assert hits == []
