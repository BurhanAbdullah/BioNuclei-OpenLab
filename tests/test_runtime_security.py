"""Local runtime: pairing, sessions, origin rules and the encrypted store. No network."""
from __future__ import annotations

import argparse
import sys
import os
import re

import pytest

pytest.importorskip("cryptography")

from bionuclei.runtime.cli import valid_origin  # noqa: E402
from bionuclei.runtime.security import (  # noqa: E402
    CODE_TTL_S,
    MAX_FAILED_TRIES,
    TOKEN_TTL_S,
    Pairing,
    allowed_hosts,
    new_pairing_code,
    origin_allowed,
)
from bionuclei.runtime.store import EncryptedStore  # noqa: E402
from cryptography.exceptions import InvalidTag  # noqa: E402

SITE = "https://burhanabdullah.github.io"


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def test_codes_are_readable_and_random():
    codes = {new_pairing_code() for _ in range(200)}
    assert len(codes) == 200
    assert all(re.fullmatch(r"[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}", c) for c in codes)


def test_code_works_once_and_tokens_bind_to_the_origin():
    seen = []
    p = Pairing(on_new_code=lambda code, reason: seen.append(reason))
    code = p.code
    token = p.pair(code.lower().replace("-", " "), SITE)  # case and separators do not matter
    assert token and len(token) >= 40
    assert p.pair(code, SITE) is None, "a code works once"
    assert seen == ["start", "used"]
    assert p.check(token, SITE)
    assert not p.check(token, "https://evil.example")
    assert not p.check(token, None)
    assert not p.check("not-a-token", SITE)
    p.revoke(token)
    assert not p.check(token, SITE)


def test_wrong_tries_rotate_the_code():
    reasons = []
    p = Pairing(on_new_code=lambda code, reason: reasons.append(reason))
    first = p.code
    for _ in range(MAX_FAILED_TRIES):
        assert p.pair("AAAA-AAAA-AAAA", SITE) is None
    assert p.code != first and reasons[-1] == "too many failed tries"
    assert p.pair(first, SITE) is None


def test_codes_and_tokens_expire():
    clock = Clock()
    p = Pairing(clock=clock)
    old = p.code
    clock.t += CODE_TTL_S + 1
    assert p.pair(old, SITE) is None
    token = p.pair(p.code, SITE)
    assert p.check(token, SITE)
    clock.t += TOKEN_TTL_S + 1
    assert not p.check(token, SITE)
    assert p.active_sessions == 0


def test_hosts_and_origins():
    assert allowed_hosts(47615) == {"127.0.0.1:47615", "localhost:47615", "[::1]:47615"}
    assert origin_allowed(SITE, {SITE}) and origin_allowed(None, {SITE})
    assert not origin_allowed("https://burhanabdullah.github.io.evil.example", {SITE})
    assert valid_origin("http://127.0.0.1:8000/") == "http://127.0.0.1:8000"
    for bad in ("*", "https://*.example.org", "http://example.org", "https://example.org/path", "file:///tmp"):
        with pytest.raises(argparse.ArgumentTypeError):
            valid_origin(bad)


def test_store_encrypts_detects_tampering_and_keeps_ids(tmp_path):
    store = EncryptedStore(tmp_path / "ws")
    data = b"II*\x00" + os.urandom(5000)
    meta = store.put_image(data, "../../secret name.tif")
    assert meta["name"] == "secret_name.tif"
    raw = (store.images / f"{meta['image_id']}.bin").read_bytes()
    assert data not in raw and data[4:100] not in raw, "stored encrypted"
    call = store.new_call_dir()
    assert store.materialise_image(meta["image_id"], call).read_bytes() == data
    blob = bytearray(raw)
    blob[-1] ^= 1
    (store.images / f"{meta['image_id']}.bin").write_bytes(bytes(blob))
    with pytest.raises(InvalidTag):
        store.materialise_image(meta["image_id"], store.new_call_dir())
    with pytest.raises(ValueError):
        store.image_meta("../etc/passwd")
    if os.name == "posix":
        assert oct((store.root / "runtime.key").stat().st_mode & 0o777) == "0o600"
        assert oct(store.root.stat().st_mode & 0o777) == "0o700"


def test_store_outputs_round_trip_and_refuse_odd_names(tmp_path):
    store = EncryptedStore(tmp_path / "ws")
    out = tmp_path / "out"
    (out / "sub").mkdir(parents=True)
    (out / "results.json").write_text('{"n": 3}')
    (out / "sub" / "mask.tif").write_bytes(b"II*\x00abc")
    names = store.seal_outputs("a" * 32, out)
    assert sorted(names) == ["results.json", "sub__mask.tif"]
    assert not out.exists()
    assert store.read_output("a" * 32, "results.json") == b'{"n": 3}'
    for bad in ("../runtime.key", "x/y", ""):
        with pytest.raises(FileNotFoundError):
            store.read_output("a" * 32, bad)


def test_world_readable_key_is_refused(tmp_path):
    if os.name != "posix":
        pytest.skip("POSIX permissions only")
    EncryptedStore(tmp_path / "ws")
    (tmp_path / "ws" / "runtime.key").chmod(0o644)
    with pytest.raises(PermissionError):
        EncryptedStore(tmp_path / "ws")


def test_device_is_cpu_unless_pytorch_sees_a_cuda_gpu(monkeypatch):
    import types

    from bionuclei.runtime import hardware

    def fake_torch(cuda: bool):
        return types.SimpleNamespace(
            __version__="x", cuda=types.SimpleNamespace(is_available=lambda: cuda, get_device_name=lambda i: "Test GPU"),
            backends=types.SimpleNamespace(mps=types.SimpleNamespace(is_available=lambda: False)))

    monkeypatch.setitem(sys.modules, "torch", fake_torch(False))
    info = hardware.detect("auto")
    assert info["device"] == "cpu" and info["gpu"] is None and info["cpu_cores"]
    with pytest.raises(SystemExit):
        hardware.detect("cuda")
    monkeypatch.setitem(sys.modules, "torch", fake_torch(True))
    assert hardware.detect("auto")["device"] == "cuda"
    assert hardware.detect("cpu")["device"] == "cpu", "the user can always choose the CPU"
    assert "GPU (Test GPU)" in hardware.describe(hardware.detect("auto"))
