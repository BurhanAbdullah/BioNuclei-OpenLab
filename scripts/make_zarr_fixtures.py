"""Write the small OME-Zarr datasets that tests/test_ome_zarr_reader.py reads, with the official writers:
ome-zarr (BSD-2), zarr (MIT) and numcodecs (MIT), used only here, not shipped. The pixels are random and
SYNTHETIC; the exact full-resolution pixels of each dataset are saved next to it as .npy.
Run: python scripts/make_zarr_fixtures.py"""
from __future__ import annotations

import json
import shutil
from pathlib import Path

import numpy as np
import zarr
from ome_zarr.format import FormatV04, FormatV05
from ome_zarr.writer import write_image

OUT = Path(__file__).resolve().parents[1] / "tests" / "data" / "zarr"


def codecs_v2(kind):
    from numcodecs import GZip, Zlib, Zstd, Blosc
    return {"none": None, "gzip": GZip(level=5), "zlib": Zlib(level=5), "zstd": Zstd(level=3),
            "blosc-zstd": Blosc(cname="zstd", clevel=5, shuffle=Blosc.SHUFFLE),
            "blosc-lz4": Blosc(cname="lz4", clevel=5, shuffle=Blosc.BITSHUFFLE),
            "blosc-lz4hc": Blosc(cname="lz4hc", clevel=5, shuffle=Blosc.NOSHUFFLE),
            "blosc-zlib": Blosc(cname="zlib", clevel=5, shuffle=Blosc.SHUFFLE),
            "blosc-blosclz": Blosc(cname="blosclz", clevel=5, shuffle=Blosc.SHUFFLE)}[kind]


def codecs_v3(kind):
    from zarr.codecs import BloscCodec, GzipCodec, ZstdCodec
    return {"none": None, "gzip": GzipCodec(level=5), "zstd": ZstdCodec(level=3),
            "blosc-zstd": BloscCodec(cname="zstd", clevel=5, shuffle="shuffle"),
            "blosc-lz4": BloscCodec(cname="lz4", clevel=5, shuffle="bitshuffle")}[kind]


CASES = [
    # name, format, axes, shape, dtype, compressor, chunks, scale, units, channel labels
    ("v04_cyx_blosc_zstd", "0.4", "cyx", (3, 45, 61), "uint16", "blosc-zstd", (1, 16, 32), {"y": 0.325, "x": 0.325}, {"y": "micrometer", "x": "micrometer"}, ["DAPI", "FITC", "Cy5"]),
    ("v04_tczyx_lz4_bitshuffle", "0.4", "tczyx", (2, 2, 3, 20, 27), "uint16", "blosc-lz4", (1, 1, 2, 8, 8), {"t": 30.0, "z": 1.5, "y": 0.2, "x": 0.2}, {"t": "second", "z": "micrometer", "y": "micrometer", "x": "micrometer"}, ["H2B", "Tubulin"]),
    ("v04_zyx_u8_gzip", "0.4", "zyx", (4, 33, 33), "uint8", "gzip", (2, 33, 16), {"z": 0.5, "y": 65.0, "x": 65.0}, {"z": "micrometer", "y": "nanometer", "x": "nanometer"}, None),
    ("v04_yx_f32_zlib", "0.4", "yx", (30, 41), "float32", "zlib", (16, 16), None, None, None),
    ("v04_cyx_lz4hc_noshuffle", "0.4", "cyx", (2, 25, 19), "uint16", "blosc-lz4hc", (1, 10, 10), None, None, None),
    ("v04_cyx_blosc_zlib_int16", "0.4", "cyx", (2, 17, 23), "int16", "blosc-zlib", (2, 8, 8), None, None, None),
    ("v04_tyx_raw", "0.4", "tyx", (3, 12, 14), "uint16", "none", (1, 12, 14), {"t": 2.0}, {"t": "second"}, None),
    ("v04_yx_zstd", "0.4", "yx", (21, 21), "uint16", "zstd", (8, 8), None, None, None),
    ("v04_yx_blosclz", "0.4", "yx", (16, 16), "uint16", "blosc-blosclz", (8, 8), None, None, None),
    ("v05_czyx_zstd", "0.5", "czyx", (2, 3, 26, 35), "uint16", "zstd", (1, 1, 16, 16), {"z": 2.0, "y": 0.5, "x": 0.5}, {"z": "micrometer", "y": "micrometer", "x": "micrometer"}, ["DAPI", "Cy5"]),
    ("v05_cyx_blosc_lz4", "0.5", "cyx", (2, 30, 22), "uint8", "blosc-lz4", (1, 16, 16), None, None, ["A", "B"]),
    ("v05_yx_gzip_f32", "0.5", "yx", (18, 29), "float32", "gzip", (9, 10), None, None, None),
    ("v05_tyx_raw", "0.5", "tyx", (2, 11, 13), "uint16", "none", (1, 11, 13), {"t": 5.0}, {"t": "second"}, None),
]


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    rng = np.random.default_rng(11)
    for name, fmt, axes, shape, dtype, comp, chunks, scale, units, labels in CASES:
        dt = np.dtype(dtype)
        a = (rng.random(shape, dtype=np.float32) * 1000).astype(dt) if dt.kind == "f" else rng.integers(np.iinfo(dt).min if dt.kind == "i" else 0, min(np.iinfo(dt).max, 60000), shape).astype(dt)
        path = OUT / f"{name}.zarr"
        v5 = fmt == "0.5"
        root = zarr.open_group(str(path), mode="w", zarr_format=3 if v5 else 2)
        c = codecs_v3(comp) if v5 else codecs_v2(comp)
        opts = {"chunks": chunks}
        if v5:
            opts["compressors"] = [c] if c else None
        else:
            opts["compressor"] = c
        write_image(a, root, axes=axes, fmt=FormatV05() if v5 else FormatV04(), storage_options=opts,
                    scale_factors=[2] if min(shape[-2:]) >= 20 else [], scale=scale, axes_units=units)
        if labels:  # channel labels, where the OME-NGFF spec puts them: "omero" (inside "ome" for 0.5)
            omero = {"channels": [{"label": n, "color": "FFFFFF", "active": True, "window": {"start": 0, "end": 1000, "min": 0, "max": 65535}} for n in labels]}
            if v5:
                ome = dict(root.attrs["ome"]); ome["omero"] = omero; root.attrs["ome"] = ome
            else:
                root.attrs["omero"] = omero
        np.save(OUT / f"{name}.npy", a)
        print(name, sorted(p.name for p in path.iterdir()))
    # Refusal fixtures. A sharded zarr v3 array, and blosclz on smooth (compressible) pixels, so the data is
    # really blosclz-compressed rather than stored as-is.
    a = np.tile(np.arange(64, dtype=np.uint16), (64, 1))
    root = zarr.open_group(str(OUT / "v05_sharded.zarr"), mode="w", zarr_format=3)
    write_image(a, root, axes="yx", fmt=FormatV05(), scale_factors=[], storage_options={"chunks": (16, 16), "shards": (32, 32)})
    root = zarr.open_group(str(OUT / "v04_blosclz_compressed.zarr"), mode="w", zarr_format=2)
    from numcodecs import Blosc
    write_image(a, root, axes="yx", fmt=FormatV04(), scale_factors=[], storage_options={"chunks": (64, 64), "compressor": Blosc(cname="blosclz", clevel=9, shuffle=Blosc.SHUFFLE)})
    np.save(OUT / "v04_blosclz_compressed.npy", a)
    flags = (OUT / "v04_blosclz_compressed.zarr" / "s0" / "0" / "0").read_bytes()[2]
    assert not flags & 2 and (flags >> 5) == 0, "blosclz fixture must be compressed with blosclz"
    # Small checks that the writers did what the tests assume.
    meta = json.loads((OUT / "v05_czyx_zstd.zarr" / "zarr.json").read_text())
    assert meta["attributes"]["ome"]["version"] == "0.5", meta
    assert (OUT / "v04_cyx_blosc_zstd.zarr" / ".zattrs").exists()


if __name__ == "__main__":
    main()
