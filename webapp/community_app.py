"""Standalone public BioNuclei Community Analyzer service."""
from __future__ import annotations

import base64
import io
import json
import os
from typing import Annotated

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response

from bionuclei.checkpoint_identity import checkpoint_identity

from .app import _checkpoint, _png_data_url
from .security import harden
from .auth import authenticate_backup, authenticate_optional, create_guest_token
from . import community as community_service
from .community import DEFAULT_RESULT_RETENTION_HOURS, MAX_UPLOAD_BYTES, ServerBusyError, create_job, delete_job, delete_research_copy, get_job, get_jobs_for_user, read_archive, read_result


app = FastAPI(title="BioNuclei Community Analyzer", version="0.3.3", description="Transient public image analysis service with optional account history.")
PUBLIC_SITE_ORIGIN = "https://burhanabdullah.github.io"


def _configured_origins(value: str | None) -> list[str]:
    """Keep the published GitHub Pages analyzer able to call the public API.

    Operators may restrict additional origins through BIONUCLEI_ALLOWED_ORIGINS,
    but that setting must not accidentally disable the only supported public UI.
    Wildcard mode remains available because this API intentionally uses no cookies.
    """
    raw = value if value is not None else "*"
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    if "*" in origins:
        return ["*"]
    if PUBLIC_SITE_ORIGIN not in origins:
        origins.append(PUBLIC_SITE_ORIGIN)
    return origins or [PUBLIC_SITE_ORIGIN]


allowed_origins = _configured_origins(os.getenv("BIONUCLEI_ALLOWED_ORIGINS"))
# Security headers, body size and rate limits run inside CORS, so even a refusal carries CORS headers the page can read.
harden(app, max_body_bytes=MAX_UPLOAD_BYTES + 1024 * 1024, upload_paths=("/analyze",), server_full=community_service.server_full)
app.add_middleware(CORSMiddleware,allow_origins=allowed_origins or ["*"],allow_credentials=False,allow_methods=["GET","POST","DELETE"],allow_headers=["*"])

@app.get("/")
def root():
    return {"service":"bionuclei-community-analyzer","version":"0.3.3","status":"online","health":"/health","algorithms":"/algorithms","authentication":"account optional. Guest sessions use an ephemeral job token","retention":"original uploads are deleted after processing. Results are disposable and expire after one hour"}

@app.get("/health")
def health():
    try: available=_checkpoint().is_file()
    except Exception: available=False
    # Report only: which model file is running, and whether it is the released checkpoint.
    ident=checkpoint_identity(os.getenv("BIONUCLEI_CHECKPOINT")) if available else checkpoint_identity(None)
    return {"status":"ok" if available else "degraded","service":"bionuclei-community-analyzer","checkpoint_available":available,**ident,"render_git_commit":os.getenv("RENDER_GIT_COMMIT","unknown"),"render_git_branch":os.getenv("RENDER_GIT_BRANCH","unknown"),"max_upload_bytes":MAX_UPLOAD_BYTES,"supported_input_formats":[".tif",".tiff",".nd2"],"account_required":False,"guest_access":True,"input_retention":"transient","result_retention_hours":DEFAULT_RESULT_RETENTION_HOURS}

@app.get("/algorithms")
def algorithms():
    return {"default":"auto","reports_available":[{"id":"nuclei","name":"Nuclei","status":"available"},{"id":"morphology","name":"Morphology","status":"available"},{"id":"intensity","name":"Intensity","status":"available"}]}

@app.post("/guest-session")
def guest_session():
    return {"guest_token":create_guest_token(),"mode":"guest","persisted":False}

@app.post("/analyze")
async def analyze(request:Request,image:Annotated[UploadFile,File(...)],research_consent:Annotated[bool,Form()]=False,algorithm_profile:Annotated[str,Form()]="auto",analysis_modules:Annotated[str,Form()]="nuclei,morphology,intensity",nd2_channel:Annotated[int,Form()]=0,nd2_time:Annotated[int,Form()]=0,nd2_z:Annotated[int,Form()]=0,nd2_field:Annotated[int,Form()]=0):
    if research_consent:
        raise HTTPException(
            status_code=400,
            detail="Research retention is not implemented. Uploads are processed transiently and are not used for training.",
        )
    user=authenticate_optional(request);data=await image.read(MAX_UPLOAD_BYTES+1)
    if not data: raise HTTPException(status_code=400,detail="Uploaded image is empty")
    modules=[x.strip().lower() for x in analysis_modules.split(",") if x.strip()]
    try: job_id=create_job(data,image.filename or "uploaded-image.tif",user.id,False,algorithm_profile,modules,channel=nd2_channel,time=nd2_time,z=nd2_z,field=nd2_field)
    except ValueError as exc: raise HTTPException(status_code=400,detail=str(exc)) from exc
    except ServerBusyError as exc: raise HTTPException(status_code=429,detail=str(exc),headers={"Retry-After":"60"}) from exc
    return {"job_id":job_id,"status":"queued","poll":f"/jobs/{job_id}","progress":f"/jobs/{job_id}/progress","account":user.email or ("guest" if user.guest else user.id),"guest":user.guest,"research_consent":False,"analysis_modules":modules}

@app.get("/jobs")
def jobs(request:Request):
    user=authenticate_optional(request);return {"jobs":get_jobs_for_user(user.id)}

@app.get("/jobs/{job_id}")
def job(request:Request,job_id:str):
    user=authenticate_optional(request);payload=get_job(job_id,user.id)
    if payload is None: raise HTTPException(status_code=404,detail="Analysis job not found")
    if payload.get("status")=="completed" and payload.get("result") is None:
        try:
            payload["result"]=json.loads(read_result(job_id,user.id,"results.json").decode("utf-8"))
        except (FileNotFoundError,ValueError,json.JSONDecodeError,OSError):
            pass
    return payload

@app.get("/jobs/{job_id}/progress")
def progress(request:Request,job_id:str):
    """Return truthful fine-grained progress derived from actual pipeline artifacts."""
    user=authenticate_optional(request)
    payload=get_job(job_id,user.id)
    if payload is None: raise HTTPException(status_code=404,detail="Analysis job not found")
    root = __import__("webapp.community", fromlist=["_job_dir"])._job_dir(job_id)
    output = root / "results"
    status = str(payload.get("status") or "queued").lower()
    stages = [
        ("queued", "1 · Analysis started", "Analysis job accepted and waiting for execution.", 12),
        ("planning", "2 · Quality & planning", "Input-quality gate and adaptive analysis plan are running.", 24),
        ("running", "3 · Boundary U-Net inference", "Boundary U-Net is generating the nuclear prediction.", 52),
        ("measuring", "4 · Instance measurements", "Detected nuclei are being separated and measured.", 68),
        ("expert_review", "5 · Expert evidence review", "Evidence-constrained specialist agents are reviewing the measured result.", 84),
        ("packaging", "6 · Report packaging", "The report and downloadable analysis package are being assembled.", 94),
        ("completed", "7 · Complete", "Analysis complete. The report is ready to download.", 100),
        ("failed", "Analysis failed", "Analysis failed. Cleanup status is reported separately.", 0),
    ]
    phase = status if status in {name for name, *_ in stages} else "queued"
    if output.exists():
        if (output / "expert_agents.json").is_file(): phase = "packaging" if status != "completed" else "completed"
        elif (output / "nuclei_analysis.csv").is_file(): phase = "expert_review"
        elif (output / "segmentation_mask.tif").is_file(): phase = "measuring"
        elif (output / "adaptive_plan.json").is_file(): phase = "running" if status == "running" else "planning"
    if status == "completed": phase = "completed"
    if status == "failed": phase = "failed"
    if status not in {"completed","failed","planning","running"} and not output.exists(): phase = "queued"
    selected = next(item for item in stages if item[0] == phase)
    message = selected[2]
    cleanup_status = "pending"
    if status == "completed":
        # Completion is only persisted after transient input cleanup succeeds.
        cleanup_status = "verified"
    elif status == "failed":
        error = str(payload.get("error") or "")
        if error.endswith(community_service._FAILED_JOB_CLEANUP_SUFFIX):
            cleanup_status = "incomplete"
            message = (
                "Analysis failed. Cleanup is incomplete. Transient artifacts may remain. "
                "Automatic cleanup retries will continue. Please retry later."
            )
        elif error in {
            community_service._FAILED_JOB_ERROR,
            community_service._INTERRUPTED_JOB_ERROR,
        }:
            cleanup_status = "verified"
            message = (
                "Analysis failed. Transient input/result artifacts were removed and "
                "cleanup was verified. Please retry the analysis."
            )
        elif error.startswith(community_service.INPUT_REJECTED_PREFIX):
            # Deterministic, user-safe input rejection written by the worker itself;
            # it is only stored without the cleanup suffix when cleanup succeeded.
            cleanup_status = "verified"
            message = error + " Uploaded data was removed."
        else:
            # Legacy or unrecognized error records do not prove that cleanup succeeded.
            cleanup_status = "unknown"
            message = (
                "Analysis failed. Cleanup status is unknown. Do not assume transient "
                "input/result artifacts were removed."
            )
    report_ready = (
        status == "completed"
        and output.exists()
        and (output / "analysis_report.pdf").is_file()
    )
    return {
        "job_id": job_id,
        "status": status,
        "phase": phase,
        "label": selected[1],
        "message": message,
        "progress": selected[3],
        "pipeline_truth_source": "filesystem artifacts plus job status",
        "expert_agents_started": (
            (output / "expert_agents.json").is_file() if output.exists() else False
        ),
        "report_ready": report_ready,
        "cleanup_status": cleanup_status,
    }

@app.get("/jobs/{job_id}/preview/{filename}")
def preview(request:Request,job_id:str,filename:str):
    if filename not in {"overlay.tif","segmentation_mask.tif"}: raise HTTPException(status_code=404,detail="Unsupported preview file")
    user=authenticate_optional(request)
    try:
        data_url=_png_data_url(io.BytesIO(read_result(job_id,user.id,filename)));return Response(content=base64.b64decode(data_url.split(",",1)[1]),media_type="image/png",headers={"Cache-Control":"no-store"})
    except FileNotFoundError as exc: raise HTTPException(status_code=404,detail=str(exc)) from exc
    except ValueError as exc: raise HTTPException(status_code=400,detail=str(exc)) from exc

@app.get("/jobs/{job_id}/download")
def download(request:Request,job_id:str):
    user=authenticate_optional(request)
    try: archive=read_archive(job_id,user.id)
    except FileNotFoundError as exc: raise HTTPException(status_code=404,detail=str(exc)) from exc
    return Response(content=archive,media_type="application/zip",headers={"Cache-Control":"no-store","Content-Disposition":f'attachment; filename="bionuclei-{job_id}.zip"'})

@app.get("/jobs/{job_id}/files/{filename}")
def result_file(request:Request,job_id:str,filename:str):
    user=authenticate_optional(request)
    try: data=read_result(job_id,user.id,filename)
    except (FileNotFoundError,ValueError) as exc: raise HTTPException(status_code=404,detail=str(exc)) from exc
    media="application/json" if filename.endswith(".json") else "text/csv" if filename.endswith(".csv") else "application/pdf" if filename.endswith(".pdf") else "text/html" if filename.endswith(".html") else "image/tiff"
    return Response(content=data,media_type=media,headers={"Cache-Control":"no-store","Content-Disposition":f'attachment; filename="{filename}"'})

@app.delete("/jobs/{job_id}/research-copy")
def remove_research_copy(request: Request, job_id: str):
    user = authenticate_optional(request)
    try:
        deleted = delete_research_copy(job_id, user.id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"job_id": job_id, "research_copy_deleted": deleted}


@app.delete("/jobs/{job_id}")
def remove_job(request:Request,job_id:str):
    user=authenticate_optional(request)
    try: deleted=delete_job(job_id,user.id)
    except FileNotFoundError as exc: raise HTTPException(status_code=404,detail=str(exc)) from exc
    return {"job_id":job_id,"deleted":deleted}

def main():
    import uvicorn
    uvicorn.run("webapp.community_app:app",host="0.0.0.0",port=int(os.getenv("PORT","8000")))


@app.get("/admin/backup")
def admin_backup(request: Request):
    """Encrypted backup archive for the administrator's scheduled backup client.

    The archive holds stored files exactly as they are on disk (AES-256-GCM
    ciphertext) plus a manifest. It never contains the encryption key. Only the
    three most recent server-side archives are kept.
    """
    authenticate_backup(request)
    from bionuclei.storage import SecureStore, StorageConfigError
    try:
        store = SecureStore.from_env()
    except StorageConfigError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not store.encrypted:
        # BIONUCLEI_ALLOW_UNENCRYPTED_STORAGE is for local testing; a backup made from it would be plaintext.
        raise HTTPException(status_code=503, detail="Backups are served only from encrypted storage. Set BIONUCLEI_DATA_KEY.")
    backups = store.root / "system" / "backups"
    archive, digest, manifest = store.build_backup(backups)
    for old in sorted(backups.glob("bionuclei-backup-*.tar.gz"))[:-3]:
        old.unlink(missing_ok=True)
    return FileResponse(archive, media_type="application/gzip", filename=archive.name,
                        headers={"X-Backup-SHA256": digest, "X-Backup-Files": str(manifest["file_count"]),
                                 "X-Backup-Encrypted": "true" if manifest["encrypted"] else "false",
                                 "Cache-Control": "no-store"})
