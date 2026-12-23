"""E9: train the small 3-D boundary U-Net on BBBC050 training volumes, choose the checkpoint on validation volumes.

Settings: configs/3d/e9.json (frozen before any data was seen). Test volumes are not touched here.
  python scripts/train_e9.py data/3d/BBBC050
Writes results/3d/E9/train_log.jsonl, run.json and the chosen checkpoint (with its SHA-256).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from bionuclei.three_d import data, model as m  # noqa: E402
from bionuclei.three_d.metrics import instance_scores  # noqa: E402

C = m.CONFIG
OUT = ROOT / "results" / "3d" / "E9"


def batches(volumes, rng):
    pz, py, px = C["training"]["patch_zyx"]
    while True:
        xs, ys = [], []
        for _ in range(C["training"]["patches_per_step"]):
            img, tgt = volumes[rng.integers(len(volumes))]
            z, y, x = (int(rng.integers(0, max(s - p, 0) + 1)) for s, p in zip(img.shape, (pz, py, px)))
            a, b = img[z:z + pz, y:y + py, x:x + px], tgt[z:z + pz, y:y + py, x:x + px]
            pad = [(0, p - s) for s, p in zip(a.shape, (pz, py, px))]
            a, b = np.pad(a, pad, mode="reflect"), np.pad(b, pad)
            if rng.random() < 0.5:
                a, b = a[:, :, ::-1], b[:, :, ::-1]
            if rng.random() < 0.5:
                a, b = a[:, ::-1], b[:, ::-1]
            k = int(rng.integers(4))
            a, b = np.rot90(a, k, (1, 2)), np.rot90(b, k, (1, 2))
            a = np.clip(a * rng.uniform(0.8, 1.25) + rng.uniform(-0.05, 0.05), 0, 1)
            xs.append(a.copy())
            ys.append(b.copy())
        yield torch.from_numpy(np.stack(xs)[:, None]).float(), torch.from_numpy(np.stack(ys)).long()


def loss_fn(logits, target):
    ce = torch.nn.functional.cross_entropy(logits, target, weight=torch.tensor([1.0, 1.0, 3.0]))
    p = torch.softmax(logits, 1)[:, m.BOUNDARY]
    t = (target == m.BOUNDARY).float()
    dice = 1 - (2 * (p * t).sum() + 1) / (p.sum() + t.sum() + 1)
    return ce + dice


def _peak_mb():
    """Peak memory in MB; None on Windows, which has no resource module."""
    try:
        import resource
    except ImportError:
        return None
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folder", type=Path)
    a = ap.parse_args()
    t = C["training"]
    torch.manual_seed(t["seed"])
    torch.set_num_threads(t["threads"])
    rng = np.random.default_rng(t["seed"])
    OUT.mkdir(parents=True, exist_ok=True)
    train = [(m.normalise(data.load(i)), m.boundary_target(data.load(g))) for _, i, g in data.pairs(a.folder, "train")]
    val = [(n, data.load(i), data.load(g)) for n, i, g in data.pairs(a.folder, "validation")]
    net = m.BoundaryUNet3D()
    opt = torch.optim.AdamW(net.parameters(), lr=t["learning_rate"], weight_decay=t["weight_decay"])
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: 0.5 * (1 + math.cos(math.pi * s / t["steps"])))
    log = open(OUT / "train_log.jsonl", "w", encoding="utf-8")
    start, best, gen, running = time.time(), (-1.0, None), batches(train, rng), []
    for step in range(1, t["steps"] + 1):
        if time.time() - start > 5.5 * 3600:
            log.write(json.dumps({"stopped": "5.5-hour limit in configs/3d/e9.json", "step": step}) + "\n")
            break
        net.train()
        x, y = next(gen)
        loss = loss_fn(net(x), y)
        opt.zero_grad()
        loss.backward()
        opt.step()
        sched.step()
        running.append(float(loss))
        if step % C["selection"]["every_steps"] == 0 or step == t["steps"]:
            f1 = float(np.mean([instance_scores(g, m.segment(net, v))["f1"] for _, v, g in val]))
            entry = {"step": step, "loss": round(float(np.mean(running)), 5), "validation_mean_f1": round(f1, 4), "minutes": round((time.time() - start) / 60, 1)}
            running = []
            log.write(json.dumps(entry) + "\n")
            log.flush()
            print(entry, flush=True)
            if f1 > best[0]:
                best = (f1, step)
                torch.save(net.state_dict(), OUT / "e9.pt")
    digest = hashlib.sha256((OUT / "e9.pt").read_bytes()).hexdigest()
    commit = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, cwd=ROOT).stdout.strip()
    run = {"commit": commit, "chosen_step": best[1], "validation_mean_f1": round(best[0], 4), "checkpoint_sha256": digest,
           "wall_clock_minutes": round((time.time() - start) / 60, 1), "peak_memory_mb": _peak_mb(),
           "threads": t["threads"], "parameters": sum(p.numel() for p in net.parameters())}
    (OUT / "run.json").write_text(json.dumps(run, indent=1) + "\n", encoding="utf-8")
    print(run)


if __name__ == "__main__":
    main()
