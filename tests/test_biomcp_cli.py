from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path


def run_cli(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "bioimagingmcp", *args],
        text=True,
        capture_output=True,
        check=False,
    )


def test_biomcp_version_and_list() -> None:
    version = run_cli("--version")
    assert version.returncode == 0
    assert version.stdout.strip() == "0.2.0"

    listing = run_cli("list")
    assert listing.returncode == 0
    assert "bionuclei" in listing.stdout
    assert "validated bioimage analysis tools exposed through mcp" in listing.stdout.lower()


def test_biomcp_dry_run_does_not_write(tmp_path: Path) -> None:
    target = tmp_path / "mcp.json"
    result = run_cli("install", "--path", str(target), "--dry-run")
    assert result.returncode == 0
    assert target.exists() is False
    assert str(target) in result.stdout


def test_biomcp_install_writes_mcp_servers(tmp_path: Path) -> None:
    target = tmp_path / "mcp.json"
    result = run_cli("install", "--path", str(target))
    assert result.returncode == 0
    payload = json.loads(target.read_text())
    entry = payload["mcpServers"]["bioimagingmcp_bionuclei"]
    expected = shutil.which("bionuclei-mcp") or shutil.which("bionuclei-mcp", path=str(Path(sys.executable).parent)) or "bionuclei-mcp"
    assert entry == {"command": expected, "args": []}
