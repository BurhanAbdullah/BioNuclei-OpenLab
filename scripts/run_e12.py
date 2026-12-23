"""Run E12 end to end, exactly as frozen in configs/tracking/e12.json.

    python scripts/run_e12.py data/e12/tracks/mskcc-confocal --out results/tracking/E12

Order: tune both baselines on the validation embryo; train TrackGNN-small on the training embryo and pick
the epoch on validation; pick tau on validation; then score every method once on the test embryo, with the
robustness arms and the block bootstrap. Prints the summary as JSON at the end.
"""
from __future__ import annotations

import argparse
import csv
import json
import platform
import sys
import time
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from bionuclei.tracking import gnn as G  # noqa: E402
from bionuclei.tracking.e12 import (  # noqa: E402
    block_bootstrap_diff, f1, load_tracks, pair_counts, perturb, run_classical,
)

CFG = json.loads((Path(__file__).resolve().parents[1] / "configs" / "tracking" / "e12.json").read_text(encoding="utf-8"))
GATES = [2.0, 3.0, 4.0, 5.0, 6.0, 8.0, 10.0, 12.0]
TAUS = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]


def tune_classical(val, velocity: bool, gates=GATES):
    best = None
    for d_max in gates:
        for d_div in gates:
            s = f1(pair_counts(run_classical(val, d_max, d_div, velocity), val.links))
            if best is None or s > best[0]:
                best = (s, d_max, d_div)
    return {"val_f1": best[0], "d_max": best[1], "d_div": best[2]}


def train(tr, val, log, epochs: int = 40):
    torch.manual_seed(CFG["model"]["seed"])
    torch.set_num_threads(CFG["model"]["threads"])
    rng = np.random.default_rng(CFG["model"]["seed"])
    data = [G.pair_tensors(tr.frames[t], tr.frames[t + 1], tr.links[t]) for t in range(len(tr.frames) - 1)]
    data = [d for d in data if len(d[5])]
    pos = float(sum(d[4].sum() for d in data))
    neg = float(sum(len(d[4]) for d in data)) - pos
    model = G.TrackGNN()
    opt = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-4)
    lossf = torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor(neg / max(pos, 1)))
    best = (-1.0, None, -1)
    for epoch in range(epochs):
        model.train()
        total = 0.0
        for k in rng.permutation(len(data)):
            xa, xb, e, xe, y, _ = data[k]
            opt.zero_grad()
            loss = lossf(model(xa, xb, e, xe), y)
            loss.backward()
            opt.step()
            total += float(loss)
        v = f1(pair_counts(G.predict(model, val.frames, 0.5), val.links))
        log.append({"epoch": epoch, "train_loss": total / len(data), "val_link_f1": v})
        print(f"epoch {epoch:2d} loss {total / len(data):.4f} val F1 {v:.4f}", flush=True)
        if v > best[0]:
            best = (v, {k2: t.clone() for k2, t in model.state_dict().items()}, epoch)
    model.load_state_dict(best[1])
    return model, best[2], {"positives": pos, "negatives": neg}


def stage_of(n: int) -> str:
    return "under 100" if n < 100 else ("100 to 349" if n < 350 else "350 or more")


def _peak_mb():
    """Peak memory in MB; None on Windows, which has no resource module."""
    try:
        import resource
    except ImportError:
        return None
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument("root", type=Path)
    ap.add_argument("--out", type=Path, default=Path("results/tracking/E12"))
    ap.add_argument("--smoke", action="store_true", help="tests only: 2 epochs and 3 gates. Never used for a reported result")
    a = ap.parse_args(argv)
    gates, epochs = ([3.0, 6.0, 12.0], 2) if a.smoke else (GATES, 40)
    t0 = time.time()
    split = CFG["data"]["split"]
    L = {k: load_tracks(a.root / v / "tracks" / "tracks.txt") for k, v in split.items()}
    for k, lin in L.items():
        print(k, lin.info, "links", sum(map(len, lin.links)), "gaps skipped", lin.skipped_gaps, flush=True)
    tr, val, te = L["train"], L["validation"], L["test"]

    b1 = tune_classical(val, velocity=False, gates=gates)
    b2 = tune_classical(val, velocity=True, gates=gates)
    print("B1", b1, "B2", b2, flush=True)
    t_train = time.time()
    log: list = []
    model, epoch, balance = train(tr, val, log, epochs)
    train_s = time.time() - t_train
    taus = {tau: f1(pair_counts(G.predict(model, val.frames, tau), val.links)) for tau in TAUS}
    tau = max(taus, key=lambda k: (taus[k], -abs(k - 0.5)))
    print("epoch", epoch, "tau", tau, flush=True)

    # The test embryo, once.
    def methods(lin):
        return {
            "B1_nearest": pair_counts(run_classical(lin, b1["d_max"], b1["d_div"], False), lin.links),
            "B2_velocity": pair_counts(run_classical(lin, b2["d_max"], b2["d_div"], True), lin.links),
            "TrackGNN_small": pair_counts(G.predict(model, lin.frames, tau), lin.links),
        }
    arms = {"clean": te, "drop_5pct": perturb(te, drop=0.05), "jitter_0p5um": perturb(te, jitter=0.5)}
    counts = {arm: methods(lin) for arm, lin in arms.items()}
    summary = {"experiment": "E12", "smoke_test_only": a.smoke, "config": "configs/tracking/e12.json", "data": {k: L[k].info for k in L},
               "baselines": {"B1_nearest": b1, "B2_velocity": b2},
               "model": {"epoch": epoch, "tau": tau, "val_f1_by_tau": taus, "parameters": sum(p.numel() for p in model.parameters()), **balance},
               "test": {}}
    for arm, cs in counts.items():
        res = {m: {"link_f1": f1(c), "division_f1": f1(c, div=True),
                   "link_tp_fp_fn": [int(x) for x in c.sum(0)[:3]], "division_tp_fp_fn": [int(x) for x in c.sum(0)[3:]]} for m, c in cs.items()}
        better = max(("B1_nearest", "B2_velocity"), key=lambda m: res[m]["link_f1"])
        d, lo, hi = block_bootstrap_diff(cs["TrackGNN_small"], cs[better])
        res["comparison"] = {"against": better, "f1_difference": d, "ci95": [lo, hi], "model_better": lo > 0}
        summary["test"][arm] = res
    n_at = [len(f.ids) for f in te.frames[:-1]]
    summary["test"]["clean_by_stage"] = {
        s: {m: f1(c[[i for i, n in enumerate(n_at) if stage_of(n) == s]]) for m, c in counts["clean"].items()}
        for s in ("under 100", "100 to 349", "350 or more") if any(stage_of(n) == s for n in n_at)}
    summary["compute"] = {"wall_s": round(time.time() - t0, 1), "train_s": round(train_s, 1),
                          "peak_rss_mb": _peak_mb(),
                          "threads": CFG["model"]["threads"], "torch": torch.__version__, "python": platform.python_version(),
                          "cpu": platform.processor() or platform.machine()}
    a.out.mkdir(parents=True, exist_ok=True)
    (a.out / "summary.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    (a.out / "train_log.json").write_text(json.dumps(log, indent=1), encoding="utf-8")
    with open(a.out / "per_pair_test.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["arm", "method", "t", "nuclei_t", "link_tp", "link_fp", "link_fn", "div_tp", "div_fp", "div_fn"])
        for arm, cs in counts.items():
            for m, c in cs.items():
                for t, row in enumerate(c):
                    w.writerow([arm, m, t, len(arms[arm].frames[t].ids), *[int(x) for x in row]])
    torch.save(model.state_dict(), a.out / "trackgnn_small.pt")
    print("SUMMARY_JSON_BEGIN")
    print(json.dumps(summary, indent=1))
    print("SUMMARY_JSON_END")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
