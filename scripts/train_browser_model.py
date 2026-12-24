#!/usr/bin/env python3
"""E11: train the small network that Studio runs inside the page. CPU only.

    python scripts/train_browser_model.py train --data /path/to/dsb2018      # chooses the epoch on validation images
    python scripts/train_browser_model.py test  --data /path/to/dsb2018      # scores the 50 test images, once

The released BioNuclei model and its evidence are separate and are not touched.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import resource
import time
from pathlib import Path

import numpy as np
import tifffile
import torch
import torch.nn.functional as F
from scipy import ndimage as ndi
from skimage.segmentation import watershed
from torch import nn

ROOT = Path(__file__).resolve().parents[1]
CONFIG = json.loads((ROOT / "configs/browser/e11.json").read_text())
OUT = ROOT / "results/browser"
WEB = ROOT / "docs/assets/models"
NAME = "nuclei-small-e11"


class Block(nn.Module):
    def __init__(self, a, b):
        super().__init__()
        self.c1, self.b1, self.c2, self.b2 = nn.Conv2d(a, b, 3, padding=1, bias=False), nn.BatchNorm2d(b), nn.Conv2d(b, b, 3, padding=1, bias=False), nn.BatchNorm2d(b)

    def forward(self, x):
        return F.relu(self.b2(self.c2(F.relu(self.b1(self.c1(x))))))


class SmallUNet(nn.Module):
    def __init__(self, ch=(12, 24, 48), classes=3):
        super().__init__()
        a, b, c = ch
        self.e1, self.e2, self.e3, self.d2, self.d1, self.out = Block(1, a), Block(a, b), Block(b, c), Block(c + b, b), Block(b + a, a), nn.Conv2d(a, classes, 1)

    def forward(self, x):
        p = self.e1(x)
        q = self.e2(F.max_pool2d(p, 2))
        r = self.e3(F.max_pool2d(q, 2))
        q = self.d2(torch.cat([F.interpolate(r, scale_factor=2, mode="nearest"), q], 1))
        return self.out(self.d1(torch.cat([F.interpolate(q, scale_factor=2, mode="nearest"), p], 1)))


def normalise(a):
    """The 1st and 99.8th percentiles become 0 and 1. The browser does the same."""
    lo, hi = np.percentile(a, [1, 99.8])
    return ((a.astype(np.float64) - lo) / max(hi - lo, 1e-6)).clip(0, 2).astype(np.float32)


def target(m):
    """0 background, 1 inside, 2 border: the outer two pixels of each nucleus, and background squeezed between two."""
    border = np.zeros(m.shape, bool)
    for ax in (0, 1):
        for d in (1, -1):
            border |= np.roll(m, d, ax) != m
    border = ndi.binary_dilation(border) & (m > 0)
    t = np.where(m > 0, 1, 0)
    t[border] = 2
    grown = ndi.grey_dilation(m, size=(5, 5))
    other = ndi.grey_erosion(np.where(m > 0, m, m.max() + 1), size=(5, 5))
    t[(m == 0) & (grown > 0) & (other <= m.max()) & (grown != other)] = 2
    return t.astype(np.int64)


def load(folder):
    items = []
    for f in sorted((folder / "images").glob("*.tif")):
        m = tifffile.imread(folder / "masks" / f.name)
        items.append((f.name, tifffile.imread(f), np.unique(m, return_inverse=True)[1].reshape(m.shape).astype(np.int32)))
    return items


def instances(prob, min_area=20):
    """Seeds are the connected insides. They grow over the rest of the nucleus. The browser does the same."""
    cut = CONFIG["cut_offs"]
    seeds, _ = ndi.label(prob[1] > cut["inside"], np.ones((3, 3)))
    sizes = np.bincount(seeds.ravel())
    seeds[sizes[seeds] < 6] = 0
    lab = watershed(prob[0], seeds, mask=prob[0] < cut["background"])
    sizes = np.bincount(lab.ravel())
    lab[sizes[lab] < min_area] = 0
    return np.unique(lab, return_inverse=True)[1].reshape(lab.shape).astype(np.int32)


def score(p, t):
    h = np.histogram2d(t.ravel(), p.ravel(), bins=[np.arange(t.max() + 2), np.arange(p.max() + 2)])[0]
    i = h[1:, 1:]
    iou = i / np.maximum(1, h.sum(1)[1:, None] + h.sum(0)[None, 1:] - i)
    tp = int((iou > 0.5).sum())
    return {"true": int(t.max()), "found": int(p.max()), "matched": tp, "dice": float(2 * ((p > 0) & (t > 0)).sum() / max(1, (p > 0).sum() + (t > 0).sum())), "f1": 2 * tp / max(1, int(p.max()) + int(t.max())), "ap50": tp / max(1, int(p.max()) + int(t.max()) - tp)}


def summary(rows):
    tp, n, f = (sum(r[k] for r in rows) for k in ("matched", "true", "found"))
    return {"images": len(rows), "nuclei": n, "found": f, "pooled_f1": round(2 * tp / (n + f), 4), **{f"median_{k}": round(float(np.median([r[k] for r in rows])), 4) for k in ("dice", "f1")}, **{f"mean_{k}": round(float(np.mean([r[k] for r in rows])), 4) for k in ("dice", "f1", "ap50")}}


def predict(net, a):
    h, w = a.shape
    H, W = -(-h // 4) * 4, -(-w // 4) * 4
    x = np.pad(normalise(a), ((0, H - h), (0, W - w)), mode="edge")
    with torch.no_grad():
        return torch.softmax(net(torch.from_numpy(x)[None, None]), 1)[0, :, :h, :w].numpy()


def crop(rng, x, t, n):
    k = float(np.exp(rng.uniform(np.log(0.6), np.log(1.7))))
    s = int(round(n / k))
    y, z = (int(rng.integers(0, max(1, d - s + 1))) for d in x.shape)
    x, t = x[y : y + s, z : z + s], t[y : y + s, z : z + s]
    pad = [(0, s - x.shape[0]), (0, s - x.shape[1])]
    x, t = np.pad(x, pad, mode="reflect" if min(x.shape) > max(p[1] for p in pad) else "edge"), np.pad(t, pad, mode="reflect" if min(t.shape) > max(p[1] for p in pad) else "edge")
    i = np.minimum((np.arange(n) + 0.5) * s / n, s - 1).astype(int)
    g = np.linspace(0, s - 1, n)
    x = ndi.map_coordinates(x, np.meshgrid(g, g, indexing="ij"), order=1)
    t = t[i][:, i]
    r = int(rng.integers(4))
    x, t = np.rot90(x, r), np.rot90(t, r)
    if rng.random() < 0.5:
        x, t = x[:, ::-1], t[:, ::-1]
    x = np.clip(x, 0, None) ** rng.uniform(0.6, 1.6) * rng.uniform(0.8, 1.2) + rng.normal(0, rng.uniform(0, 0.06), x.shape)
    return x.astype(np.float32).copy(), t.copy()


def train(args):
    c = CONFIG["training"]
    torch.manual_seed(c["seed"])
    rng = np.random.default_rng(c["seed"])
    items = load(args.data / "train")
    val, tr = items[::10], [v for i, v in enumerate(items) if i % 10]
    X, T = [normalise(a) for _, a, _ in tr], [target(m) for _, _, m in tr]
    net = SmallUNet(CONFIG["model"]["channels"])
    steps = len(tr) // c["batch"]
    opt = torch.optim.AdamW(net.parameters(), lr=c["learning_rate"], weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, c["learning_rate"], total_steps=steps * c["epochs"], pct_start=0.15)
    weight, log, best, t0 = torch.tensor([1.0, 1.0, 2.5]), [], -1.0, time.time()
    for e in range(c["epochs"]):
        net.train()
        order, total = rng.permutation(len(tr)), 0.0
        for s in range(steps):
            pairs = [crop(rng, X[i], T[i], c["crop"]) for i in order[s * c["batch"] : (s + 1) * c["batch"]]]
            x, t = torch.from_numpy(np.stack([p[0] for p in pairs]))[:, None], torch.from_numpy(np.stack([p[1] for p in pairs]))
            z = net(x)
            p, o = torch.softmax(z, 1), F.one_hot(t, 3).permute(0, 3, 1, 2).float()
            dice = 1 - ((2 * (p * o).sum((0, 2, 3)) + 1) / ((p + o).sum((0, 2, 3)) + 1))[1:].mean()
            loss = F.cross_entropy(z, t, weight=weight) + dice
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            total += loss.item()
        row = {"epoch": e + 1, "loss": round(total / steps, 4), "seconds": round(time.time() - t0)}
        if e % 3 == 2 or e == c["epochs"] - 1:
            net.eval()
            row["validation"] = summary([score(instances(predict(net, a)), m) for _, a, m in val])
            if row["validation"]["mean_ap50"] > best:
                best = row["validation"]["mean_ap50"]
                torch.save({"state": net.state_dict(), "epoch": e + 1}, args.checkpoint)
        log.append(row)
        print(json.dumps(row), flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "e11_training.json").write_text(json.dumps({"config": CONFIG, "train_images": len(tr), "validation_images": len(val), "parameters": sum(p.numel() for p in net.parameters()), "threads": torch.get_num_threads(), "seconds": round(time.time() - t0), "peak_memory_mb": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024, "chosen_epoch": torch.load(args.checkpoint, weights_only=True)["epoch"], "log": log}, indent=1) + "\n")


def restore(args):
    net = SmallUNet(CONFIG["model"]["channels"])
    net.load_state_dict(torch.load(args.checkpoint, weights_only=True)["state"])
    return net.eval()


def export(args):
    """Fold batch normalisation into the convolutions and write 16-bit floats with a small JSON description."""
    net, layers, blob = restore(args), [], b""
    for name in ("e1", "e2", "e3", "d2", "d1"):
        b = getattr(net, name)
        for c, n in ((b.c1, b.b1), (b.c2, b.b2)):
            g = n.weight / torch.sqrt(n.running_var + n.eps)
            layers.append(((c.weight * g[:, None, None, None]).detach().numpy(), (n.bias - n.running_mean * g).detach().numpy()))
    layers.append((net.out.weight.detach().numpy(), net.out.bias.detach().numpy()))
    meta = []
    for w, b in layers:
        meta.append({"shape": list(w.shape), "at": len(blob) // 2})
        blob += w.astype("<f2").tobytes() + b.astype("<f2").tobytes()
    WEB.mkdir(parents=True, exist_ok=True)
    (WEB / f"{NAME}.bin").write_bytes(blob)
    info = {"name": NAME, "experiment": "E11", "type": "U-Net with batch normalisation folded in, 16-bit floats", "classes": CONFIG["model"]["classes"], "layers": meta, "bytes": len(blob), "sha256": hashlib.sha256(blob).hexdigest(), "normalisation": "1st and 99.8th percentile to 0 and 1, clipped to 0..2", "trained_on": CONFIG["data"]}
    (WEB / f"{NAME}.json").write_text(json.dumps(info, indent=1) + "\n")
    print(len(blob), "bytes", info["sha256"])


def test(args):
    """Scores the files the website serves, with the Studio's own code, next to its classical method."""
    import sys

    sys.path.insert(0, str(ROOT / "scripts"))
    from validate_studio_random import Studio, arr, b64

    studio, net, items = Studio(), restore(args) if args.checkpoint.is_file() else None, load(args.data / "test")
    rows, gap, seconds = {"small network": [], "classical": []}, 0.0, []
    for name, a, m in items:
        q = {"plane": b64(a.astype(np.float64)), "w": a.shape[1], "h": a.shape[0]}
        r = studio("small", **q)
        seconds.append(studio.ms / 1000)
        if net is not None:
            gap = max(gap, float(np.abs(arr(r["prob"][0], a.shape) - predict(net, a)[0]).max()))
        rows["small network"].append({"image": name, **score(arr(r["labels"], a.shape), m)})
        rows["classical"].append({"image": name, **score(arr(studio("segment", **q, options={"smooth": 1, "minArea": 80, "split": True, "minDistance": 8})["labels"], a.shape), m)})
    better = sum(x["f1"] > y["f1"] for x, y in zip(rows["small network"], rows["classical"]))
    out = {"experiment": CONFIG["experiment"], "data": CONFIG["data"], "split": CONFIG["split"], "cut_offs": CONFIG["cut_offs"], "model_sha256": json.loads((WEB / f"{NAME}.json").read_text())["sha256"], "summary": {k: summary(v) for k, v in rows.items()},
           "images_where_the_network_has_the_higher_f1": better, "images_where_it_has_the_lower_f1": sum(x["f1"] < y["f1"] for x, y in zip(rows["small network"], rows["classical"])), "largest_difference_from_pytorch": gap, "median_seconds_per_image_in_node": round(float(np.median(seconds)), 2), "images": rows,
           "limits": ["BBBC038 images come from a limited set of laboratories and microscopes.", "Training and test images can come from the same experiment, so images from another laboratory may score lower.", "8-bit images. Nuclei of about 10 to 60 pixels.", "Not comparable with the released BioNuclei model's results, which use another protocol."]}
    (OUT / "e11_test.json").write_text(json.dumps(out, indent=1) + "\n")
    print(json.dumps({k: out[k] for k in ("summary", "images_where_the_network_has_the_higher_f1", "images_where_it_has_the_lower_f1", "largest_difference_from_pytorch", "median_seconds_per_image_in_node")}, indent=1))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("step", choices=["train", "export", "test"])
    ap.add_argument("--data", type=Path)
    ap.add_argument("--checkpoint", type=Path, default=Path("e11.pt"))
    args = ap.parse_args()
    {"train": train, "export": export, "test": test}[args.step](args)


if __name__ == "__main__":
    main()
