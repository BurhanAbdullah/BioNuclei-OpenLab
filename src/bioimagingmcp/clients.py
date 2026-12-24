"""Where each MCP client keeps its configuration, and how BioImagingMCP adds servers to it.

Claude Desktop and the generic file are JSON files that BioImagingMCP edits in place.
Claude Code and Codex keep their own formats (Codex uses TOML), so for them
BioImagingMCP prints the client's own ``mcp add`` command instead of editing files
it does not own.
"""
from __future__ import annotations

import json
import os
import shlex
import sys
from pathlib import Path
from typing import Any

SERVER_PREFIX = "bioimagingmcp_"
LEGACY_PREFIX = "biomcp_"  # entries written before the rename (BioMCP 0.1)

FILE_CLIENTS = ("generic", "claude-desktop")
COMMAND_CLIENTS = ("claude-code", "codex")
ALIASES = {"claude": "claude-desktop"}


def claude_desktop_path(home: Path | None = None, platform: str | None = None, env: dict[str, str] | None = None) -> Path:
    """The file Claude Desktop reads its MCP servers from on this system."""
    home = home or Path.home()
    platform = platform or sys.platform
    env = os.environ if env is None else env
    if platform == "darwin":
        return home / "Library" / "Application Support" / "Claude" / "claude_desktop_config.json"
    if platform.startswith("win"):
        return Path(env.get("APPDATA") or home / "AppData" / "Roaming") / "Claude" / "claude_desktop_config.json"
    # Claude Desktop has no official Linux build; community builds read this path.
    return Path(env.get("XDG_CONFIG_HOME") or home / ".config") / "Claude" / "claude_desktop_config.json"


def client_paths(home: Path | None = None, platform: str | None = None, env: dict[str, str] | None = None) -> dict[str, Path]:
    home = home or Path.home()
    return {
        "generic": home / ".config" / "bioimagingmcp" / "mcp.json",
        "claude-desktop": claude_desktop_path(home, platform, env),
    }


def normalise(client: str) -> str:
    client = ALIASES.get(client.strip(), client.strip())
    if client not in FILE_CLIENTS + COMMAND_CLIENTS:
        raise ValueError(f"Unsupported client: {client}. Choose from {', '.join(FILE_CLIENTS + COMMAND_CLIENTS)}.")
    return client


def merge_json(path: Path, servers: dict[str, Any], dry_run: bool = False) -> str:
    """Add or replace servers in an MCP JSON file, keeping everything else in it."""
    data: dict[str, Any] = {}
    if path.exists():
        try:
            parsed = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            raise RuntimeError(f"Refusing to overwrite invalid JSON: {path}: {exc}") from exc
        if not isinstance(parsed, dict):
            raise RuntimeError(f"Refusing to overwrite {path}: its top level is not a JSON object")
        data = parsed
    current = data.setdefault("mcpServers", {})
    if not isinstance(current, dict):
        raise RuntimeError(f"Invalid mcpServers object in {path}")
    for key in servers:
        # Replace the entry written under the old name, so the server is not listed twice.
        if key.startswith(SERVER_PREFIX):
            current.pop(LEGACY_PREFIX + key[len(SERVER_PREFIX):], None)
    current.update(servers)
    rendered = json.dumps(data, indent=2) + "\n"
    if not dry_run:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(rendered, encoding="utf-8")
    return rendered


def add_command(client: str, key: str, entry: dict[str, Any]) -> str:
    """The client's own command for adding one stdio server."""
    env = entry.get("env") or {}
    if client == "claude-code":
        parts = ["claude", "mcp", "add", key]
        for name, value in env.items():
            parts += ["-e", f"{name}={value}"]
    elif client == "codex":
        parts = ["codex", "mcp", "add", key]
        for name, value in env.items():
            parts += ["--env", f"{name}={value}"]
    else:
        raise ValueError(f"{client} is configured through a file, not a command")
    parts += ["--", entry["command"], *entry.get("args", [])]
    return shlex.join(parts)
