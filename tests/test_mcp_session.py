"""A real MCP session over stdio, as an AI assistant would open it."""
from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

pytestmark = pytest.mark.skipif(importlib.util.find_spec("mcp") is None, reason="needs the optional MCP SDK")
ROOT = Path(__file__).resolve().parents[1]


class Session:
    def __init__(self, allowed: str | None):
        env = dict(os.environ, PYTHONPATH=str(ROOT / "src"))
        env.pop("BIOMCP_ALLOWED_ROOTS", None)
        if allowed:
            env["BIOMCP_ALLOWED_ROOTS"] = allowed
        self.p = subprocess.Popen([sys.executable, "-m", "bionuclei.mcp_server"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, text=True, env=env, cwd=ROOT)
        self.n = 0
        self.info = self.call("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}})
        self.send("notifications/initialized", {})

    def send(self, method, params):
        self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "method": method, "params": params}) + "\n")
        self.p.stdin.flush()

    def call(self, method, params):
        self.n += 1
        self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params}) + "\n")
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())["result"]

    def tool(self, name, **args):
        return self.call("tools/call", {"name": name, "arguments": args})

    def close(self):
        self.p.stdin.close()
        self.p.wait(timeout=30)


@pytest.fixture()
def image(tmp_path):
    import tifffile

    img = np.full((64, 64), 10, np.uint16)
    img[20:30, 20:30] = 900
    path = tmp_path / "cells.tif"
    tifffile.imwrite(path, img)
    return path


def test_server_reports_a_version_and_six_tools(tmp_path):
    s = Session(str(tmp_path))
    try:
        assert s.info["serverInfo"]["name"] == "BioImagingMCP-BioNuclei" and s.info["serverInfo"]["version"]
        tools = {t["name"]: t for t in s.call("tools/list", {})["tools"]}
        assert set(tools) == {"inspect_image", "predict_image", "evaluate_image", "compute_instance_metrics", "read_provenance", "load_result_summary"}
        assert tools["predict_image"]["inputSchema"]["required"] == ["input_path", "output_dir"], "the checkpoint defaults to the released model"
        assert "checkpoint" not in tools["evaluate_image"]["inputSchema"]["required"]
    finally:
        s.close()


def test_the_client_is_told_why_a_path_was_refused(image):
    s = Session(None)
    try:
        r = s.tool("inspect_image", input_path=str(image))
        assert r["isError"] and "outside the allowed folders" in r["content"][0]["text"] and "BIOIMAGINGMCP_ALLOWED_ROOTS" in r["content"][0]["text"]
    finally:
        s.close()


def test_inspect_inside_the_allowed_folder_and_a_missing_file(image):
    s = Session(str(image.parent))
    try:
        r = s.tool("inspect_image", input_path=str(image))
        assert not r.get("isError")
        out = json.loads(r["content"][0]["text"])
        assert out["shape"] == [64, 64] and out["max"] == 900.0
        r = s.tool("inspect_image", input_path=str(image.parent / "missing.tif"))
        assert r["isError"] and "not found" in r["content"][0]["text"]
        r = s.tool("predict_image", input_path=str(image), output_dir=str(image.parent / "out"), device="tpu")
        assert r["isError"] and "device must be" in r["content"][0]["text"]
    finally:
        s.close()
