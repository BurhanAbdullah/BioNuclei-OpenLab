"""E12 data step: read only the small files (lineages, README) of the C. elegans tracking archive.

Dataset: Santella, Kovacevic, Bao and Hirsch, "3D+time nuclei tracking dataset of confocal fluorescence
microscopy time series of C. elegans embryos", Zenodo 10.5281/zenodo.6460303, CC BY 4.0.

The archive is one 26.1 GB zip. This script never downloads it. It reads the zip's directory with HTTP
range requests, writes the full listing, and extracts only members below --max-mb (default 200 MB), which
are the track and lineage files, not the image volumes. Every member's CRC is checked by zipfile.

    python scripts/fetch_e12_tracks.py --to data/e12
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

URL = "https://zenodo.org/records/6460303/files/mskcc_confocal.zip?download=1"
README = "https://zenodo.org/records/6460303/files/README.md?download=1"
SIZE = None  # read from the server


BLOCK = 4 << 20  # read in 4 MB blocks: zipfile asks for many tiny pieces


class HttpRange:
    """A read-only, seekable file over HTTP range requests, enough for zipfile. Reads whole blocks and keeps
    the last few, retries with backoff, and starts again from the original link after a failure, because the
    link may redirect to a temporary address that expires."""

    def __init__(self, url: str):
        self.origin, self.pos, self.fetched, self.blocks = url, 0, 0, {}
        self.url = url
        self._get(0, 0)
        self.size = self._total

    def _get(self, start: int, end: int) -> bytes:
        for attempt in range(6):
            try:
                req = urllib.request.Request(self.url, headers={"Range": f"bytes={start}-{end}"})
                with urllib.request.urlopen(req, timeout=300) as r:  # noqa: S310 - fixed https URL
                    cr = r.headers.get("Content-Range", "")
                    if r.status != 206 or "/" not in cr:
                        sys.exit(f"The server answered {r.status} without a byte range, so the archive cannot be read in parts.")
                    self._total = int(cr.rsplit("/", 1)[1])
                    if self.url == self.origin:
                        self.url = r.geturl()
                    data = r.read()
                    self.fetched += len(data)
                    return data
            except (urllib.error.URLError, TimeoutError, ConnectionError) as err:
                if attempt == 5:
                    raise
                print(f"range {start}-{end}: {err}; trying again", file=sys.stderr)
                self.url = self.origin
                time.sleep(5 * 2 ** attempt)
        raise RuntimeError("unreachable")

    def _block(self, k: int) -> bytes:
        if k not in self.blocks:
            if len(self.blocks) >= 8:
                self.blocks.pop(next(iter(self.blocks)))
            self.blocks[k] = self._get(k * BLOCK, min((k + 1) * BLOCK, self.size) - 1)
        return self.blocks[k]

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self.pos

    def seek(self, offset: int, whence: int = 0) -> int:
        self.pos = {0: offset, 1: self.pos + offset, 2: self.size + offset}[whence]
        return self.pos

    def read(self, n: int = -1) -> bytes:
        if n is None or n < 0:
            n = self.size - self.pos
        n = max(0, min(n, self.size - self.pos))
        out = bytearray()
        while n > 0:
            k, off = divmod(self.pos, BLOCK)
            chunk = self._block(k)[off:off + n]
            out += chunk
            self.pos += len(chunk)
            n -= len(chunk)
        return bytes(out)


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--to", type=Path, default=Path("data/e12"))
    ap.add_argument("--max-mb", type=float, default=200.0)
    a = ap.parse_args(argv)
    a.to.mkdir(parents=True, exist_ok=True)
    urllib.request.urlretrieve(README, a.to / "README.md")  # noqa: S310 - fixed https URL
    src = HttpRange(URL)
    with zipfile.ZipFile(src) as z:
        infos = z.infolist()
        listing = [{"name": i.filename, "bytes": i.file_size, "compressed": i.compress_size, "crc": f"{i.CRC:08x}"} for i in infos]
        (a.to / "listing.json").write_text(json.dumps({"archive_bytes": src.size, "members": listing}, indent=1), encoding="utf-8")
        small = [i for i in infos if not i.is_dir() and i.file_size <= a.max_mb * 1e6 and not i.filename.lower().endswith((".tif", ".tiff", ".klb", ".h5", ".zarr"))]
        for i in small:
            target = (a.to / "tracks" / i.filename).resolve()
            if not str(target).startswith(str((a.to / "tracks").resolve())):
                sys.exit(f"Unsafe path in archive: {i.filename}")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(z.read(i))  # zipfile checks the CRC
    print(f"archive {src.size / 1e9:.1f} GB, {len(infos)} members, extracted {len(small)} small files, read {src.fetched / 1e6:.1f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
