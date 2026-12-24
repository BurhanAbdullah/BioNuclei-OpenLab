"""Call any registered server's tools from Python, the way an MCP client would.

Each call starts the server over stdio, opens a real MCP session, does one thing
and closes it. This is for scripts and checks; Studio's local runtime keeps a
long-lived session instead (``bionuclei.runtime.mcp_client``).
"""
from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path
from typing import Any

import anyio

from .registry import get_server

# Secrets the server never needs are not passed to it.
_DROP = ("BIOIMAGINGMCP_MCP_TOKEN", "BIOMCP_MCP_TOKEN", "AWS_", "GITHUB_", "SUPABASE")


def _find(command: str) -> str:
    """Full path of a server command: on PATH, or next to this Python (an unactivated venv)."""
    return shutil.which(command) or shutil.which(command, path=str(Path(sys.executable).parent)) or command


def _params(name: str, allowed_roots: list[Path] | None, cwd: Path | None):
    from mcp.client.stdio import StdioServerParameters

    entry = get_server(name)
    if not entry.get("installable"):
        raise RuntimeError(f"Server '{name}' is not installable (status: {entry['status']}).")
    command = _find(str(entry["command"]))
    env = {k: v for k, v in os.environ.items() if not k.startswith(_DROP)}
    roots = allowed_roots or [Path(cwd or Path.cwd())]
    env["BIOIMAGINGMCP_ALLOWED_ROOTS"] = os.pathsep.join(str(Path(p).resolve()) for p in roots)
    env.pop("BIOMCP_ALLOWED_ROOTS", None)
    return StdioServerParameters(command=command, args=[], env=env, cwd=str(cwd or Path.cwd()))


def _field(obj: Any, *names: str) -> Any:
    # MCP SDK 2.x uses snake_case attribute names; 1.x used camelCase.
    for name in names:
        if hasattr(obj, name):
            return getattr(obj, name)
    return None


async def _session(name, allowed_roots, cwd, work):
    from mcp import ClientSession
    from mcp.client.stdio import stdio_client

    with open(os.devnull, "w") as errlog:  # noqa: PTH123
        async with stdio_client(_params(name, allowed_roots, cwd), errlog=errlog) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return await work(session)


def discover_tools(name: str, *, allowed_roots: list[Path] | None = None, cwd: Path | None = None,
                   timeout: float = 120) -> list[dict[str, Any]]:
    """The tools a registered server advertises: name, description and input schema."""
    async def work(session):
        listed = await session.list_tools()
        return [{"name": t.name, "description": t.description or "", "input_schema": _field(t, "input_schema", "inputSchema")} for t in listed.tools]

    async def run():
        with anyio.fail_after(timeout):
            return await _session(name, allowed_roots, cwd, work)

    return anyio.run(run)


def call_tool(name: str, tool: str, arguments: dict[str, Any], *, allowed_roots: list[Path] | None = None,
              cwd: Path | None = None, timeout: float = 600) -> dict[str, Any]:
    """Call one tool. Errors from the tool come back with ``is_error`` set, as MCP sends them."""
    async def work(session):
        result = await session.call_tool(tool, arguments)
        text = [getattr(item, "text", "") for item in result.content if getattr(item, "type", "") == "text"]
        return {
            "is_error": bool(_field(result, "is_error", "isError")),
            "structured_content": _field(result, "structured_content", "structuredContent"),
            "text": "\n".join(text),
            "provenance": {"transport": "stdio", "server": name, "tool": tool},
        }

    async def run():
        with anyio.fail_after(timeout):
            return await _session(name, allowed_roots, cwd, work)

    return anyio.run(run)
