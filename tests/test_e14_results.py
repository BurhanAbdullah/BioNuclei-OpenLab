"""E14 retained evidence: the write-up matches the record and keeps its caveats."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
S = json.loads((ROOT / "results" / "3d" / "E14" / "summary.json").read_text(encoding="utf-8"))
DOC = (ROOT / "docs" / "validation" / "3d" / "E14_RESULTS.md").read_text(encoding="utf-8")


def test_verdict_follows_the_frozen_rule_and_is_quoted():
    p = S["paired_e9_minus_cellpose"]
    assert p["verdict"] == ("E9 better" if p["lower_95"] > 0 else ("Cellpose better" if p["upper_95"] < 0 else "no clear difference"))
    assert f"+{p['mean_difference']:.3f}, 95% interval +{p['lower_95']:.3f} to +{p['upper_95']:.3f}" in DOC
    f = S["cellpose_test"]["f1"]
    assert f"{f['mean']:.3f} ({f['lower_95']:.3f} to {f['upper_95']:.3f})" in DOC
    assert f"{S['pooled_f1']['cellpose']:.3f}" in DOC and f"{S['late_pooled_f1']['cellpose']:.3f}" in DOC
    assert S["diameter_px"] == 24 and S["cellpose_version"] == "3.1.1.3"


def test_caveats_stay():
    assert "not a contest between architectures" in DOC
    assert "used out of the box" in DOC
    for w in ("state of the art", "world-class", "best"):
        assert w not in DOC.lower()
