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
import urllib.request
import zipfile
from pathlib import Path

URL = "https://zenodo.org/records/6460303/files/mskcc_confocal.zip?download=1"
README = "https://zenodo.org/records/6460303/files/README.md?download=1"
SIZE = None  # read from the server


class HttpRange:
    """A read-only, seekable file over HTTP range requests, enough for zipfile."""

    def __init__(self, url: str):
        self.url, self.pos, self.fetched = url, 0, 0
        # Ask for one byte. A 206 answer with Content-Range proves ranges work, whatever the headers claim.
        req = urllib.request.Request(url, headers={"Range": "bytes=0-0"})
        with urllib.request.urlopen(req, timeout=60) as r:  # noqa: S310 - fixed https URL
            cr = r.headers.get("Content-Range", "")
            if r.status != 206 or "/" not in cr:
                sys.exit(f"The server answered {r.status} without a byte range, so the archive cannot be read in parts.")
            self.size = int(cr.rsplit("/", 1)[1])
            self.url = r.geturl()  # read from where the download link leads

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
        if n == 0 or self.pos >= self.size:
            return b""
        end = min(self.pos + n, self.size) - 1
        req = urllib.request.Request(self.url, headers={"Range": f"bytes={self.pos}-{end}"})
        with urllib.request.urlopen(req, timeout=300) as r:  # noqa: S310 - fixed https URL
            if r.status != 206:
                sys.exit(f"Expected a partial answer (206), got {r.status}.")
            data = r.read()
        self.pos += len(data)
        self.fetched += len(data)
        return data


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
