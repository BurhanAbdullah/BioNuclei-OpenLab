"""BioMCP security boundary: tools stay inside the allowed folders, and the HTTP server is
localhost-only unless a bearer token protects it. Finding SEC-001 in docs/SECURITY_BASELINE.md."""
from __future__ import annotations

import asyncio
import importlib.util
import json
import os

import pytest

from bionuclei import mcp_server as ms


@pytest.fixture()
def root(tmp_path, monkeypatch):
    allowed = tmp_path / "allowed"
    allowed.mkdir()
    monkeypatch.setenv("BIOMCP_ALLOWED_ROOTS", str(allowed))
    return allowed


def test_paths_inside_the_allowed_folder_are_accepted(root):
    f = root / "a" / "results.json"
    f.parent.mkdir()
    f.write_text("{}")
    assert ms.confined(str(f)) == f.resolve()
    assert ms.confined(str(root / "new_output"), must_exist=False, kind="output") == (root / "new_output").resolve()


@pytest.mark.parametrize("escape", ["../secret.json", "a/../../secret.json"])
def test_dot_dot_cannot_leave_the_allowed_folder(root, escape):
    (root.parent / "secret.json").write_text('{"key": "value"}')
    (root / "a").mkdir(exist_ok=True)
    with pytest.raises(ms.PathNotAllowed):
        ms.confined(str(root / escape))


def test_symbolic_links_cannot_leave_the_allowed_folder(root):
    secret = root.parent / "outside.json"
    secret.write_text('{"key": "value"}')
    link = root / "results.json"
    try:
        os.symlink(secret, link)
    except (OSError, NotImplementedError):
        pytest.skip("symbolic links are not available here")
    with pytest.raises(ms.PathNotAllowed):
        ms.confined(str(link))


def test_absolute_paths_elsewhere_are_refused(root, tmp_path):
    other = tmp_path / "elsewhere.json"
    other.write_text("{}")
    with pytest.raises(ms.PathNotAllowed):
        ms.confined(str(other))
    with pytest.raises(ms.PathNotAllowed):
        ms.confined(str(tmp_path / "out"), must_exist=False, kind="output")


def test_without_configuration_only_the_start_folder_is_allowed(tmp_path, monkeypatch):
    monkeypatch.delenv("BIOMCP_ALLOWED_ROOTS", raising=False)
    monkeypatch.chdir(tmp_path)
    assert ms.allowed_roots() == [tmp_path.resolve()]


class _Refused:
    """Stands in for a tool call the server refused. The SDK raises on tool errors."""
    is_error = True

    def __init__(self, exc: BaseException):
        self.text = f"{exc!r} {exc.__cause__!r}"

    def model_dump(self):
        return {"error": self.text}


def _call(name, args):
    if importlib.util.find_spec("mcp") is None:
        pytest.skip("MCP SDK is an optional dependency")
    server = ms.build_server()
    try:
        return asyncio.run(server.call_tool(name, args))
    except Exception as exc:  # the SDK raises ToolError for a refused call
        return _Refused(exc)


def _is_error(result) -> bool:
    return bool(getattr(result, "is_error", getattr(result, "isError", False)))


def test_read_tools_refuse_json_files_outside_the_allowed_folder(root, tmp_path):
    creds = tmp_path / "credentials.json"
    creds.write_text(json.dumps({"private_key": "do-not-leak"}))
    for tool, arg in (("read_provenance", "provenance_path"), ("load_result_summary", "results_path")):
        result = _call(tool, {arg: str(creds)})
        assert _is_error(result), tool
        assert "do-not-leak" not in json.dumps(result.model_dump(), default=str), tool


def test_read_tools_only_open_their_own_file_names(root):
    other = root / "config.json"
    other.write_text(json.dumps({"token": "do-not-leak"}))
    result = _call("read_provenance", {"provenance_path": str(other)})
    assert _is_error(result)
    good = root / "provenance.json"
    good.write_text(json.dumps({"software": "bionuclei"}))
    ok = _call("read_provenance", {"provenance_path": str(good)})
    assert not _is_error(ok)
    assert "bionuclei" in json.dumps(ok.model_dump(), default=str)


def test_prediction_cannot_write_outside_the_allowed_folder(root, tmp_path):
    image = root / "image.tif"
    image.write_bytes(b"not used")
    ckpt = root / "model.pt"
    ckpt.write_bytes(b"not used")
    result = _call("predict_image", {"input_path": str(image), "checkpoint": str(ckpt), "output_dir": str(tmp_path / "anywhere")})
    assert _is_error(result)
    assert not (tmp_path / "anywhere").exists()


def test_inspect_image_does_not_reveal_the_full_server_path(root):
    import numpy as np
    import tifffile
    f = root / "img.tif"
    tifffile.imwrite(f, np.zeros((4, 5), np.uint16))
    result = _call("inspect_image", {"input_path": str(f)})
    assert not _is_error(result)
    assert str(root) not in json.dumps(result.model_dump(), default=str)


# ---- HTTP launch -----------------------------------------------------------------

def test_http_defaults_to_localhost():
    assert ms.http_settings({})["host"] == "127.0.0.1"
    assert ms.http_settings({})["token"] is None


@pytest.mark.parametrize("host", ["0.0.0.0", "192.168.1.20", "::"])
def test_http_refuses_network_exposure_without_a_token(host):
    with pytest.raises(SystemExit, match="without authentication"):
        ms.http_settings({"BIOMCP_MCP_HOST": host})


def test_http_refuses_a_short_token():
    with pytest.raises(SystemExit, match="at least"):
        ms.http_settings({"BIOMCP_MCP_HOST": "0.0.0.0", "BIOMCP_MCP_TOKEN": "short"})


def test_http_allows_network_exposure_with_a_long_token():
    s = ms.http_settings({"BIOMCP_MCP_HOST": "0.0.0.0", "BIOMCP_MCP_TOKEN": "x" * 40})
    assert s["host"] == "0.0.0.0" and s["token"] == "x" * 40


def test_bearer_guard_rejects_missing_and_wrong_tokens_and_admits_the_right_one():
    httpx = pytest.importorskip("httpx")
    seen = []

    async def app(scope, receive, send):
        seen.append(scope["path"])
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    guarded = ms.require_bearer(app, "t" * 40)

    async def run():
        transport = httpx.ASGITransport(app=guarded)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            a = await client.post("/mcp")
            b = await client.post("/mcp", headers={"Authorization": "Bearer " + "u" * 40})
            c = await client.post("/mcp", headers={"Authorization": "Bearer " + "t" * 40})
            return a.status_code, b.status_code, c.status_code

    assert asyncio.run(run()) == (401, 401, 200)
    assert seen == ["/mcp"], "the tool server must not see unauthenticated requests"
