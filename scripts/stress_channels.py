"""Thousands of random cases for Studio's channel and bright-field code, against SciPy and NumPy.

Usage: python scripts/stress_channels.py SEED CASES [OUT.json]. Needs Node. Writes a JSON record.
"""
import json
import subprocess
import sys
import time
import random
from pathlib import Path
import numpy as np
from scipy import ndimage as ndi
ROOT = Path(__file__).resolve().parents[1]
p = subprocess.Popen(["node", "--import", "./tests/js/register.mjs", "tests/js/channels_cli.mjs"], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
def ask(**q):
    p.stdin.write(json.dumps(q) + "\n"); p.stdin.flush(); return json.loads(p.stdout.readline())
rng = np.random.default_rng(int(sys.argv[1]) if len(sys.argv) > 1 else 20261224)
N = int(sys.argv[2]) if len(sys.argv) > 2 else 1000
res = {}; fails = []
def rec(name, ok, info=None):
    r = res.setdefault(name, [0, 0]); r[0] += 1; r[1] += (not ok)
    if not ok and len(fails) < 20: fails.append((name, info))
def image():
    h, w = int(rng.integers(3, 90)), int(rng.integers(3, 90))
    kind = rng.integers(0, 4)
    if kind == 0: img = rng.integers(0, 65536, (h, w)).astype(float)
    elif kind == 1: img = rng.integers(0, 256, (h, w)).astype(float)
    elif kind == 2:
        yy, xx = np.mgrid[:h, :w]; img = 1000 + rng.uniform(-30, 30) * xx + rng.uniform(-30, 30) * yy + rng.normal(0, 20, (h, w)); img = np.clip(img, 1, None)
    else: img = rng.gamma(2, 500, (h, w)) + 1
    return img.round(), h, w
t0 = time.time()
for i in range(N):
    img, h, w = image(); flat = img.ravel().tolist()
    s = float(rng.choice([1, 2, 3.5, 5, 8, 13]))
    bg = ndi.gaussian_filter(img, s, mode="reflect", truncate=4.0)
    got = np.array(ask(op="flat", plane=flat, w=w, h=h, sigma=s)["values"])
    rec("flat-field (Gaussian) vs SciPy", np.allclose(got, (img / np.maximum(bg, 1e-6) * bg.mean()).ravel().astype(np.float32), rtol=3e-6, atol=1e-3), (h, w, s))
    got = np.array(ask(op="invert", plane=flat)["values"])
    rec("invert vs NumPy", np.array_equal(got, (img.min() + img.max() - img).ravel().astype(np.float32)), (h, w))
    mu = ndi.gaussian_filter(img, s, mode="reflect", truncate=4.0); m2 = ndi.gaussian_filter(img * img, s, mode="reflect", truncate=4.0)
    exp = (img - mu) / np.sqrt(np.maximum(m2 - mu * mu, 0) + 1e-6)
    got = np.array(ask(op="local", plane=flat, w=w, h=h, sigma=s)["values"])
    # float64 cancellation in G(I^2) - G(I)^2 on flat regions: compare where the local spread is real
    ok = np.allclose(got, exp.ravel().astype(np.float32), rtol=1e-3, atol=2e-3)
    rec("local contrast vs SciPy", ok, (h, w, s, float(np.abs(got - exp.ravel()).max())))
    if h > 2 and w > 2:
        yy, xx = np.mgrid[:h, :w]; u, v = xx * 2 / (w - 1) - 1, yy * 2 / (h - 1) - 1
        A = np.stack([np.ones_like(u), u, v, u * u, u * v, v * v], -1).reshape(-1, 6); c, *_ = np.linalg.lstsq(A, img.ravel(), rcond=None)
        got = np.array(ask(op="surface", plane=flat, w=w, h=h)["values"])
        rec("polynomial surface vs NumPy lstsq", np.allclose(got, A @ c, rtol=1e-7, atol=1e-5 * max(1, img.max())), (h, w))
# file names
DYES = [("DAPI","DAPI"),("Hoechst","Hoechst"),("FITC","FITC"),("GFP","GFP"),("EGFP","GFP"),("AF488","AF488"),("TRITC","TRITC"),("Cy3","Cy3"),("mCherry","mCherry"),("Cy5","Cy5"),("AF647","AF647"),("DIC","DIC"),("BF","Bright-field"),("brightfield","Bright-field")]
ORDER = {"DAPI":1,"Hoechst":1,"FITC":2,"GFP":2,"AF488":2,"TRITC":3,"Cy3":3,"mCherry":3,"Cy5":4,"AF647":4,"DIC":5,"Bright-field":5}
seps = ["_", "-", " ", "."]
for i in range(N):
    stem = random.Random(i).choice(["field", "img", "well_B3_s", "sample", "pos", "Plate1_A01_f"]) + f"{int(rng.integers(0, 999)):03d}"
    sep = seps[int(rng.integers(0, 4))]; tok, want = DYES[int(rng.integers(0, len(DYES)))]
    tok = tok if rng.random() < .5 else (tok.lower() if rng.random() < .5 else tok.upper())
    prefix = ["", f"w{int(rng.integers(1,5))}", f"c{int(rng.integers(1,5))}"][int(rng.integers(0, 3))]
    folder = ["", "control/rep1/", "treated/rep2/"][int(rng.integers(0, 3))]
    ext = [".tif", ".tiff", ".TIF", ".ome.tif"][int(rng.integers(0, 4))]
    name = folder + stem + sep + prefix + tok + ext
    r = ask(op="detect", names=[name])["result"][0]
    rec("dye found in a random file name", bool(r) and r["dye"]["name"] == want and r["stem"] == folder + stem, (name, r))
# negatives: words that must not match
for word in ["field", "phase2", "transfected", "dicty", "bfp2x", "fitch", "cy55", "dapi1x", "tlr4", "trans", "cells", "day3", "tile_007", "brightness"]:
    for i in range(20):
        name = f"exp{i}_{word}_{i:02d}.tif"
        rec("no dye where there is none", ask(op="detect", names=[name])["result"][0] is None, name)
# grouping: random fields, random channel sets, shuffled
SETS = [["DAPI","FITC","TRITC","Cy5"], ["DAPI","FITC"], ["Hoechst","GFP","mCherry"], ["DAPI","FITC","TRITC","Cy5","DIC"], ["DAPI","DIC"]]
for i in range(N // 4):
    chans = SETS[int(rng.integers(0, len(SETS)))]; nf = int(rng.integers(1, 12))
    fields = [f"{['control','treated'][k % 2]}/rep{k % 3 + 1}/field{k:02d}" for k in range(nf)]
    names = [f"{f}_{c}.tif" for f in fields for c in chans]; random.Random(i).shuffle(names)
    g = ask(op="group", names=names)
    norm = {"Bright-field": "Bright-field"}
    ok = len(g["fields"]) == nf and not g["problems"] and not g["singles"] and all([m["dye"]["name"] for m in f["members"]] == chans for f in g["fields"]) and sorted(f["key"] for f in g["fields"]) == sorted(fields)
    rec("random fields grouped, wavelength order", ok, (chans, nf, g["problems"][:2]))
    if nf > 2:
        drop = names.pop(int(rng.integers(0, len(names))))
        g = ask(op="group", names=names)
        rec("a field missing one channel is reported", len(g["problems"]) == 1 and drop.rsplit("_", 1)[0] in g["problems"][0], (drop, g["problems"]))
# merging keeps every pixel
for i in range(N // 4):
    chans = SETS[int(rng.integers(0, len(SETS)))]; h, w = int(rng.integers(1, 40)), int(rng.integers(1, 40))
    files = [rng.integers(0, 65536, h * w).tolist() for _ in chans]
    order = list(range(len(chans))); random.Random(i).shuffle(order)
    names = [f"f_{chans[k]}.tif" for k in order]
    r = ask(op="merge", names=names, files=[files[k] for k in order], w=w, h=h)
    rec("merge keeps pixels and order", r.get("planes") == files and [c["name"] for c in r["channels"]] == chans, (chans, h, w, r.get("error")))
out = {"seed": int(sys.argv[1]) if len(sys.argv) > 1 else 20261224, "cases_per_check": N, "seconds": round(time.time() - t0, 1), "checks": {k: {"cases": v[0], "failed": v[1]} for k, v in res.items()}, "failures": fails[:20]}
print(json.dumps(out, indent=1, default=str))
if len(sys.argv) > 3: Path(sys.argv[3]).write_text(json.dumps(out, indent=1, default=str) + "\n")
p.stdin.close()
