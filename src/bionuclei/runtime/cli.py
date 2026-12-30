"""bionuclei-runtime: start the local runtime that Studio 2.0 connects to.

  bionuclei-runtime                 start on 127.0.0.1:47615 and print a pairing code
  bionuclei-runtime fetch-model     download the trained model and check its SHA-256
  bionuclei-runtime doctor          check Python, the MCP SDK, the model and the port

The runtime listens on 127.0.0.1 only. There is no option to listen elsewhere.
"""
from __future__ import annotations

import argparse
import os
import socket
import sys
from pathlib import Path
from urllib.parse import urlsplit

from . import DEFAULT_PORT, RUNTIME_VERSION
from .security import PUBLIC_ORIGIN


def default_workspace() -> Path:
    if os.getenv("BIONUCLEI_RUNTIME_HOME"):
        return Path(os.environ["BIONUCLEI_RUNTIME_HOME"])
    if sys.platform == "win32":
        return Path(os.getenv("LOCALAPPDATA", Path.home())) / "BioNuclei" / "runtime"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "BioNuclei" / "runtime"
    return Path(os.getenv("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "bionuclei" / "runtime"


def cached_checkpoint() -> Path | None:
    """The trained model if it is already downloaded and its SHA-256 matches. Never downloads."""
    from ..firstrun import cache_dir, registry, sha256_of
    reg = registry()
    entry = reg["models"][reg["default"]]
    path = cache_dir() / entry["filename"]
    return path if path.is_file() and sha256_of(path) == entry["sha256"] else None


def valid_origin(value: str) -> str:
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https") or not parts.netloc or parts.path not in ("", "/") or parts.query or "*" in value:
        raise argparse.ArgumentTypeError(f"{value!r} is not an origin such as https://example.org or http://127.0.0.1:8000")
    if parts.scheme == "http" and parts.hostname not in ("127.0.0.1", "localhost", "::1"):
        raise argparse.ArgumentTypeError("Plain http origins are allowed only for this computer (127.0.0.1 or localhost).")
    return f"{parts.scheme}://{parts.netloc}"


def port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex(("127.0.0.1", port)) != 0


def print_code(code: str, reason: str) -> None:
    note = {"start": "", "used": " (the last code was used)", "expired": " (the last code expired)",
            "too many failed tries": " (too many wrong tries)"}.get(reason, "")
    print(f"\n  Pairing code{note}:  {code}\n  Type it in Studio 2.0 to connect this browser. It works once.\n", flush=True)


def cmd_start(args) -> int:
    import uvicorn

    from .app import RuntimeConfig, create_app
    if not port_free(args.port):
        print(f"Port {args.port} on 127.0.0.1 is in use. Is the runtime already running? Or use --port.", file=sys.stderr)
        return 2
    from .hardware import describe, detect
    checkpoint = cached_checkpoint()
    hardware = detect(args.device)
    origins = {PUBLIC_ORIGIN, *args.allow_origin}
    from .assistant import LocalModel
    model = LocalModel(args.assistant_model) if args.assistant_model else None
    cfg = RuntimeConfig(assistant_model=model, workspace=args.workspace, port=args.port, origins=origins,
                        retention_hours=args.retention_hours, checkpoint=checkpoint, on_code=print_code, hardware=hardware)
    print(f"BioNuclei local runtime {RUNTIME_VERSION} (Experimental)")
    print(f"  Listening on http://127.0.0.1:{args.port} (this computer only)")
    print(f"  Workspace:   {Path(args.workspace).expanduser()} (encrypted, kept {args.retention_hours:g} h)")
    print(f"  Websites:    {', '.join(sorted(origins))}")
    print(f"  Model:       {'ready' if checkpoint else 'not downloaded (run: bionuclei-runtime fetch-model)'}")
    print(f"  Runs on:     {describe(hardware)} ({hardware['device_reason']})")
    print(f"  Assistant:   {'local model ' + model.label() + ' (Ollama on this computer), rules as fallback' if model else 'built-in rules (add --assistant-model llama3.2 to use a local Ollama model)'}")
    app = create_app(cfg)
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning", server_header=False, date_header=False)
    return 0


def cmd_fetch_model(_args) -> int:
    from ..firstrun import ensure_checkpoint
    path = ensure_checkpoint()
    print(f"Model ready: {path}")
    return 0


def cmd_doctor(args) -> int:
    ok = True

    def line(good: bool, text: str) -> None:
        nonlocal ok
        ok &= good
        print(f"  [{'ok' if good else '!!'}] {text}")

    print(f"BioNuclei local runtime {RUNTIME_VERSION}")
    line(sys.version_info >= (3, 10), f"Python {sys.version.split()[0]}")
    try:
        import mcp  # noqa: F401
        line(True, "MCP SDK installed")
    except ImportError:
        line(False, "MCP SDK missing. Install with: pip install 'bionuclei[runtime]'")
    try:
        import cryptography  # noqa: F401
        import fastapi  # noqa: F401
        line(True, "Web and encryption libraries installed")
    except ImportError:
        line(False, "fastapi or cryptography missing. Install with: pip install 'bionuclei[runtime]'")
    line(cached_checkpoint() is not None, "Trained model downloaded" if cached_checkpoint() else "Trained model not downloaded (bionuclei-runtime fetch-model)")
    line(port_free(args.port), f"Port {args.port} free" if port_free(args.port) else f"Port {args.port} in use")
    from .hardware import describe, detect
    hw = detect("auto")
    line(True, f"Will run on: {describe(hw)} ({hw['device_reason']})")
    return 0 if ok else 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="bionuclei-runtime", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", nargs="?", default="start", choices=["start", "fetch-model", "doctor"])
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--workspace", type=Path, default=default_workspace())
    ap.add_argument("--allow-origin", type=valid_origin, action="append", default=[],
                    help="Another website allowed to connect, such as http://127.0.0.1:8000 for a local copy of the site.")
    ap.add_argument("--device", choices=["auto", "cpu", "cuda"], default="auto",
                    help="auto uses an NVIDIA GPU when PyTorch sees one, otherwise the CPU.")
    ap.add_argument("--assistant-model", default=None,
                    help="Optional Ollama model on this computer for the assistant's plans, for example llama3.2.")
    ap.add_argument("--retention-hours", type=float, default=24, help="Delete images and results older than this.")
    args = ap.parse_args(argv)
    return {"start": cmd_start, "fetch-model": cmd_fetch_model, "doctor": cmd_doctor}[args.command](args)


if __name__ == "__main__":
    raise SystemExit(main())
