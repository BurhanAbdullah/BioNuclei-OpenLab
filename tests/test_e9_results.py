"""E9 retained evidence: the numbers in the write-up match results/3d, and the frozen decision rule holds."""
from __future__ import annotations

import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
E8 = json.loads((ROOT / "results" / "3d" / "E8" / "summary.json").read_text(encoding="utf-8"))
E9 = json.loads((ROOT / "results" / "3d" / "E9" / "summary.json").read_text(encoding="utf-8"))
DOC = (ROOT / "docs" / "validation" / "3d" / "E9_RESULTS.md").read_text(encoding="utf-8")


def test_decision_rule_from_the_protocol():
    assert "lower 95% bound of its mean object F1 is above the classical mean F1" in (ROOT / "docs" / "validation" / "3d" / "E8_PROTOCOL.md").read_text(encoding="utf-8")
    assert E9["test"]["f1"]["lower_95"] > E8["test"]["f1"]["mean"]
    assert E9["test"]["n_groups"] == 4 and E9["test"]["n_volumes"] == 44


def test_write_up_quotes_the_retained_numbers():
    for s in (E8, E9):
        f = s["test"]["f1"]
        assert f"{f['mean']:.3f} ({f['lower_95']:.3f} to {f['upper_95']:.3f})" in DOC
        assert f"{s['test']['pooled_f1']:.3f}" in DOC


def test_stage_table_recomputes_from_per_volume_rows():
    for method, folder in (("classical", "E8"), ("e9", "E9")):
        rows = list(csv.DictReader(open(ROOT / "results" / "3d" / folder / "per_volume.csv", encoding="utf-8")))
        late = [r for r in rows if r["part"] == "test" and int(r["volume"].split("_t")[1]) >= 401]
        tp, fp, fn = (sum(int(r[k]) for r in late) for k in ("tp", "fp", "fn"))
        assert f"{2 * tp / (2 * tp + fp + fn):.3f}" in DOC, method


def test_status_stays_experimental_and_limits_are_stated():
    assert "stays **Experimental**" in DOC
    assert "not compared with Cellpose 3-D" in DOC
    for word in ("state of the art", "world-class", "best"):
        assert word not in DOC.lower()
