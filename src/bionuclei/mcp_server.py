"""BioImagingMCP server exposing deterministic BioNuclei operations.

BioImagingMCP is the interoperability layer; BioNuclei remains the scientific
measurement engine. The MCP server only validates inputs, invokes the existing
scientific functions, and exposes read-only research resources.
"""
from __future__ import annotations

import hmac
import ipaddress
import json
import os
from pathlib import Path
from typing import Any

import numpy as np
import tifffile
from scipy import ndimage

try:
    from mcp.server.mcpserver import MCPServer
    from mcp.server.mcpserver.exceptions import ToolError
except ImportError as exc:  # pragma: no cover
    MCPServer = None  # type: ignore[assignment,misc]
    ToolError = RuntimeError  # type: ignore[assignment,misc]
    _IMPORT_ERROR = exc
else:
    _IMPORT_ERROR = None

from .data import decode_instance_mask
from .inference import evaluate, predict
from .metrics import aji_score, boundary_f1, dice_coefficient, iou_score

SERVER_NAME = "BioImagingMCP-BioNuclei"

# ---- security boundary -------------------------------------------------------------
# Tools may only read and write inside the folders listed in BIOIMAGINGMCP_ALLOWED_ROOTS
# (separated by os.pathsep). Without it, only the folder the server was started in is
# allowed. Paths are resolved first, so "..", "~" and symbolic links cannot escape.
# Over HTTP the server listens on 127.0.0.1 unless told otherwise, and any other address
# needs a bearer token of at least 32 characters in BIOIMAGINGMCP_MCP_TOKEN.
MIN_TOKEN_LENGTH = 32


class PathNotAllowed(PermissionError):
    """A tool was asked to touch a path outside the allowed folders."""


def setting(name: str, default: str = "", env: Any = None) -> str:
    """Read BIOIMAGINGMCP_<name>, or the name used before the rename, BIOMCP_<name>."""
    env = os.environ if env is None else env
    for key in (f"BIOIMAGINGMCP_{name}", f"BIOMCP_{name}"):
        if env.get(key):
            return env[key]
    return default


def allowed_roots() -> list[Path]:
    raw = setting("ALLOWED_ROOTS")
    roots = [Path(item).expanduser().resolve() for item in raw.split(os.pathsep) if item.strip()]
    if roots:
        return roots
    cwd = Path.cwd().resolve()
    # Some MCP clients start servers in "/" (or a drive root). Allowing the folder the
    # server started in would then allow the whole disk, so allow nothing instead.
    if cwd == Path(cwd.anchor):
        return []
    return [cwd]


def confined(value: str, *, must_exist: bool = True, kind: str = "file") -> Path:
    """Resolve a tool path and refuse it unless it lies inside an allowed folder."""
    path = Path(value).expanduser().resolve()
    roots = allowed_roots()
    if not any(path == root or path.is_relative_to(root) for root in roots):
        raise PathNotAllowed(
            f"{kind} path is outside the allowed folders. Set BIOIMAGINGMCP_ALLOWED_ROOTS to the "
            "folders this server may use (for example: bioimagingmcp install --allow FOLDER)."
        )
    if must_exist and kind == "file" and not path.is_file():
        raise FileNotFoundError(f"{kind} not found inside the allowed folders")
    return path


def _is_loopback(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def require_bearer(app: Any, token: str) -> Any:
    """ASGI wrapper: every HTTP request needs Authorization: Bearer <token>."""
    expected = f"Bearer {token}".encode()

    async def guarded(scope: dict, receive: Any, send: Any) -> None:
        if scope.get("type") == "http":
            supplied = dict(scope.get("headers") or []).get(b"authorization", b"")
            if not hmac.compare_digest(supplied, expected):
                await send({"type": "http.response.start", "status": 401,
                            "headers": [(b"content-type", b"text/plain"), (b"www-authenticate", b"Bearer")]})
                await send({"type": "http.response.body", "body": b"Unauthorized"})
                return
        await app(scope, receive, send)

    return guarded


def http_settings(env: dict[str, str] | None = None) -> dict[str, Any]:
    """Validate the HTTP launch settings. Raises SystemExit with a clear message if unsafe."""
    env = dict(os.environ if env is None else env)
    host = setting("MCP_HOST", "127.0.0.1", env)
    token = setting("MCP_TOKEN", "", env)
    if token and len(token) < MIN_TOKEN_LENGTH:
        raise SystemExit(f"BIOIMAGINGMCP_MCP_TOKEN must be at least {MIN_TOKEN_LENGTH} characters.")
    if not _is_loopback(host) and not token:
        raise SystemExit(
            f"Refusing to listen on {host} without authentication. Set BIOIMAGINGMCP_MCP_TOKEN to a random "
            f"secret of at least {MIN_TOKEN_LENGTH} characters, or keep BIOIMAGINGMCP_MCP_HOST=127.0.0.1."
        )
    return {"host": host, "port": int(setting("MCP_PORT", "8001", env)),
            "path": setting("STREAMABLE_HTTP_PATH", "/mcp", env), "token": token or None}


def _require_sdk() -> Any:
    if MCPServer is None:
        raise RuntimeError(
            "BioImagingMCP requires the optional MCP SDK. Install with: "
            "python -m pip install -e '.[mcp]'"
        ) from _IMPORT_ERROR
    return MCPServer


def _version() -> str:
    try:
        from importlib.metadata import version

        return version("bionuclei")
    except Exception:  # noqa: BLE001 - a source checkout without metadata
        return "0+unknown"


def _explained(fn):
    """Give the client the reason for expected failures (a refused path, a missing file, a wrong input).

    Without this the SDK hides every message behind "Error executing tool", and an assistant cannot tell
    the user to allow a folder or fix an argument. Unexpected errors are still hidden."""
    import functools

    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except (PathNotAllowed, FileNotFoundError, ValueError) as err:
            raise ToolError(str(err)) from err

    return wrapper


def _checkpoint(checkpoint: str | None) -> Path:
    """The given checkpoint (inside the allowed folders), or the released model, downloaded once and hash-checked."""
    if checkpoint:
        return confined(checkpoint)
    from .firstrun import ensure_checkpoint

    return ensure_checkpoint(quiet=True)


def build_server() -> Any:
    """Construct a fresh MCP server with the BioNuclei tool/resource registry."""
    Server = _require_sdk()
    server = Server(SERVER_NAME, version=_version(), instructions="Use validated BioNuclei tools; do not invent scientific measurements.")

    @server.tool()
    @_explained
    def inspect_image(input_path: str) -> dict[str, Any]:
        """Inspect a 2-D fluorescence TIFF without running a model."""
        path = confined(input_path)
        image = np.asarray(tifffile.imread(path))
        if image.ndim != 2:
            raise ValueError(f"Expected a 2-D fluorescence image; got shape {image.shape}")
        return {
            "path": path.name,
            "shape": list(image.shape),
            "dtype": str(image.dtype),
            "min": float(np.min(image)),
            "max": float(np.max(image)),
            "mean": float(np.mean(image)),
            "p99_5": float(np.percentile(image, 99.5)),
        }

    @server.tool()
    @_explained
    def predict_image(input_path: str, output_dir: str, checkpoint: str | None = None, device: str = "cpu") -> dict[str, Any]:
        """Run deterministic BioNuclei inference and return its structured result bundle.

        checkpoint: leave out to use the released BioNuclei model (downloaded once, SHA-256 checked)."""
        if device not in {"cpu", "cuda"}:
            raise ValueError("device must be 'cpu' or 'cuda'")
        return predict(confined(input_path), _checkpoint(checkpoint), confined(output_dir, must_exist=False, kind="output"), device)

    @server.tool()
    @_explained
    def evaluate_image(input_path: str, ground_truth: str, output_dir: str, checkpoint: str | None = None, device: str = "cpu") -> dict[str, Any]:
        """Run BioNuclei inference plus Dice, IoU and Boundary-F1.

        checkpoint: leave out to use the released BioNuclei model (downloaded once, SHA-256 checked)."""
        if device not in {"cpu", "cuda"}:
            raise ValueError("device must be 'cpu' or 'cuda'")
        return evaluate(confined(input_path), confined(ground_truth), _checkpoint(checkpoint),
                        confined(output_dir, must_exist=False, kind="output"), device)

    @server.tool()
    @_explained
    def compute_instance_metrics(prediction_mask: str, ground_truth_mask: str) -> dict[str, float]:
        """Compute Dice, IoU, AJI and Boundary-F1 from integer instance masks."""
        pred = np.asarray(tifffile.imread(confined(prediction_mask)))
        target = decode_instance_mask(np.asarray(tifffile.imread(confined(ground_truth_mask))))
        if pred.shape != target.shape:
            raise ValueError(f"Prediction/ground-truth shape mismatch: {pred.shape} vs {target.shape}")
        pred_boundary = (pred > 0) & ~ndimage.binary_erosion(pred > 0, structure=np.ones((3, 3), dtype=np.uint8))
        target_boundary = (target > 0) & ~ndimage.binary_erosion(target > 0, structure=np.ones((3, 3), dtype=np.uint8))
        return {
            "dice": dice_coefficient(pred > 0, target > 0),
            "iou": iou_score(pred > 0, target > 0),
            "aji": aji_score(pred, target),
            "boundary_f1": boundary_f1(pred_boundary, target_boundary),
        }

    @server.tool()
    @_explained
    def read_provenance(provenance_path: str) -> dict[str, Any]:
        """Read a machine-readable BioNuclei provenance record."""
        path = confined(provenance_path)
        if path.name != "provenance.json":
            raise PathNotAllowed("read_provenance only reads files named provenance.json")
        payload = json.loads(path.read_text())
        if not isinstance(payload, dict):
            raise ValueError("provenance must be a JSON object")
        return payload

    @server.tool()
    @_explained
    def load_result_summary(results_path: str) -> dict[str, Any]:
        """Read a structured BioNuclei results.json file."""
        path = confined(results_path)
        if path.name != "results.json":
            raise PathNotAllowed("load_result_summary only reads files named results.json")
        payload = json.loads(path.read_text())
        if not isinstance(payload, dict):
            raise ValueError("result summary must be a JSON object")
        return payload

    @server.resource("bionuclei://protocol")
    def protocol_resource() -> str:
        """Expose the research protocol as a read-only resource."""
        path = Path("docs/RESEARCH_PROTOCOL.md")
        return path.read_text() if path.is_file() else "Research protocol is unavailable in this working tree."

    @server.resource("bionuclei://datasets")
    def datasets_resource() -> str:
        """Expose dataset roles and provenance guidance as a read-only resource."""
        path = Path("docs/DATASETS.md")
        return path.read_text() if path.is_file() else "Dataset documentation is unavailable in this working tree."

    return server


mcp = build_server() if MCPServer is not None else None


def main() -> None:
    """Run the MCP server over stdio."""
    build_server().run()


def main_http() -> None:
    """Run the MCP server over Streamable HTTP. Localhost only unless a token is set."""
    settings = http_settings()
    import uvicorn

    app = build_server().streamable_http_app(streamable_http_path=settings["path"], host=settings["host"])
    if settings["token"]:
        app = require_bearer(app, settings["token"])
    uvicorn.run(app, host=settings["host"], port=settings["port"])


if __name__ == "__main__":
    main()
