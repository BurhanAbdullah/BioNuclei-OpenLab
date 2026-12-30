"""Which model file a server is running: its SHA-256, and whether it is the released checkpoint.

Report only. A mismatch is shown on /health; it does not yet block inference, because the file on the
live server is placed outside this repository and its digest has not been confirmed from here. Blocking
can follow once /health shows the released digest in production (see docs/DECISIONS_NEEDED.md)."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path

RELEASED_NAME = "checkpoint-bbbc039-v1"
RELEASED_SHA256 = "7209a6990514380804210292ac208b0f3b0b0a054338a145e1916044762d7c92"

_cache: dict[tuple[str, int, int], str] = {}


def file_sha256(path: Path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while block := f.read(chunk):
            h.update(block)
    return h.hexdigest()


def checkpoint_identity(path: str | os.PathLike | None) -> dict[str, object]:
    """{'checkpoint_sha256', 'checkpoint_bytes', 'checkpoint_matches_release', 'checkpoint_release'}.
    The digest is computed once per file version (path, size, modification time)."""
    out: dict[str, object] = {"checkpoint_release": RELEASED_NAME, "checkpoint_sha256": None,
                              "checkpoint_bytes": None, "checkpoint_matches_release": False}
    if not path:
        return out
    p = Path(path).expanduser()
    try:
        st = p.stat()
    except OSError:
        return out
    if not p.is_file():
        return out
    key = (str(p.resolve()), st.st_size, st.st_mtime_ns)
    digest = _cache.get(key)
    if digest is None:
        try:
            digest = file_sha256(p)
        except OSError:
            return out
        _cache.clear(); _cache[key] = digest
    out.update(checkpoint_sha256=digest, checkpoint_bytes=st.st_size, checkpoint_matches_release=digest == RELEASED_SHA256)
    return out
