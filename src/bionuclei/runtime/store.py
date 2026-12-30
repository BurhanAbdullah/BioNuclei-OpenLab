"""Encrypted storage for the runtime workspace.

Images sent by the browser and the files a tool writes are kept encrypted with
AES-256-GCM (the `cryptography` library). The key is 32 random bytes in
<workspace>/runtime.key, readable by the owner only. A file is decrypted only into
<workspace>/scratch/<call> for the length of one tool call, then deleted. Image ids
are the SHA-256 of the original bytes, so the same image always has the same id.

What this protects: files copied off the disk without the key, backups, and other
users of the computer. What it does not protect: someone who can read the key file,
which is anyone logged in as the same user. That limit is stated in the docs.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import shutil
import stat
import time
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ID_RE = re.compile(r"^[0-9a-f]{64}$")
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
MAGIC = b"BNRT1"


def _private_dir(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    try:
        path.chmod(0o700)
    except OSError:  # pragma: no cover - Windows keeps its own ACLs
        pass
    return path


class EncryptedStore:
    def __init__(self, workspace: Path):
        self.root = _private_dir(Path(workspace).expanduser().resolve())
        self.images = _private_dir(self.root / "images")
        self.jobs = _private_dir(self.root / "jobs")
        self.scratch = _private_dir(self.root / "scratch")
        key_path = self.root / "runtime.key"
        if not key_path.exists():
            fd = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as f:
                f.write(AESGCM.generate_key(bit_length=256))
        if os.name == "posix" and stat.S_IMODE(key_path.stat().st_mode) & 0o077:
            raise PermissionError(f"{key_path} can be read by other users. Run: chmod 600 {key_path}")
        self._aes = AESGCM(key_path.read_bytes())
        for leftover in self.scratch.iterdir():  # a crash may leave decrypted copies behind
            shutil.rmtree(leftover, ignore_errors=True)

    # ---- bytes ----
    def _seal(self, data: bytes, label: str) -> bytes:
        nonce = secrets.token_bytes(12)
        return MAGIC + nonce + self._aes.encrypt(nonce, data, label.encode())

    def _open(self, blob: bytes, label: str) -> bytes:
        if not blob.startswith(MAGIC):
            raise ValueError("not a runtime file")
        nonce, body = blob[len(MAGIC):len(MAGIC) + 12], blob[len(MAGIC) + 12:]
        return self._aes.decrypt(nonce, body, label.encode())  # raises InvalidTag if changed

    # ---- images ----
    def put_image(self, data: bytes, name: str) -> dict:
        digest = hashlib.sha256(data).hexdigest()
        safe = re.sub(r"[^A-Za-z0-9._-]", "_", Path(name).name)[:100] or "image.tif"
        meta = {"image_id": digest, "name": safe, "bytes": len(data), "stored": time.time()}
        (self.images / f"{digest}.bin").write_bytes(self._seal(data, f"image:{digest}"))
        (self.images / f"{digest}.json").write_bytes(self._seal(json.dumps(meta).encode(), f"meta:{digest}"))
        return meta

    def image_meta(self, image_id: str) -> dict:
        self._check_id(image_id)
        path = self.images / f"{image_id}.json"
        if not path.exists():
            raise FileNotFoundError("unknown image id")
        return json.loads(self._open(path.read_bytes(), f"meta:{image_id}"))

    def materialise_image(self, image_id: str, call_dir: Path) -> Path:
        """Decrypt an image into a call's scratch folder and check its hash."""
        meta = self.image_meta(image_id)
        data = self._open((self.images / f"{image_id}.bin").read_bytes(), f"image:{image_id}")
        if hashlib.sha256(data).hexdigest() != image_id:
            raise ValueError("stored image does not match its id")
        out = call_dir / meta["name"]
        out.write_bytes(data)
        return out

    def delete_image(self, image_id: str) -> bool:
        self._check_id(image_id)
        found = False
        for suffix in (".bin", ".json"):
            p = self.images / f"{image_id}{suffix}"
            if p.exists():
                p.unlink()
                found = True
        return found

    # ---- scratch and job outputs ----
    def new_call_dir(self) -> Path:
        return _private_dir(self.scratch / secrets.token_hex(8))

    def seal_outputs(self, job_id: str, folder: Path) -> list[str]:
        """Encrypt every file a tool wrote, keep them under jobs/<job_id>, delete the plain copies."""
        dest = _private_dir(self.jobs / job_id)
        names = []
        for f in sorted(folder.rglob("*")):
            if f.is_file():
                rel = "__".join(f.relative_to(folder).parts)
                if not NAME_RE.match(rel):
                    continue
                (dest / f"{rel}.enc").write_bytes(self._seal(f.read_bytes(), f"job:{job_id}:{rel}"))
                names.append(rel)
        shutil.rmtree(folder, ignore_errors=True)
        return names

    def read_output(self, job_id: str, name: str) -> bytes:
        if not NAME_RE.match(job_id) or not NAME_RE.match(name):
            raise FileNotFoundError("bad name")
        path = self.jobs / job_id / f"{name}.enc"
        if not path.is_file():
            raise FileNotFoundError("no such output")
        return self._open(path.read_bytes(), f"job:{job_id}:{name}")

    def materialise_output(self, job_id: str, name: str, call_dir: Path) -> Path:
        out = call_dir / name
        out.write_bytes(self.read_output(job_id, name))
        return out

    def delete_job(self, job_id: str) -> bool:
        if not NAME_RE.match(job_id):
            return False
        path = self.jobs / job_id
        if path.is_dir():
            shutil.rmtree(path)
            return True
        return False

    def purge_older_than(self, hours: float) -> int:
        cutoff, n = time.time() - hours * 3600, 0
        for p in list(self.images.glob("*.bin")) + [d for d in self.jobs.iterdir() if d.is_dir()]:
            if p.stat().st_mtime < cutoff:
                if p.is_dir():
                    shutil.rmtree(p)
                else:
                    p.unlink()
                    p.with_suffix(".json").unlink(missing_ok=True)
                n += 1
        return n

    @staticmethod
    def _check_id(image_id: str) -> None:
        if not ID_RE.match(str(image_id)):
            raise ValueError("image id must be 64 hex characters")
