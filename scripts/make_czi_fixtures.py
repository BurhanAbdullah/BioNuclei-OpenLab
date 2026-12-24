"""Write the small CZI files that tests/test_browser_formats.py reads, with Zeiss's pylibCZIrw
(LGPL-3, used only here, not shipped). The pixels are random and synthetic; each file's exact pixels
are saved next to it as .npy. Run: python scripts/make_czi_fixtures.py"""
from pathlib import Path

import numpy as np
from pylibCZIrw import czi as pyczi

OUT = Path(__file__).resolve().parents[1] / "tests" / "data" / "czi"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(7)
    for name, dtype, comp in [("plain", np.uint16, None), ("zstd0", np.uint16, "zstd0:ExplicitLevel=2"),
                              ("zstd1", np.uint16, "zstd1:ExplicitLevel=2;PreProcess=HiLoByteUnpack"),
                              ("u8", np.uint8, None), ("f32", np.float32, None)]:
        shape = (2, 3, 2, 37, 53)
        a = (rng.random(shape, dtype=np.float32) * 1000) if dtype == np.float32 else rng.integers(0, 255 if dtype == np.uint8 else 65535, shape).astype(dtype)
        with pyczi.create_czi(str(OUT / f"{name}.czi"), exist_ok=True, compression_options=comp) as w:
            for t in range(2):
                for z in range(3):
                    for c in range(2):
                        w.write(a[t, z, c], plane={"T": t, "Z": z, "C": c})
            w.write_metadata(channel_names={0: "DAPI", 1: "Cy5"}, scale_x=1.5e-7, scale_y=1.5e-7, scale_z=4e-7)
        np.save(OUT / f"{name}.npy", a)
    tiles, full = rng.integers(0, 4000, (4, 30, 40)).astype(np.uint16), np.zeros((60, 80), np.uint16)
    with pyczi.create_czi(str(OUT / "mosaic.czi"), exist_ok=True) as w:
        for k, (y, x) in enumerate([(0, 0), (0, 40), (30, 0), (30, 40)]):
            w.write(tiles[k], plane={"C": 0}, location=(x, y))
            full[y:y + 30, x:x + 40] = tiles[k]
        w.write_metadata(channel_names={0: "DAPI"})
    np.save(OUT / "mosaic.npy", full[None, None, None])


if __name__ == "__main__":
    main()
