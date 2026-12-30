"""E12 retained evidence: the write-up matches the record, and the negative result is stated as negative."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
S = json.loads((ROOT / "results" / "tracking" / "E12" / "summary.json").read_text(encoding="utf-8"))
DOC = (ROOT / "docs" / "validation" / "tracking" / "E12_RESULTS.md").read_text(encoding="utf-8")


def test_decision_follows_the_frozen_rule():
    for arm in ("clean", "drop_5pct", "jitter_0p5um"):
        c = S["test"][arm]["comparison"]
        assert c["model_better"] is (c["ci95"][0] > 0)
        assert c["model_better"] is False
    assert "not better" in DOC and "nothing is shipped" in DOC


def test_write_up_quotes_the_record():
    for arm in ("clean", "drop_5pct", "jitter_0p5um"):
        for m in ("B1_nearest", "B2_velocity", "TrackGNN_small"):
            v = S["test"][arm][m]["link_f1"]
            assert (f"{v:.4f}" in DOC) or (f"{v:.3f}" in DOC), (arm, m, v)
    assert S["model"]["parameters"] == 35009 and "35,009 weights" in DOC
    assert S["data"]["test"]["frames"] == 270


def test_no_overclaiming_words():
    for w in ("state of the art", "world-class", "best"):
        assert w not in DOC.lower()
