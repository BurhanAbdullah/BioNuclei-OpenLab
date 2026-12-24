"""BioImagingMCP registry, installer and MCP launcher."""
from __future__ import annotations

import argparse
import os
import shutil
import sys
import subprocess
from pathlib import Path
from typing import Any

from . import __version__
from .clients import COMMAND_CLIENTS, SERVER_PREFIX, add_command, client_paths, merge_json, normalise
from .registry import get_server, installable_servers, load_registry

ALLOWED_ROOTS_VAR = "BIOIMAGINGMCP_ALLOWED_ROOTS"


def _find(command: str) -> str:
    """Full path of a server command: on PATH, or next to this Python (an unactivated venv)."""
    return shutil.which(command) or shutil.which(command, path=str(Path(sys.executable).parent)) or command


def _server_config(name: str, allow: list[str] | None = None) -> dict[str, Any]:
    entry = get_server(name)
    if not entry.get("installable"):
        raise SystemExit(f"BioImagingMCP server '{name}' is not installable (status: {entry['status']}).")
    # Desktop apps start servers without the user's shell PATH, so write the full
    # path when the command can be found; otherwise keep the bare name.
    command = str(entry["command"])
    config: dict[str, Any] = {"command": _find(command), "args": []}
    if allow:
        roots = [str(Path(item).expanduser().resolve()) for item in allow]
        config["env"] = {ALLOWED_ROOTS_VAR: os.pathsep.join(roots)}
    return config


def _config_payload(names: list[str], allow: list[str] | None = None) -> dict[str, Any]:
    return {"mcpServers": {f"{SERVER_PREFIX}{name}": _server_config(name, allow) for name in names}}


def cmd_list(_: argparse.Namespace) -> int:
    print(f"BioImagingMCP {__version__}")
    for entry in load_registry()["servers"]:
        state = "installable" if entry.get("installable") else entry["status"]
        print(f"  {entry['name']:14} {state:12} {entry['description']}")
    return 0


def cmd_doctor(_: argparse.Namespace) -> int:
    print(f"BioImagingMCP {__version__} doctor")
    print(f"  Registry:             {len(load_registry()['servers'])} server packs")
    for entry in installable_servers():
        command = shutil.which(str(entry["command"]))
        print(f"  {entry['name']:21} {'FOUND ' + command if command else 'MISSING'}")
    try:
        import mcp  # type: ignore  # noqa: F401
        print("  MCP SDK:              installed")
    except Exception:
        print("  MCP SDK:              MISSING (install the [mcp] extra)")
    roots = os.getenv(ALLOWED_ROOTS_VAR) or os.getenv("BIOIMAGINGMCP_ALLOWED_ROOTS")
    print(f"  Allowed folders:      {roots or 'not set (servers allow only the folder they start in)'}")
    checkpoint = os.getenv("BIONUCLEI_CHECKPOINT")
    print(f"  BioNuclei checkpoint: {'configured' if checkpoint and Path(checkpoint).expanduser().is_file() else 'downloaded on first use'}")
    return 0


def cmd_install(args: argparse.Namespace) -> int:
    names = args.servers.split(",") if args.servers else [e["name"] for e in installable_servers()]
    for name in names:
        get_server(name)
    payload = _config_payload(names, args.allow)
    if args.path:
        targets: list[tuple[str, Path | None]] = [("file", Path(args.path).expanduser())]
    else:
        clients = [normalise(item) for item in args.clients.split(",") if item.strip()]
        paths = client_paths()
        targets = [(c, None) if c in COMMAND_CLIENTS else ("file", paths[c]) for c in clients]
    if not args.allow:
        print(f"note: no --allow folders given; each server will only use the folder its client starts it in. "
              f"Add --allow FOLDER (or set {ALLOWED_ROOTS_VAR}) for the folders that hold your images.")
    for kind, path in targets:
        if kind in COMMAND_CLIENTS:
            # Claude Code and Codex manage their own configuration; print their command.
            for key, entry in payload["mcpServers"].items():
                print(add_command(kind, key, entry))
        elif args.dry_run:
            print(path)
        else:
            assert path is not None
            merge_json(path, payload["mcpServers"])
            print(f"configured {path}")
    return 0


def cmd_run(args: argparse.Namespace) -> int:
    entry = get_server(args.server)
    if not entry.get("installable"):
        raise SystemExit(f"BioImagingMCP server '{args.server}' is not installable (status: {entry['status']}).")
    return int(subprocess.run([entry["command"], *args.extra], check=False).returncode)


def main(argv: list[str] | None = None, prog: str = "bioimagingmcp") -> int:
    parser = argparse.ArgumentParser(prog=prog, description="BioImagingMCP registry, installer and MCP launcher")
    parser.add_argument("--version", action="version", version=__version__)
    sub = parser.add_subparsers(dest="command", required=True)
    p_list = sub.add_parser("list", help="list registered server packs")
    p_list.set_defaults(func=cmd_list)
    p_doctor = sub.add_parser("doctor", help="check BioImagingMCP and server prerequisites")
    p_doctor.set_defaults(func=cmd_doctor)
    p_install = sub.add_parser("install", help="add registered servers to an MCP client")
    p_install.add_argument("--servers", help="comma-separated registered server names; defaults to installable packs")
    p_install.add_argument("--clients", default="generic",
                           help="comma-separated: generic, claude-desktop (or claude), claude-code, codex")
    p_install.add_argument("--path", help="write a specific config JSON path")
    p_install.add_argument("--allow", action="append", metavar="FOLDER",
                           help="a folder the servers may read and write; repeat for more")
    p_install.add_argument("--dry-run", action="store_true")
    p_install.set_defaults(func=cmd_install)
    p_run = sub.add_parser("run", help="launch a registered MCP server over stdio")
    p_run.add_argument("server", help="registered server name")
    p_run.add_argument("extra", nargs=argparse.REMAINDER)
    p_run.set_defaults(func=cmd_run)
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
