"""The local bridge: a small HTTP API on 127.0.0.1 that Studio 2.0 calls.

Endpoints (all JSON, all under /v1):
  GET  /status                   name, version, whether BioImagingMCP is up, model present. No secrets.
  POST /pair      {code}         exchange the pairing code shown in the terminal for a session token
  POST /unpair                   end this session
  GET  /tools                    the tools the browser may call, with argument schemas
  POST /images    (raw bytes)    add an image (stored encrypted), returns its id
  DELETE /images/{id}
  POST /jobs      {tool, arguments, approved}
  GET  /jobs/{id}                state, result, outputs, provenance
  POST /jobs/{id}/cancel
  GET  /jobs/{id}/files/{name}   one output file
  DELETE /jobs/{id}

Every endpoint except /status and /pair needs "Authorization: Bearer <token>".
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import platform
import secrets
import shutil
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import anyio
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, ValidationError

from . import DEFAULT_PORT, RUNTIME_VERSION
from .mcp_client import BioImagingMCPClient, CallCancelled, ToolCallError
from .security import PUBLIC_ORIGIN, Pairing, allowed_hosts, origin_allowed
from .store import EncryptedStore
from .assistant import ExplainRequest, PlanRequest, make_plan, summarise
from .tools import TOOLS, CallContext, describe

MAX_IMAGE_BYTES = 256 * 1024 * 1024
MAX_JOBS_KEPT = 200
MAX_QUEUED = 16
OUTPUT_TYPES = {".json": "application/json", ".csv": "text/csv", ".png": "image/png", ".tif": "image/tiff",
                ".tiff": "image/tiff", ".txt": "text/plain", ".html": "text/html", ".pdf": "application/pdf"}


@dataclass
class RuntimeConfig:
    workspace: Path
    port: int = DEFAULT_PORT
    origins: set[str] = field(default_factory=lambda: {PUBLIC_ORIGIN})
    retention_hours: float = 24
    checkpoint: Path | None = None        # set by the CLI after a SHA-256 check
    mcp_command: list[str] | None = None  # tests can swap the server
    on_code: Any = None                   # called with (code, reason) when a pairing code appears
    hardware: dict = field(default_factory=lambda: {"device": "cpu"})  # from hardware.detect()
    assistant_model: Any = None           # assistant.LocalModel, or None for the built-in rules


@dataclass
class Job:
    id: str
    tool: str
    arguments: dict
    state: str = "queued"
    created: float = field(default_factory=time.time)
    started: float | None = None
    finished: float | None = None
    result: Any = None
    error: str | None = None
    outputs: list[str] = field(default_factory=list)
    cancel: anyio.Event = field(default_factory=anyio.Event)

    provenance: dict = field(default_factory=dict)

    def public(self) -> dict:
        return {"job_id": self.id, "tool": self.tool, "arguments": self.arguments, "state": self.state,
                "created": self.created, "started": self.started, "finished": self.finished,
                "result": self.result, "error": self.error, "outputs": self.outputs, "provenance": self.provenance}


class JobRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tool: str
    arguments: dict[str, Any] = {}
    approved: bool = False


class PairRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str


log = logging.getLogger("bionuclei.runtime")


def _err(status: int, message: str) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


def _bad_request(exc: Exception) -> JSONResponse:
    """Say which field was wrong without echoing exception text, inputs or tracebacks."""
    problems = []
    if isinstance(exc, ValidationError):
        for e in exc.errors(include_input=False, include_url=False, include_context=False):
            field = ".".join(str(p) for p in e.get("loc", ())) or "body"
            problems.append({"field": field, "problem": str(e.get("type", "invalid"))})
    else:
        problems.append({"field": "body", "problem": "not_json"})
    return JSONResponse({"error": "Bad request: " + ", ".join(f"{p['field']} ({p['problem']})" for p in problems),
                         "problems": problems}, status_code=400)


def create_app(cfg: RuntimeConfig) -> FastAPI:
    store = EncryptedStore(cfg.workspace)
    pairing = Pairing(on_new_code=cfg.on_code)
    roots = [store.scratch] + ([cfg.checkpoint.parent] if cfg.checkpoint else [])
    client = BioImagingMCPClient(roots, cwd=store.scratch, command=cfg.mcp_command,
                          errlog=_private_append(store.root / "biomcp-server.log"))
    jobs: dict[str, Job] = {}
    hosts = allowed_hosts(cfg.port)
    audit_path = store.root / "audit.jsonl"

    def audit(event: str, **fields: Any) -> None:
        """Append-only log of what was asked and what happened. No image data and no file names."""
        line = {"t": round(time.time(), 3), "event": event, **fields}
        with _private_append(audit_path) as f:
            f.write(json.dumps(line, sort_keys=True) + "\n")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        store.purge_older_than(cfg.retention_hours)
        async with anyio.create_task_group() as tg:
            app.state.tg = tg
            await tg.start(client.supervise)
            audit("runtime_started", version=RUNTIME_VERSION, port=cfg.port)
            yield
            client.stop()
            for job in jobs.values():
                job.cancel.set()
            tg.cancel_scope.cancel()

    app = FastAPI(title="BioNuclei local runtime", version=RUNTIME_VERSION, lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url=None)
    app.state.pairing, app.state.store, app.state.client, app.state.jobs = pairing, store, client, jobs

    # ---------- the security gate, in front of every route ----------
    @app.middleware("http")
    async def gate(request: Request, call_next):
        host = request.headers.get("host", "")
        if host not in hosts:
            return _err(421, "This runtime answers only on 127.0.0.1 and localhost.")
        origin = request.headers.get("origin")
        if not origin_allowed(origin, cfg.origins):
            return _err(403, "This website is not allowed to use the runtime.")
        cors = {}
        if origin:
            cors = {"Access-Control-Allow-Origin": origin, "Vary": "Origin",
                    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Image-Name",
                    "Access-Control-Allow-Methods": "GET, POST, DELETE", "Access-Control-Max-Age": "600"}
        if request.method == "OPTIONS":
            headers = dict(cors)
            # Chrome asks before a public page may reach a local address. Answer only for allowed origins.
            if request.headers.get("access-control-request-private-network") == "true":
                headers["Access-Control-Allow-Private-Network"] = "true"
            return Response(status_code=204, headers=headers)
        path = request.url.path
        if path not in ("/v1/status", "/v1/pair"):
            auth = request.headers.get("authorization", "")
            token = auth[7:] if auth.startswith("Bearer ") else None
            if not pairing.check(token, origin):
                resp = _err(401, "Pair this browser with the runtime first.")
                resp.headers.update(cors)
                return resp
            request.state.token = token
        has_body = int(request.headers.get("content-length") or 0) > 0 or "transfer-encoding" in request.headers
        if request.method == "POST" and has_body and path != "/v1/images" and \
                not request.headers.get("content-type", "").startswith("application/json"):
            resp = _err(415, "Send JSON.")
            resp.headers.update(cors)
            return resp
        response = await call_next(request)
        response.headers.update(cors)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    # ---------- routes ----------
    @app.get("/v1/status")
    async def status():
        return {"name": "BioNuclei local runtime", "version": RUNTIME_VERSION, "status": "Experimental",
                "biomcp": {"connected": client.connected, **client.server_info, "restarts": client.restarts,
                           "error": client.last_error},
                "model": {"present": bool(cfg.checkpoint and cfg.checkpoint.is_file())},
                "hardware": {k: cfg.hardware.get(k) for k in ("device", "device_reason", "cpu_cores", "ram_gib", "gpu", "platform")},
                "assistant": {"planner": cfg.assistant_model.label() if cfg.assistant_model else "rules"},
                "pairing_required": True, "platform": platform.system()}

    @app.post("/v1/pair")
    async def pair(request: Request):
        try:
            body = PairRequest.model_validate(await request.json())
        except (ValidationError, ValueError):
            return _err(400, "Send {\"code\": \"XXXX-XXXX-XXXX\"}.")
        token = pairing.pair(body.code, request.headers.get("origin"))
        audit("pair", ok=bool(token), origin=request.headers.get("origin"))
        if not token:
            return _err(403, "That code is not right or has expired. Read the current code in the runtime window.")
        return {"token": token, "expires_in_s": 12 * 3600}

    @app.post("/v1/unpair")
    async def unpair(request: Request):
        pairing.revoke(request.state.token)
        audit("unpair")
        return {"ok": True}

    @app.get("/v1/tools")
    async def tools():
        return {"server": client.server_info, "tools": describe(client.tools)}

    @app.post("/v1/images")
    async def add_image(request: Request):
        declared = int(request.headers.get("content-length") or 0)
        if declared > MAX_IMAGE_BYTES:
            return _err(413, f"Images up to {MAX_IMAGE_BYTES // 2**20} MiB.")
        chunks, size = [], 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > MAX_IMAGE_BYTES:
                return _err(413, f"Images up to {MAX_IMAGE_BYTES // 2**20} MiB.")
            chunks.append(chunk)
        data = b"".join(chunks)
        if not data.startswith((b"II*\x00", b"MM\x00*", b"II+\x00", b"MM\x00+")):
            return _err(415, "Send a TIFF file.")
        meta = store.put_image(data, request.headers.get("x-image-name", "image.tif"))
        audit("image_added", image_id=meta["image_id"], bytes=meta["bytes"])
        return {"image_id": meta["image_id"], "bytes": meta["bytes"]}

    @app.delete("/v1/images/{image_id}")
    async def delete_image(image_id: str):
        try:
            found = store.delete_image(image_id)
        except ValueError:
            return _err(400, "Not a valid image id.")
        audit("image_deleted", image_id=image_id, found=found)
        return {"deleted": found}

    async def run_job(job: Job, spec, args) -> None:
        call_dir = store.new_call_dir()
        out_dir = call_dir / "out"
        out_dir.mkdir()
        try:
            job.state, job.started = "running", time.time()
            audit("job_started", job=job.id, tool=job.tool)

            def checkpoint() -> Path:
                if not (cfg.checkpoint and cfg.checkpoint.is_file()):
                    raise ToolCallError("The trained model is not downloaded. Run: bionuclei-runtime fetch-model")
                return cfg.checkpoint

            def job_output(job_id: str, name: str) -> Path:
                return store.materialise_output(job_id, name, call_dir)

            ctx = CallContext(call_dir=call_dir, output_dir=out_dir,
                              image_path=lambda i: store.materialise_image(i, call_dir),
                              job_output=job_output, checkpoint=checkpoint, device=cfg.hardware.get("device", "cpu"))
            mcp_args = spec.build(args, ctx)
            job.result = await client.call(spec.name, mcp_args, timeout=spec.timeout_s, cancel=job.cancel,
                                         retries=1 if spec.permission == "read" else 0)
            job.result = _scrub_paths(job.result, call_dir)
            job.state = "succeeded"
        except CallCancelled as exc:
            job.state, job.error = "cancelled", _scrub_paths(str(exc), call_dir)
        except ToolCallError as exc:  # messages written for the user, by the runtime or the BioImagingMCP tool
            job.state, job.error = "failed", _scrub_paths(str(exc), call_dir)[:500]
        except FileNotFoundError:
            log.warning("job %s: missing file", job.id, exc_info=True)
            job.state, job.error = "failed", "A file this step needs is missing. Send the image again."
        except ValueError:
            log.warning("job %s: input rejected", job.id, exc_info=True)
            job.state, job.error = "failed", "The step's input was not accepted. Details are in the runtime's log."
        except Exception:  # report, never crash the runtime; the traceback stays in the local log
            log.exception("job %s failed", job.id)
            job.state, job.error = "failed", "The step failed unexpectedly. Details are in the runtime's log."
        finally:
            job.outputs = store.seal_outputs(job.id, out_dir)
            shutil.rmtree(call_dir, ignore_errors=True)  # the decrypted inputs go too
            app.state.tg.start_soon(_remove_later, call_dir)  # a stopped server may still touch it briefly
            job.finished = time.time()
            audit("job_finished", job=job.id, tool=job.tool, state=job.state,
                  seconds=round(job.finished - (job.started or job.created), 2))

    @app.post("/v1/jobs")
    async def create_job(request: Request):
        try:
            body = JobRequest.model_validate(await request.json())
        except (ValidationError, ValueError) as exc:
            return _bad_request(exc)
        spec = TOOLS.get(body.tool)
        if spec is None:
            return _err(404, f"No tool named {body.tool!r} is available from the browser.")
        try:
            args = spec.args.model_validate(body.arguments)
        except ValidationError as exc:
            return _err(422, "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors(include_input=False, include_url=False)))
        if spec.permission == "compute" and not body.approved:
            return _err(403, f"{spec.title} needs your approval before it runs.")
        if sum(j.state in ("queued", "running") for j in jobs.values()) >= MAX_QUEUED:
            return _err(429, "Too many steps waiting. Wait for one to finish.")
        job = Job(secrets.token_hex(16), spec.name, args.model_dump())
        job.provenance = {"runtime": {"name": "bionuclei-runtime", "version": RUNTIME_VERSION},
                          "biomcp_server": dict(client.server_info), "tool": spec.name, "permission": spec.permission,
                          "approved_by_user": body.approved, "inputs": args.model_dump(),
                          "device": cfg.hardware.get("device", "cpu") if spec.permission == "compute" else None,
                          "model_sha256": (_file_sha256(cfg.checkpoint) if spec.permission == "compute" and cfg.checkpoint and cfg.checkpoint.is_file() else None),
                          "status": "Experimental"}
        jobs[job.id] = job
        for old in sorted(jobs.values(), key=lambda j: j.created)[:-MAX_JOBS_KEPT]:
            if old.state not in ("queued", "running"):
                jobs.pop(old.id, None)
        audit("job_created", job=job.id, tool=job.tool, permission=spec.permission, approved=body.approved)
        request.app.state.tg.start_soon(run_job, job, spec, args)
        return job.public()

    def _job(job_id: str) -> Job | None:
        return jobs.get(job_id)

    @app.get("/v1/jobs/{job_id}")
    async def get_job(job_id: str):
        job = _job(job_id)
        return job.public() if job else _err(404, "No such job.")

    @app.post("/v1/jobs/{job_id}/cancel")
    async def cancel_job(job_id: str):
        job = _job(job_id)
        if not job:
            return _err(404, "No such job.")
        if job.state in ("queued", "running"):
            job.cancel.set()
            audit("job_cancel_requested", job=job.id)
        return job.public()

    @app.get("/v1/jobs/{job_id}/files/{name}")
    async def job_file(job_id: str, name: str):
        job = _job(job_id)
        if not job or name not in job.outputs:
            return _err(404, "No such output.")
        data = store.read_output(job_id, name)
        kind = OUTPUT_TYPES.get(Path(name).suffix.lower(), "application/octet-stream")
        return Response(data, media_type=kind, headers={"Content-Disposition": f'attachment; filename="{Path(name).name}"'})

    @app.post("/v1/assistant/plan")
    async def assistant_plan(request: Request):
        try:
            body = PlanRequest.model_validate(await request.json())
        except (ValidationError, ValueError) as exc:
            return _bad_request(exc)
        plan = await anyio.to_thread.run_sync(make_plan, body, cfg.assistant_model)
        audit("assistant_plan", planner=plan["planner"], intent=plan["intent"], steps=[s["tool"] for s in plan["steps"]])
        return plan

    @app.post("/v1/assistant/explain")
    async def assistant_explain(request: Request):
        try:
            body = ExplainRequest.model_validate(await request.json())
        except (ValidationError, ValueError) as exc:
            return _bad_request(exc)
        job = _job(body.job_id)
        if not job:
            return _err(404, "No such job.")
        if job.state != "succeeded":
            return _err(409, f"That step has not succeeded (state: {job.state}). {job.error or ''}".strip())
        # Reading an earlier run: its own files and provenance hold the numbers, not the read step's.
        source = jobs.get(job.arguments.get("job_id", "")) or job
        files = {n: store.read_output(source.id, n) for n in source.outputs if n == "measurements.csv"}
        audit("assistant_explain", job=job.id, tool=job.tool)
        return summarise(job.tool, job.result, files, source.provenance)

    @app.delete("/v1/jobs/{job_id}")
    async def delete_job(job_id: str):
        job = jobs.pop(job_id, None)
        if job and job.state in ("queued", "running"):
            job.cancel.set()
        found = store.delete_job(job_id)
        audit("job_deleted", job=job_id, found=found)
        return {"deleted": bool(job) or found}

    return app


def _scrub_paths(value: Any, call_dir: Path) -> Any:
    """Tool results may echo scratch paths. Replace them, so the browser never learns local paths."""
    if isinstance(value, dict):
        return {k: _scrub_paths(v, call_dir) for k, v in value.items()}
    if isinstance(value, list):
        return [_scrub_paths(v, call_dir) for v in value]
    if isinstance(value, str):
        for prefix in (str(call_dir), str(call_dir.resolve()), os.path.expanduser("~")):
            if prefix and prefix in value:
                value = value.replace(prefix, "…")
        return value
    return value


def _private_append(path: Path):
    """Open a log for appending, readable by the owner only."""
    fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
    try:
        os.chmod(path, 0o600)
    except OSError:  # pragma: no cover
        pass
    return os.fdopen(fd, "a", encoding="utf-8")


async def _remove_later(path: Path, delay: float = 5.0) -> None:
    await anyio.sleep(delay)
    shutil.rmtree(path, ignore_errors=True)


_SHA_CACHE: dict[tuple, str] = {}


def _file_sha256(path: Path) -> str:
    st = path.stat()
    key = (str(path), st.st_size, st.st_mtime)
    if key not in _SHA_CACHE:
        h = hashlib.sha256()
        with open(path, "rb") as f:
            for block in iter(lambda: f.read(1 << 20), b""):
                h.update(block)
        _SHA_CACHE[key] = h.hexdigest()
    return _SHA_CACHE[key]
