"""/health reports which model file is running and whether it is the released checkpoint. Report only."""
from __future__ import annotations

import hashlib

from fastapi.testclient import TestClient

from bionuclei import checkpoint_identity as ci


def test_digest_and_release_flag(tmp_path):
    f = tmp_path / "model.pt"; f.write_bytes(b"not the released model")
    got = ci.checkpoint_identity(f)
    assert got["checkpoint_sha256"] == hashlib.sha256(b"not the released model").hexdigest()
    assert got["checkpoint_bytes"] == 22 and got["checkpoint_matches_release"] is False
    assert got["checkpoint_release"] == "checkpoint-bbbc039-v1"


def test_release_digest_is_recognised(tmp_path, monkeypatch):
    f = tmp_path / "model.pt"; f.write_bytes(b"x")
    monkeypatch.setattr(ci, "RELEASED_SHA256", hashlib.sha256(b"x").hexdigest())
    ci._cache.clear()
    assert ci.checkpoint_identity(f)["checkpoint_matches_release"] is True


def test_missing_or_unset_file_reports_nothing(tmp_path):
    for p in (None, "", tmp_path / "absent.pt", tmp_path):
        got = ci.checkpoint_identity(p)
        assert got["checkpoint_sha256"] is None and got["checkpoint_matches_release"] is False


def test_digest_is_recomputed_when_the_file_changes(tmp_path):
    f = tmp_path / "model.pt"; f.write_bytes(b"one")
    a = ci.checkpoint_identity(f)["checkpoint_sha256"]
    f.write_bytes(b"two!")
    assert ci.checkpoint_identity(f)["checkpoint_sha256"] == hashlib.sha256(b"two!").hexdigest() != a


def test_released_digest_matches_the_repository_record():
    from pathlib import Path
    claude = (Path(__file__).resolve().parents[1] / "CLAUDE.md").read_text()
    assert ci.RELEASED_SHA256 in claude and ci.RELEASED_NAME in claude


def test_health_endpoints_report_it_without_blocking(tmp_path, monkeypatch):
    f = tmp_path / "model.pt"; f.write_bytes(b"some other model")
    monkeypatch.setenv("BIONUCLEI_CHECKPOINT", str(f))
    from webapp.app import app as api
    from webapp.community_app import app as community
    for app in (api, community):
        h = TestClient(app).get("/health").json()
        assert h["status"] == "ok"  # report only: a different file does not make the server unhealthy
        assert h["checkpoint_sha256"] == hashlib.sha256(b"some other model").hexdigest()
        assert h["checkpoint_matches_release"] is False
