"""E9: a small 3-D boundary U-Net that trains on a CPU, with its targets and decoder.

Settings are frozen in configs/3d/e9.json. Everything evaluated with it stays Experimental (CLAUDE.md, rule 1).
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import torch
from scipy import ndimage as ndi
from torch import nn

CONFIG = json.loads((Path(__file__).resolve().parents[3] / "configs" / "3d" / "e9.json").read_text(encoding="utf-8"))
BACKGROUND, INSIDE, BOUNDARY = 0, 1, 2


class Block(nn.Module):
    def __init__(self, cin: int, cout: int) -> None:
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv3d(cin, cout, 3, padding=1, bias=False), nn.InstanceNorm3d(cout, affine=True), nn.ReLU(inplace=True),
            nn.Conv3d(cout, cout, 3, padding=1, bias=False), nn.InstanceNorm3d(cout, affine=True), nn.ReLU(inplace=True),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


class BoundaryUNet3D(nn.Module):
    """Three classes per voxel: background, inside a nucleus, nucleus boundary."""

    def __init__(self, base: int = CONFIG["model"]["base_channels"], levels: int = CONFIG["model"]["levels"],
                 first_pool: tuple[int, int, int] = tuple(CONFIG["model"]["first_pool"])) -> None:
        super().__init__()
        ch = [base * 2**i for i in range(levels + 1)]
        self.pools = [tuple(first_pool)] + [(2, 2, 2)] * (levels - 1)
        self.down = nn.ModuleList([Block(1, ch[0])] + [Block(ch[i], ch[i + 1]) for i in range(levels)])
        self.up = nn.ModuleList([nn.ConvTranspose3d(ch[i + 1], ch[i], self.pools[i], stride=self.pools[i]) for i in range(levels)])
        self.merge = nn.ModuleList([Block(2 * ch[i], ch[i]) for i in range(levels)])
        self.head = nn.Conv3d(ch[0], 3, 1)

    def multiple(self) -> np.ndarray:
        """Each side of the input must be a multiple of these (z, y, x)."""
        return np.prod(np.array(self.pools), axis=0)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        skips = []
        for i, block in enumerate(self.down):
            x = block(x)
            if i < len(self.pools):
                skips.append(x)
                x = nn.functional.max_pool3d(x, self.pools[i])
        for i in reversed(range(len(self.up))):
            x = self.merge[i](torch.cat([self.up[i](x), skips[i]], 1))
        return self.head(x)


def normalise(volume: np.ndarray) -> np.ndarray:
    lo, hi = np.percentile(volume, [1, 99.8])
    return np.clip((volume.astype(np.float32) - lo) / max(float(hi - lo), 1e-6), 0, 1).astype(np.float32)


def boundary_target(labels: np.ndarray) -> np.ndarray:
    """Background 0; a voxel of a nucleus whose 6-neighbourhood touches another label or background is boundary 2; else 1."""
    labels = labels.astype(np.int64)
    edge = np.zeros(labels.shape, bool)
    for axis in range(3):
        for shift in (1, -1):
            other = np.roll(labels, shift, axis=axis)
            sl = [slice(None)] * 3
            sl[axis] = slice(0, 1) if shift == 1 else slice(-1, None)
            other[tuple(sl)] = labels[tuple(sl)]  # do not wrap around the volume edge
            edge |= (labels != other)
    out = np.where(labels > 0, INSIDE, BACKGROUND).astype(np.uint8)
    out[(labels > 0) & edge] = BOUNDARY
    return out


def decode(prob: np.ndarray, settings: dict = CONFIG["decode"]) -> np.ndarray:
    """prob: (3, Z, Y, X) softmax. Returns integer labels, one per nucleus."""
    from skimage.segmentation import watershed

    inside = prob[INSIDE]
    seeds = ndi.binary_erosion(inside > 0.5, structure=ndi.generate_binary_structure(3, 1))
    markers, n = ndi.label(seeds, structure=np.ones((3, 3, 3), bool))
    if n:
        size = np.bincount(markers.ravel(), minlength=n + 1)
        keep = size >= 30
        keep[0] = False
        lut = np.zeros(n + 1, np.int32)
        lut[keep] = np.arange(1, int(keep.sum()) + 1)
        markers = lut[markers]
    mask = (prob[INSIDE] + prob[BOUNDARY]) > 0.5
    labels = watershed(1.0 - inside, markers, mask=mask)
    size = np.bincount(labels.ravel())
    small = np.flatnonzero(size < settings["min_volume_voxels"])
    labels[np.isin(labels, small[small > 0])] = 0
    _, labels = np.unique(labels, return_inverse=True)
    return labels.reshape(prob.shape[1:]).astype(np.int32)


@torch.no_grad()
def predict_probabilities(model: BoundaryUNet3D, volume: np.ndarray, tile=(32, 128, 128), overlap=(8, 32, 32)) -> np.ndarray:
    """Tiled prediction with bounded memory. Overlapping tiles are averaged."""
    model.eval()
    x = normalise(volume)
    m = model.multiple()
    pad = [(0, int((-s) % k)) for s, k in zip(x.shape, m)]
    x = np.pad(x, pad, mode="reflect")
    tile = [min(int(t), s) for t, s in zip(tile, x.shape)]
    tile = [t - t % k for t, k in zip(tile, m)]
    out = np.zeros((3,) + x.shape, np.float32)
    weight = np.zeros(x.shape, np.float32)
    starts = [sorted({*range(0, max(s - t, 0) + 1, max(t - o, 1)), max(s - t, 0)}) for s, t, o in zip(x.shape, tile, overlap)]
    for z in starts[0]:
        for y in starts[1]:
            for xx in starts[2]:
                block = torch.from_numpy(x[z:z + tile[0], y:y + tile[1], xx:xx + tile[2]][None, None].copy())
                p = torch.softmax(model(block), 1)[0].numpy()
                out[:, z:z + tile[0], y:y + tile[1], xx:xx + tile[2]] += p
                weight[z:z + tile[0], y:y + tile[1], xx:xx + tile[2]] += 1
    out /= weight
    return out[:, : volume.shape[0], : volume.shape[1], : volume.shape[2]]


def segment(model: BoundaryUNet3D, volume: np.ndarray) -> np.ndarray:
    return decode(predict_probabilities(model, volume))
