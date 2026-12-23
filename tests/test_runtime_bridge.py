"""Local runtime bridge, end to end: real HTTP gate, real MCP subprocess (a stand-in server)."""
from __future__ import annotations

import sys
import time
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("mcp")
pytest.importorskip("cryptography")
tifffile = pytest.importorskip("tifffile")
from fastapi.testclient import TestClient  # noqa: E402

from bionuclei.runtime.app import RuntimeConfig, create_app  # noqa: E402

SITE = "https://burhanabdullah.github.io"
FAKE = [sys.executable, str(Path(__file__).with_name("runtime_fake_mcp.py"))]


def tiff_bytes(tmp_path, name="cells.tif"):
    p = tmp_path / name
    tifffile.imwrite(p, np.arange(64 * 48, dtype=np.uint16).reshape(48, 64))
    return p.read_bytes()


@pytest.fixture
def runtime(tmp_path):
    codes = []
    ckpt = tmp_path / "model" / "fake.pt"
    ckpt.parent.mkdir()
    ckpt.write_bytes(b"weights")
    cfg = RuntimeConfig(workspace=tmp_path / "ws", port=47615, checkpoint=ckpt, mcp_command=FAKE,
                        on_code=lambda code, reason: codes.append(code))
    with TestClient(create_app(cfg), base_url="http://127.0.0.1:47615", headers={"Origin": SITE}) as client:
        client.codes = codes
        yield client


def pair(client):
    token = client.post("/v1/pair", json={"code": client.codes[-1]}).json()["token"]
    client.headers["Authorization"] = f"Bearer {token}"
    return token


def wait(client, job_id, limit=60):
    end = time.time() + limit
    while time.time() < end:
        job = client.get(f"/v1/jobs/{job_id}").json()
        if job["state"] not in ("queued", "running"):
            return job
        time.sleep(0.2)
    raise AssertionError("job did not finish")


def test_gate_refuses_strangers(runtime):
    assert runtime.get("/v1/status").json()["biomcp"]["connected"]
    assert runtime.get("/v1/tools").status_code == 401
    assert runtime.get("/v1/status", headers={"Origin": "https://evil.example"}).status_code == 403
    assert runtime.get("/v1/status", headers={"Host": "rebind.example:47615"}).status_code == 421
    pre = runtime.options("/v1/jobs", headers={"Access-Control-Request-Method": "POST",
                                                "Access-Control-Request-Private-Network": "true"})
    assert pre.headers["access-control-allow-private-network"] == "true"
    assert pre.headers["access-control-allow-origin"] == SITE
    assert runtime.post("/v1/pair", json={"code": "AAAA-AAAA-AAAA"}).status_code == 403
    token = pair(runtime)
    assert runtime.get("/v1/tools").status_code == 200
    other = runtime.get("/v1/tools", headers={"Origin": "http://127.0.0.1:9", "Authorization": f"Bearer {token}"})
    assert other.status_code in (401, 403)
    assert runtime.post("/v1/jobs", content=b"tool=x", headers={"Content-Type": "text/plain"}).status_code == 415


def test_tools_run_through_mcp_with_typed_arguments(runtime, tmp_path):
    pair(runtime)
    listed = {t["name"]: t for t in runtime.get("/v1/tools").json()["tools"]}
    assert listed["inspect_image"]["available"] and listed["inspect_image"]["permission"] == "read"
    assert listed["predict_image"]["permission"] == "compute"
    assert not listed["evaluate_image"]["available"], "the stand-in server has no evaluate_image"
    image_id = runtime.post("/v1/images", content=tiff_bytes(tmp_path), headers={"X-Image-Name": "cells.tif"}).json()["image_id"]
    assert runtime.post("/v1/images", content=b"not a tiff").status_code == 415
    assert runtime.post("/v1/jobs", json={"tool": "inspect_image", "arguments": {"input_path": "/etc/passwd"}}).status_code == 422
    assert runtime.post("/v1/jobs", json={"tool": "run_shell", "arguments": {}}).status_code == 404
    job = runtime.post("/v1/jobs", json={"tool": "inspect_image", "arguments": {"image_id": image_id}}).json()
    done = wait(runtime, job["job_id"])
    assert done["state"] == "succeeded", done
    assert done["result"].get("shape") == [48, 64], done["result"]
    assert runtime.post("/v1/jobs", json={"tool": "predict_image", "arguments": {"image_id": image_id}}).status_code == 403
    job = runtime.post("/v1/jobs", json={"tool": "predict_image", "arguments": {"image_id": image_id}, "approved": True}).json()
    done = wait(runtime, job["job_id"])
    assert done["state"] == "succeeded" and done["outputs"] == ["results.json", "segmentation_mask.tif"]
    assert str(tmp_path) not in str(done["result"]), "no local paths reach the browser"
    assert done["provenance"]["approved_by_user"] and len(done["provenance"]["model_sha256"]) == 64
    assert done["provenance"]["device"] == "cpu", "CPU is the default when no GPU was detected"
    assert runtime.get("/v1/status").json()["hardware"]["device"] == "cpu"
    assert runtime.get(f"/v1/jobs/{job['job_id']}/files/results.json").json() == {"n_instances": done["result"]["n_instances"]}
    assert runtime.get(f"/v1/jobs/{job['job_id']}/files/..%2Fruntime.key").status_code == 404
    audit = (tmp_path / "ws" / "audit.jsonl").read_text()
    assert "job_finished" in audit and "cells.tif" not in audit, "the audit log names no files"


def test_cancel_stops_the_step_and_the_server_comes_back(runtime, tmp_path):
    pair(runtime)
    slow = runtime.post("/v1/images", content=tiff_bytes(tmp_path, "x.tif"), headers={"X-Image-Name": "slow.tif"}).json()["image_id"]
    job = runtime.post("/v1/jobs", json={"tool": "inspect_image", "arguments": {"image_id": slow}}).json()
    time.sleep(1.0)
    runtime.post(f"/v1/jobs/{job['job_id']}/cancel")
    done = wait(runtime, job["job_id"], 20)
    assert done["state"] == "cancelled" and "restarted" in done["error"]
    fast = runtime.post("/v1/images", content=tiff_bytes(tmp_path, "y.tif") + b"\0", headers={"X-Image-Name": "ok.tif"}).json()["image_id"]
    again = wait(runtime, runtime.post("/v1/jobs", json={"tool": "inspect_image", "arguments": {"image_id": fast}}).json()["job_id"], 60)
    assert again["state"] == "succeeded"
    assert runtime.get("/v1/status").json()["biomcp"]["restarts"] >= 1


def test_unpair_ends_the_session(runtime):
    pair(runtime)
    assert runtime.post("/v1/unpair").status_code == 200
    assert runtime.get("/v1/tools").status_code == 401


def test_errors_do_not_echo_exception_text_inputs_or_paths(tmp_path):
    """CodeQL py/stack-trace-exposure: answers name the field, never the exception text or a local path."""
    from bionuclei.runtime.app import _bad_request
    from pydantic import BaseModel, ValidationError

    class M(BaseModel):
        image_id: str

    try:
        M.model_validate({"image_id": {"secret": "/home/me/private.tif"}})
    except ValidationError as exc:
        body = _bad_request(exc).body.decode()
    assert "image_id" in body and "/home/me" not in body and "Traceback" not in body
    body = _bad_request(ValueError("/home/me/x.tif is broken")).body.decode()
    assert "/home/me" not in body and "not_json" in body
