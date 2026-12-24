"""BioMCP was renamed BioImagingMCP: the new names work, the old ones still do, and the
installer writes configuration that real MCP clients can use."""
from __future__ import annotations

import importlib
import importlib.util
import json
import os
import subprocess
import sys
import warnings
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]


def run(module: str, *args: str, env: dict | None = None, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, "-m", module, *args], text=True, capture_output=True, check=False,
                          env=env, cwd=cwd or ROOT)


# ---- the old names keep working ---------------------------------------------------

def test_old_import_forwards_to_the_new_package_with_a_warning():
    sys.modules.pop("biomcp", None)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        old = importlib.import_module("biomcp")
    assert any(issubclass(w.category, DeprecationWarning) and "bioimagingmcp" in str(w.message) for w in caught)
    from bioimagingmcp import registry as new_registry
    from biomcp.registry import load_registry  # the old submodule path still imports

    assert old.registry is new_registry and load_registry is new_registry.load_registry


def test_python_m_biomcp_still_runs_and_points_to_the_new_name():
    result = run("biomcp", "list")
    assert result.returncode == 0 and "bionuclei" in result.stdout
    assert "BioImagingMCP" in result.stdout and "now 'bioimagingmcp'" in result.stderr


def test_no_biomcp_command_is_installed_so_it_cannot_clash():
    tomllib = pytest.importorskip("tomllib")
    scripts = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]["scripts"]
    assert "biomcp" not in scripts  # GenomOncology's BioMCP installs this command
    assert scripts["bioimagingmcp"] == "bioimagingmcp.cli:main"


def test_old_and_new_setting_names(monkeypatch):
    from bionuclei import mcp_server as ms

    assert ms.setting("MCP_PORT", "8001", {"BIOMCP_MCP_PORT": "9001"}) == "9001"
    assert ms.setting("MCP_PORT", "8001", {"BIOIMAGINGMCP_MCP_PORT": "9002", "BIOMCP_MCP_PORT": "9001"}) == "9002"
    assert ms.setting("MCP_PORT", "8001", {}) == "8001"
    with pytest.raises(SystemExit, match="BIOIMAGINGMCP_MCP_TOKEN"):
        ms.http_settings({"BIOIMAGINGMCP_MCP_HOST": "0.0.0.0"})
    assert ms.http_settings({"BIOIMAGINGMCP_MCP_HOST": "0.0.0.0", "BIOIMAGINGMCP_MCP_TOKEN": "y" * 40})["token"] == "y" * 40


def test_new_allowed_roots_name_confines_tools(tmp_path, monkeypatch):
    from bionuclei import mcp_server as ms

    inside = tmp_path / "in"
    inside.mkdir()
    (inside / "a.tif").write_bytes(b"x")
    (tmp_path / "b.tif").write_bytes(b"x")
    monkeypatch.delenv("BIOMCP_ALLOWED_ROOTS", raising=False)
    monkeypatch.setenv("BIOIMAGINGMCP_ALLOWED_ROOTS", str(inside))
    assert ms.confined(str(inside / "a.tif")) == (inside / "a.tif").resolve()
    with pytest.raises(ms.PathNotAllowed, match="BIOIMAGINGMCP_ALLOWED_ROOTS"):
        ms.confined(str(tmp_path / "b.tif"))


def test_a_server_started_at_the_disk_root_allows_nothing(monkeypatch):
    # Some clients start servers in "/". The default must not become the whole disk.
    from bionuclei import mcp_server as ms

    monkeypatch.delenv("BIOMCP_ALLOWED_ROOTS", raising=False)
    monkeypatch.delenv("BIOIMAGINGMCP_ALLOWED_ROOTS", raising=False)
    monkeypatch.chdir(Path(Path.cwd().anchor))
    assert ms.allowed_roots() == []
    with pytest.raises(ms.PathNotAllowed):
        ms.confined(str(ROOT / "pyproject.toml"))


def test_the_runtime_ignores_allowed_roots_from_the_users_shell(tmp_path, monkeypatch):
    from bionuclei.runtime.mcp_client import BioImagingMCPClient

    monkeypatch.setenv("BIOIMAGINGMCP_ALLOWED_ROOTS", "/")
    monkeypatch.setenv("BIOMCP_ALLOWED_ROOTS", "/")
    monkeypatch.setenv("BIOIMAGINGMCP_MCP_TOKEN", "z" * 40)
    env = BioImagingMCPClient([tmp_path], cwd=tmp_path)._params().env
    assert env["BIOIMAGINGMCP_ALLOWED_ROOTS"] == str(tmp_path.resolve())
    assert "BIOMCP_ALLOWED_ROOTS" not in env and "BIOIMAGINGMCP_MCP_TOKEN" not in env


def test_old_user_config_is_read_until_a_new_one_is_saved(tmp_path, monkeypatch):
    from bioimagingmcp import config

    monkeypatch.setattr(config, "CONFIG_PATH", tmp_path / ".bioimagingmcp" / "config.json")
    monkeypatch.setattr(config, "LEGACY_CONFIG_PATH", tmp_path / ".biomcp" / "config.json")
    config.LEGACY_CONFIG_PATH.parent.mkdir()
    config.LEGACY_CONFIG_PATH.write_text(json.dumps({"servers": {"x": "1"}}))
    assert config.load()["servers"] == {"x": "1"}
    config.set_value("servers.y", "2")
    assert json.loads(config.CONFIG_PATH.read_text())["servers"] == {"x": "1", "y": "2"}
    assert json.loads(config.LEGACY_CONFIG_PATH.read_text())["servers"] == {"x": "1"}  # old file left alone


# ---- the installer writes configuration real clients read ---------------------------

def test_claude_desktop_config_path_on_each_system(tmp_path):
    from bioimagingmcp.clients import claude_desktop_path

    home = tmp_path
    assert claude_desktop_path(home, "darwin", {}) == home / "Library/Application Support/Claude/claude_desktop_config.json"
    assert claude_desktop_path(home, "win32", {"APPDATA": str(tmp_path / "Roaming")}) == tmp_path / "Roaming/Claude/claude_desktop_config.json"
    assert claude_desktop_path(home, "linux", {}) == home / ".config/Claude/claude_desktop_config.json"


def test_install_replaces_the_old_entry_and_keeps_other_servers(tmp_path):
    target = tmp_path / "mcp.json"
    target.write_text(json.dumps({"mcpServers": {"biomcp_bionuclei": {"command": "old"}, "other": {"command": "keep"}},
                                  "theme": "dark"}))
    result = run("bioimagingmcp", "install", "--path", str(target), "--allow", str(tmp_path))
    assert result.returncode == 0, result.stderr
    payload = json.loads(target.read_text())
    assert set(payload["mcpServers"]) == {"bioimagingmcp_bionuclei", "other"} and payload["theme"] == "dark"
    entry = payload["mcpServers"]["bioimagingmcp_bionuclei"]
    assert entry["env"] == {"BIOIMAGINGMCP_ALLOWED_ROOTS": str(tmp_path.resolve())}


def test_install_refuses_to_overwrite_a_file_it_cannot_read(tmp_path):
    target = tmp_path / "mcp.json"
    target.write_text("{not json")
    result = run("bioimagingmcp", "install", "--path", str(target))
    assert result.returncode != 0 and target.read_text() == "{not json"


@pytest.mark.parametrize("client, start", [("codex", "codex mcp add bioimagingmcp_bionuclei --env "),
                                           ("claude-code", "claude mcp add bioimagingmcp_bionuclei -e ")])
def test_codex_and_claude_code_get_their_own_add_command(tmp_path, client, start):
    env = dict(os.environ, HOME=str(tmp_path), USERPROFILE=str(tmp_path))
    result = run("bioimagingmcp", "install", "--clients", client, "--allow", str(tmp_path), env=env)
    assert result.returncode == 0, result.stderr
    line = [ln for ln in result.stdout.splitlines() if ln.startswith(start.split(" -")[0])][0]
    assert line.startswith(start) and f"BIOIMAGINGMCP_ALLOWED_ROOTS={tmp_path.resolve()}" in line and " -- " in line
    assert not any(tmp_path.rglob("*.json")) and not any(tmp_path.rglob("*.toml"))  # nothing written


def test_unknown_client_is_refused():
    result = run("bioimagingmcp", "install", "--clients", "cursor-ish", "--dry-run")
    assert result.returncode != 0 and "Unsupported client" in result.stderr


def test_registry_ships_inside_the_package():
    from bioimagingmcp import registry

    assert registry.REGISTRY_PATH.parent == Path(registry.__file__).resolve().parent
    assert registry.load_registry()["product"] == "BioImagingMCP"


# ---- a real session through the hub client -------------------------------------------

@pytest.mark.skipif(importlib.util.find_spec("mcp") is None, reason="needs the optional MCP SDK")
def test_hub_client_discovers_and_calls_a_registered_server(tmp_path, monkeypatch):
    import tifffile

    from bioimagingmcp.mcp_client import call_tool, discover_tools

    bindir = Path(sys.executable).parent
    if not (bindir / "bionuclei-mcp").exists() and not (bindir / "bionuclei-mcp.exe").exists():
        pytest.skip("bionuclei-mcp is not installed next to this Python")
    monkeypatch.setenv("PATH", f"{bindir}{os.pathsep}{os.environ.get('PATH', '')}")
    image = np.full((32, 48), 7, np.uint16)
    image[0, 0] = 65535
    tifffile.imwrite(tmp_path / "a.tif", image)

    names = {t["name"] for t in discover_tools("bionuclei", allowed_roots=[tmp_path], cwd=tmp_path)}
    assert {"inspect_image", "predict_image", "compute_instance_metrics"} <= names
    ok = call_tool("bionuclei", "inspect_image", {"input_path": str(tmp_path / "a.tif")}, allowed_roots=[tmp_path], cwd=tmp_path)
    assert not ok["is_error"] and ok["structured_content"]["shape"] == [32, 48] and ok["structured_content"]["max"] == 65535
    outside = tmp_path.parent / f"{tmp_path.name}-outside.tif"
    tifffile.imwrite(outside, image)
    try:
        refused = call_tool("bionuclei", "inspect_image", {"input_path": str(outside)}, allowed_roots=[tmp_path], cwd=tmp_path)
        assert refused["is_error"] and "outside the allowed folders" in refused["text"]
    finally:
        outside.unlink()
