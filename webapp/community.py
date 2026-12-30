"""Public community-analysis job service for BioNuclei.

The service processes uploaded images transiently. The original input is deleted
when processing finishes. Results are retained only until the user downloads or
deletes them, or the short server-side expiry is reached.
"""
from __future__ import annotations

import gc
import hashlib
import json
import math
import os
import shutil
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import numpy as np
import pandas as pd
import tifffile

from bionuclei.adaptive_agent import build_plan, to_dict
from bionuclei.expert_agents import SPECIALIST_AGENTS, run_expert_agents
from bionuclei.inference import predict
from bionuclei.input_recognition import InputRejected, recognize_tiff
from bionuclei.file_types import check_upload
from bionuclei.report import build_report
from . import job_crypto
from .app import _checkpoint

JOB_ROOT = Path(os.getenv("BIONUCLEI_JOB_DIR", "/tmp/bionuclei-community-jobs")).expanduser()
DB_PATH = JOB_ROOT / "jobs.sqlite3"
JOB_ROOT.mkdir(parents=True, exist_ok=True)
MAX_UPLOAD_BYTES = int(os.getenv("BIONUCLEI_MAX_UPLOAD_BYTES", str(25 * 1024 * 1024)))
# Protection for a small shared server:
#  - at most MAX_CONCURRENT_JOBS analyses run at once, the rest wait in the queue,
#  - at most MAX_ACTIVE_JOBS jobs are queued or running in total, MAX_ACTIVE_JOBS_PER_USER per guest or account,
#  - a TIFF whose pixels would decode to more than MAX_DECODED_BYTES is refused before decoding,
#    so a small compressed file cannot expand to fill the server's memory.
MAX_CONCURRENT_JOBS = max(1, int(os.getenv("BIONUCLEI_MAX_CONCURRENT_JOBS", "2")))
MAX_ACTIVE_JOBS = max(1, int(os.getenv("BIONUCLEI_MAX_ACTIVE_JOBS", "8")))
MAX_ACTIVE_JOBS_PER_USER = max(1, int(os.getenv("BIONUCLEI_MAX_ACTIVE_JOBS_PER_USER", "2")))
MAX_DECODED_BYTES = int(os.getenv("BIONUCLEI_MAX_DECODED_BYTES", str(512 * 1024 * 1024)))
ACTIVE_STATUSES = ("queued", "planning", "running", "measuring", "expert_review", "packaging")
_RUN_SLOTS = threading.BoundedSemaphore(MAX_CONCURRENT_JOBS)


class ServerBusyError(Exception):
    """Too many analyses are queued. The caller should retry later (HTTP 429)."""


def _active_job_counts(user_id: str) -> tuple[int, int]:
    placeholders = ",".join("?" for _ in ACTIVE_STATUSES)
    with DB_LOCK, _db() as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM jobs WHERE status IN ({placeholders})", ACTIVE_STATUSES).fetchone()[0]
        mine = conn.execute(f"SELECT COUNT(*) FROM jobs WHERE status IN ({placeholders}) AND user_id = ?", (*ACTIVE_STATUSES, user_id)).fetchone()[0]
    return int(total), int(mine)


def server_full() -> bool:
    """True when the queue already holds MAX_ACTIVE_JOBS analyses, checked before an upload is read."""
    total, _ = _active_job_counts("")
    return total >= MAX_ACTIVE_JOBS


MAX_TIFF_PAGES = int(os.getenv("BIONUCLEI_MAX_TIFF_PAGES", "2000"))
MAX_PLANE_PIXELS = int(os.getenv("BIONUCLEI_MAX_PLANE_PIXELS", str(100_000_000)))


def _tiff_header_summary(data: bytes) -> tuple[int, int, int]:
    """Decoded bytes of the largest series, page count and largest plane in pixels, from the TIFF header only."""
    import io

    with tifffile.TiffFile(io.BytesIO(data)) as tif:
        sizes = [int(np.prod(series.shape)) * np.dtype(series.dtype).itemsize for series in tif.series]
        pages = len(tif.pages)
        plane = max((int(page.imagewidth) * int(page.imagelength) for page in tif.pages[:MAX_TIFF_PAGES + 1] if hasattr(page, "imagewidth")), default=0)
    return max(sizes or [0]), pages, plane


def _decoded_tiff_bytes(data: bytes) -> int:
    """Bytes the largest image series would need once decoded, read from the TIFF header only."""
    return _tiff_header_summary(data)[0]
DEFAULT_RESULT_RETENTION_HOURS = int(os.getenv("BIONUCLEI_RESULT_RETENTION_HOURS", "1"))
ENABLED_MODULES = {"nuclei", "morphology", "intensity"}
ALLOWED_UPLOAD_SUFFIXES = {".tif", ".tiff", ".nd2"}
DB_LOCK = threading.Lock()
INFERENCE_LOCK = threading.Lock()
ACTIVE_JOB_THREADS: dict[str, threading.Thread] = {}
ACTIVE_JOB_THREADS_LOCK = threading.Lock()
STALE_JOB_RECOVERY_MINUTES = max(1, int(os.getenv("BIONUCLEI_STALE_JOB_RECOVERY_MINUTES", "3")))


def _db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            user_id TEXT,
            input_sha256 TEXT,
            input_name TEXT,
            retained_copy INTEGER NOT NULL DEFAULT 0,
            research_consent INTEGER NOT NULL DEFAULT 0,
            algorithm_profile TEXT NOT NULL,
            analysis_modules TEXT NOT NULL DEFAULT 'nuclei,morphology,intensity',
            result_json TEXT,
            error TEXT
        )"""
    )
    columns = {row[1] for row in conn.execute("PRAGMA table_info(jobs)").fetchall()}
    if "user_id" not in columns:
        conn.execute("ALTER TABLE jobs ADD COLUMN user_id TEXT")
    if "analysis_modules" not in columns:
        conn.execute("ALTER TABLE jobs ADD COLUMN analysis_modules TEXT NOT NULL DEFAULT 'nuclei,morphology,intensity'")
    if "data_key" not in columns:
        # Per-job AES-256-GCM key, wrapped by the master key (webapp/job_crypto.py).
        conn.execute("ALTER TABLE jobs ADD COLUMN data_key TEXT")
    conn.commit()
    return conn


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _set_job(job_id: str, **fields: object) -> None:
    fields["updated_at"] = _now().isoformat()
    assignments = ", ".join(f"{k} = ?" for k in fields)
    values = list(fields.values()) + [job_id]
    with DB_LOCK, _db() as conn:
        conn.execute(f"UPDATE jobs SET {assignments} WHERE id = ?", values)
        conn.commit()


def _get_job(job_id: str, user_id: str | None = None) -> sqlite3.Row | None:
    with DB_LOCK, _db() as conn:
        if user_id is None:
            return conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return conn.execute("SELECT * FROM jobs WHERE id = ? AND user_id = ?", (job_id, user_id)).fetchone()


def _job_dir(job_id: str) -> Path:
    return JOB_ROOT / job_id



def _resolve_result_reference(results: dict[str, object], reference: str) -> tuple[bool, object]:
    value: object = results
    for key in reference.split("."):
        if not isinstance(value, dict) or key not in value:
            return False, None
        value = value[key]
    return True, value


def _validate_specialist_artifact(results: dict[str, object], expert: object) -> None:
    """Fail closed before publication unless specialist output is complete and evidence-bound."""
    def reject(reason: str) -> None:
        raise ValueError("Specialist evidence gate rejected publication: " + reason)

    if not isinstance(expert, dict):
        reject("artifact is not an object")
    if expert.get("agent_version") != "1.2":
        reject("unsupported specialist artifact version")
    if results.get("scientific_execution") is not True:
        reject("result is not marked as a scientific execution")
    model = results.get("model")
    if not isinstance(model, dict) or model.get("weights_updated_during_analysis") is not False:
        reject("frozen-weight inference assertion is absent or false")
    execution = expert.get("execution")
    if not isinstance(execution, dict) or execution.get("status") != "completed":
        reject("execution is incomplete")
    job_id = results.get("job_id")
    input_sha256 = results.get("input_sha256")
    if not isinstance(job_id, str) or not job_id.strip() or execution.get("job_id") != job_id or execution.get("job_id_valid") is not True:
        reject("job binding is missing or invalid")
    if not isinstance(input_sha256, str) or len(input_sha256) != 64 or any(c not in "0123456789abcdefABCDEF" for c in input_sha256):
        reject("result input SHA-256 is malformed")
    if execution.get("input_sha256") != input_sha256 or execution.get("input_hash_valid") is not True:
        reject("input hash binding is missing or invalid")

    agents = expert.get("agents")
    expected = set(SPECIALIST_AGENTS)
    if not isinstance(agents, list) or len(agents) != len(expected):
        reject("expected eight specialist reviewers")
    names = [agent.get("agent") for agent in agents if isinstance(agent, dict)]
    if len(names) != len(agents) or set(names) != expected or len(set(names)) != len(names):
        reject("reviewer set is incomplete, duplicated, or unknown")
    completed_count = sum(agent.get("status") == "completed" for agent in agents)
    not_applicable_count = sum(agent.get("status") == "not_applicable" for agent in agents)
    resolved_count = completed_count + not_applicable_count
    incomplete_agents = [agent["agent"] for agent in agents if agent.get("status") not in {"completed", "not_applicable"}]
    if execution.get("agent_count") != len(agents) or execution.get("completed_agent_count") != completed_count:
        reject("completed reviewer counts do not match reviewer output")
    if execution.get("status") != "completed":
        reject("execution is incomplete")
    if execution.get("not_applicable_agent_count") != not_applicable_count or execution.get("resolved_agent_count") != resolved_count:
        reject("not-applicable or resolved reviewer counts do not match reviewer output")
    if execution.get("incomplete_agents") != incomplete_agents or execution.get("incomplete_reasons") != []:
        reject("execution manifest reports incomplete reviewers")
    analysis_modules = results.get("analysis_modules")
    if not isinstance(analysis_modules, list) or any(not isinstance(module, str) for module in analysis_modules) or len(set(analysis_modules)) != len(analysis_modules):
        reject("result analysis_modules are invalid or duplicated")
    canonical_analysis_modules = sorted(analysis_modules)
    if execution.get("analysis_modules") != canonical_analysis_modules:
        reject("execution analysis modules do not match the canonical computed result")
    module_requirements = {"morphology_agent": {"morphology"}, "intensity_agent": {"intensity"}, "biological_interpretation_agent": {"morphology", "intensity"}}

    for agent in agents:
        name = str(agent.get("agent"))
        unselected = sorted(module_requirements.get(name, set()) - set(analysis_modules))
        if unselected:
            empty_payload = "{}"
            expected_observation = "Not applicable: required analysis module(s) not selected: " + ", ".join(unselected) + "."
            expected_limitation = "This reviewer did not execute because its required modules were not selected. No findings or quantitative claims are asserted."
            if agent.get("status") != "not_applicable":
                reject("reviewer should be not_applicable because required modules were not selected: " + name)
            if agent.get("observations") != [expected_observation] or agent.get("limitations") != [expected_limitation]:
                reject("not-applicable reviewer reason or limitations are invalid: " + name)
            if agent.get("evidence_references") != [] or agent.get("missing_evidence_references") != [] or agent.get("quantitative_claims") != []:
                reject("not-applicable reviewer cannot assert evidence or measurements: " + name)
            if agent.get("evidence_payload") != empty_payload or agent.get("evidence_sha256") != hashlib.sha256(empty_payload.encode("utf-8")).hexdigest():
                reject("not-applicable reviewer empty-evidence digest is invalid: " + name)
            continue
        if agent.get("status") != "completed":
            reject("reviewer is incomplete: " + name)
        references = agent.get("evidence_references")
        if not isinstance(references, list) or not references or any(not isinstance(ref, str) for ref in references):
            reject("reviewer has no valid evidence references: " + name)
        if len(set(references)) != len(references) or agent.get("missing_evidence_references") != []:
            reject("reviewer has unresolved or duplicate evidence references: " + name)
        evidence_payload = agent.get("evidence_payload")
        evidence_sha256 = agent.get("evidence_sha256")
        if not isinstance(evidence_payload, str) or not evidence_payload:
            reject("reviewer evidence payload is missing: " + name)
        if not isinstance(evidence_sha256, str) or len(evidence_sha256) != 64:
            reject("reviewer evidence digest is malformed: " + name)
        if hashlib.sha256(evidence_payload.encode("utf-8")).hexdigest() != evidence_sha256:
            reject("reviewer evidence digest mismatch: " + name)
        try:
            evidence = json.loads(evidence_payload)
        except (TypeError, ValueError):
            reject("reviewer evidence payload is invalid JSON: " + name)
        if not isinstance(evidence, dict) or sorted(evidence) != sorted(references):
            reject("reviewer evidence keys do not match references: " + name)
        for reference in references:
            found, value = _resolve_result_reference(results, reference)
            if not found or evidence.get(reference) != value:
                reject("reviewer evidence differs from computed result: " + reference)

        claims = agent.get("quantitative_claims")
        if not isinstance(claims, list):
            reject("quantitative claims are missing: " + name)
        for claim in claims:
            if not isinstance(claim, dict) or not isinstance(claim.get("reference"), str) or not isinstance(claim.get("unit"), str) or not claim["unit"].strip():
                reject("quantitative claim schema is invalid: " + name)
            reference = claim["reference"]
            found, value = _resolve_result_reference(results, reference)
            if not found or isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
                reject("quantitative claim does not resolve to a finite measured value: " + reference)
            if claim.get("value") != value:
                reject("quantitative claim differs from computed measurement: " + reference)
            if not any(reference == path or reference.startswith(path + ".") for path in references):
                reject("quantitative claim is not covered by declared evidence: " + reference)

    training_status = expert.get("training_status")
    if not isinstance(training_status, dict):
        reject("training provenance status is missing")
    if training_status.get("verified") is not True and training_status.get("claim_allowed") is not False:
        reject("unverified training provenance was not explicitly disallowed")
    model_metadata = results.get("model")
    if not isinstance(model_metadata, dict) or model_metadata.get("weights_updated_during_analysis") is not False:
        reject("frozen model-weight assertion is absent or false")
    if training_status.get("verified") is not True and model_metadata.get("training_reference") != "Not established":
        reject("unverified training provenance must be labeled Not established")
    execution_payload_json = execution.get("execution_payload_json")
    execution_sha256 = execution.get("execution_sha256")
    if not isinstance(execution_payload_json, str) or not execution_payload_json:
        reject("canonical execution payload is missing")
    if not isinstance(execution_sha256, str) or hashlib.sha256(execution_payload_json.encode("utf-8")).hexdigest() != execution_sha256:
        reject("canonical execution digest mismatch")
    try:
        canonical = json.loads(execution_payload_json)
    except (TypeError, ValueError):
        reject("canonical execution payload is invalid JSON")
    expected_payload = {
        "agent_version": "1.2",
        "analysis_modules": analysis_modules,
        "job_id": job_id,
        "job_id_valid": True,
        "input_sha256": input_sha256,
        "input_hash_valid": True,
        "agents": [
            {
                "agent": agent["agent"],
                "status": agent["status"],
                "observations": agent["observations"],
                "limitations": agent["limitations"],
                "evidence_references": agent["evidence_references"],
                "evidence_sha256": agent["evidence_sha256"],
                "evidence_payload": agent["evidence_payload"],
                "quantitative_claims": agent["quantitative_claims"],
                "missing_evidence_references": agent["missing_evidence_references"],
            }
            for agent in agents
        ],
        "training_status": training_status,
    }
    if canonical != expected_payload:
        reject("canonical execution payload does not match specialist artifact")


_RESULT_ARTIFACTS = frozenset({
    "segmentation_mask.tif",
    "overlay.tif",
    "measurements.csv",
    "results.json",
    "provenance.json",
    "community_input.json",
    "nuclei_analysis.csv",
    "nuclei_report.json",
    "morphology_report.json",
    "intensity_report.json",
    "spatial_report.json",
    "adaptive_plan.json",
    "expert_agents.json",
    "analysis_report.pdf",
    "analysis_report.json",
    "analysis_report.html",
    "signature.json",
})


def _sign_results(output: Path) -> bool:
    """Sign every result artifact when the server has a signing key. Returns True when signed.

    The key comes from BIONUCLEI_SIGNING_KEY (raw Ed25519 private key, URL-safe base64),
    set only in the server environment. Without it, bundles are produced unsigned.
    """
    key = os.getenv("BIONUCLEI_SIGNING_KEY", "").strip()
    if not key:
        return False
    from bionuclei.signing import sign_files

    sign_files(output, _RESULT_ARTIFACTS, key)
    return True


def _seal_results(job_id: str, output: Path) -> None:
    """Encrypt every file in the result folder with the job key, in place."""
    with DB_LOCK, _db() as conn:
        row = conn.execute("SELECT data_key FROM jobs WHERE id=?", (job_id,)).fetchone()
    if row is not None and row["data_key"]:
        key = job_crypto.unwrap_job_key(job_id, row["data_key"])
    else:
        # A job queued before encryption existed has no key yet. Give it one now.
        key, wrapped = job_crypto.new_job_key(job_id)
        _set_job(job_id, data_key=wrapped)
    for path in sorted(output.iterdir()):
        if path.is_file() and not path.is_symlink():
            job_crypto.seal_file_in_place(key, job_id, path)


def _open_input_name(row: sqlite3.Row) -> str | None:
    try:
        key = job_crypto.unwrap_job_key(row["id"], row["data_key"]) if row["data_key"] else None
    except (job_crypto.SealedDataError, IndexError, KeyError):
        key = None
    return job_crypto.open_name(key, row["id"], row["input_name"])


def _archive(job_id: str) -> Path:
    """Package only explicitly approved result artifacts, never the job tree.

    Not called by the worker or the API since results are encrypted at rest: the API builds
    the zip in memory (read_archive). Kept for the cleanup tests that simulate a leftover zip.
    """
    root = _job_dir(job_id)
    results_root = root / "results"
    archive = JOB_ROOT / f"{job_id}.zip"
    with ZipFile(archive, "w", ZIP_DEFLATED) as zf:
        if results_root.is_dir() and not results_root.is_symlink():
            for filename in sorted(_RESULT_ARTIFACTS):
                path = results_root / filename
                # Do not follow symlinks: a result-looking path must not expose
                # the uploaded source or a file outside the result directory.
                if path.is_file() and not path.is_symlink():
                    zf.write(path, Path("results") / filename)
    return archive


_FAILED_JOB_ERROR = (
    "Analysis worker failed before producing a complete result. Please retry the analysis."
)
_INTERRUPTED_JOB_ERROR = (
    "Analysis worker stopped before completing this job. Please retry the analysis."
)
_FAILED_JOB_CLEANUP_SUFFIX = (
    " Cleanup is incomplete. Transient artifacts may remain. "
    "Automatic cleanup retries will continue. Please retry the analysis later."
)


def _path_entry_exists(path: Path) -> bool:
    """Check a filesystem entry without treating metadata errors as absence.

    Path.exists() suppresses many OSErrors on newer Python versions. Cleanup
    must fail closed when permissions or filesystem metadata prevent verification.
    lstat() also detects dangling symlinks that exists() would miss.
    """
    try:
        path.lstat()
    except FileNotFoundError:
        return False
    return True


def _remove_transient_input(path: Path, label: str) -> None:
    """Remove and verify one uploaded or extracted source artifact."""
    try:
        path.unlink(missing_ok=True)
    except OSError as exc:
        raise OSError(f"Could not remove transient {label}") from exc
    if _path_entry_exists(path):
        raise OSError(f"Transient {label} remains after cleanup")


def _remove_job_artifacts(job_id: str, root: Path) -> bool:
    """Best-effort remove all transient artifacts and report whether absence was verified."""
    archive = JOB_ROOT / f"{job_id}.zip"
    cleanup_failed = False

    try:
        if _path_entry_exists(root):
            shutil.rmtree(root)
    except OSError as exc:
        cleanup_failed = True
        print(
            f"bionuclei: artifact cleanup deferred for job {job_id} ({type(exc).__name__})",
            flush=True,
        )

    try:
        archive.unlink(missing_ok=True)
    except OSError as exc:
        cleanup_failed = True
        print(
            f"bionuclei: archive cleanup deferred for job {job_id} ({type(exc).__name__})",
            flush=True,
        )

    try:
        if _path_entry_exists(root) or _path_entry_exists(archive):
            cleanup_failed = True
    except OSError as exc:
        cleanup_failed = True
        print(
            f"bionuclei: artifact absence could not be verified for job {job_id} "
            f"({type(exc).__name__})",
            flush=True,
        )

    return not cleanup_failed


INPUT_REJECTED_PREFIX = "Input not suitable for analysis."


def _cleanup_failed_job(
    job_id: str,
    root: Path,
    *,
    failure_message: str = _FAILED_JOB_ERROR,
) -> bool:
    """Persist a truthful failed record and whether transient cleanup was verified."""
    cleanup_ok = _remove_job_artifacts(job_id, root)
    failed_at = _now()
    expires_at = (failed_at + timedelta(hours=DEFAULT_RESULT_RETENTION_HOURS)).isoformat()
    error = failure_message if cleanup_ok else failure_message + _FAILED_JOB_CLEANUP_SUFFIX
    with DB_LOCK, _db() as conn:
        conn.execute(
            "UPDATE jobs SET status = ?, error = ?, updated_at = ?, expires_at = ? WHERE id = ?",
            ("failed", error, failed_at.isoformat(), expires_at, job_id),
        )
        conn.commit()
    return cleanup_ok


def _retry_failed_job_cleanup(job_id: str, user_id: str) -> bool:
    """Retry only failed jobs whose previous artifact cleanup was explicitly incomplete."""
    row = _get_job(job_id, user_id)
    if row is None or row["status"] != "failed":
        return False
    previous_error = str(row["error"] or "")
    if not previous_error.endswith(_FAILED_JOB_CLEANUP_SUFFIX):
        return False

    if not _remove_job_artifacts(job_id, _job_dir(job_id)):
        return False

    # Preserve the original failure reason (worker exception vs. interrupted worker)
    # while removing only the cleanup-warning suffix.
    failure_message = previous_error[: -len(_FAILED_JOB_CLEANUP_SUFFIX)]
    with DB_LOCK, _db() as conn:
        updated = conn.execute(
            "UPDATE jobs SET error = ?, updated_at = ? "
            "WHERE id = ? AND user_id = ? AND status = 'failed' AND error = ?",
            (
                failure_message,
                _now().isoformat(),
                job_id,
                user_id,
                previous_error,
            ),
        )
        conn.commit()
    return updated.rowcount == 1


def _retry_failed_cleanups() -> int:
    """Retry incomplete failed-job cleanup without extending the retention deadline."""
    with DB_LOCK, _db() as conn:
        rows = conn.execute(
            "SELECT id, user_id FROM jobs WHERE status = 'failed' AND error LIKE ?",
            (f"%{_FAILED_JOB_CLEANUP_SUFFIX}",),
        ).fetchall()

    cleaned = 0
    for row in rows:
        if _retry_failed_job_cleanup(str(row["id"]), str(row["user_id"])):
            cleaned += 1
    return cleaned


def _nd2_to_tiff(source: Path, destination: Path, *, channel: int = 0, time: int = 0, z: int = 0, field: int = 0) -> dict[str, object]:
    """Read a Nikon ND2 and deterministically extract one 2-D YX plane."""
    try:
        import nd2
    except ImportError as exc:
        raise RuntimeError("ND2 support requires the optional 'nd2' package") from exc
    with nd2.ND2File(source) as ndfile:
        sizes = dict(ndfile.sizes)
        shape = tuple(ndfile.shape)
        axes = list(sizes.keys())
        if "Y" not in sizes or "X" not in sizes:
            raise ValueError(f"ND2 file has no Y/X image plane: sizes={sizes}")
        requested = {"C": channel, "T": time, "Z": z, "P": field, "S": 0, "V": field}
        # A choice for an axis this file does not have would otherwise be ignored without a word, and the
        # user would get plane 0 labelled as their choice.
        names = {"C": "channel", "T": "time point", "Z": "Z plane", "P": "position"}
        for axis, label in names.items():
            have = axis in sizes or (axis == "P" and "V" in sizes)
            if not have and int(requested[axis]) != 0:
                raise ValueError(f"This ND2 file has no {label} axis (its axes are {', '.join(axes)}), so only {label} 0 exists")
        indexers: list[int | slice] = []
        selected: dict[str, int] = {}
        for axis in axes:
            if axis in {"Y", "X"}:
                indexers.append(slice(None))
                continue
            size = int(sizes[axis])
            value = int(requested.get(axis, 0))
            if value < 0 or value >= size:
                raise ValueError(f"ND2 axis {axis} index {value} outside [0, {size - 1}]")
            indexers.append(value)
            selected[axis] = value
        channel_meta = []
        try:
            for ch in (ndfile.metadata.channels or []):
                meta = ch.channel
                channel_meta.append({"index": int(meta.index), "name": meta.name or "", "excitation_nm": meta.excitationLambdaNm,
                                     "emission_nm": meta.emissionLambdaNm, "source": "ND2 metadata"})
        except Exception:
            channel_meta = []
        frame_axes = [a for a in axes if a not in {"Y", "X"}]
        if "C" not in frame_axes and "S" not in frame_axes:
            # One channel: read only the frame that holds the requested plane, not the whole file, so a
            # multi-gigabyte stack does not have to fit in memory.
            want = {a: selected[a] for a in frame_axes}
            seq = next((i for i, idx in enumerate(ndfile.loop_indices) if all(idx.get(k, 0) == v for k, v in want.items())), None)
            if seq is None:
                raise ValueError(f"No frame in this ND2 file holds {want}")
            plane = np.squeeze(np.asarray(ndfile.read_frame(seq)))
        else:
            # Channels live inside each frame; this path is the one tested on multi-channel files.
            arr = np.asarray(ndfile.asarray())
            plane = np.squeeze(arr[tuple(indexers)])
        if plane.ndim != 2:
            raise ValueError(f"Selected ND2 plane is not 2-D: shape={plane.shape}, axes={axes}, sizes={sizes}")
        tifffile.imwrite(destination, plane)
        record = {"input_format":"ND2","reader":"nd2","reader_version":getattr(nd2,"__version__","unknown"),"source_shape":list(shape),"source_sizes":sizes,"source_axes":axes,"selected_indices":selected,"selected_plane_shape":list(plane.shape),"conversion":"ND2 plane extracted to TIFF for the 2-D BioNuclei inference pipeline","notes":[]}
        if channel_meta:
            from bionuclei.fluorophores import describe_channels
            from bionuclei.input_recognition import _channel_notes
            record["channel_identification"] = describe_channels(channel_meta)
            _channel_notes(record, selected.get("C"))
        return record


def _prepare_input(image_path: Path, root: Path, *, channel: int, time: int, z: int, field: int) -> tuple[Path, dict[str, object]]:
    destination = root / "input_plane.tif"
    if image_path.suffix.lower() != ".nd2":
        # Recognize the TIFF (axes, RGB, stacks, brightfield-like contrast) and
        # write exactly one analysable 2-D plane, or reject with a user-facing reason.
        return destination, recognize_tiff(image_path, destination, channel=channel, time=time, z=z, field=field)
    try:
        return destination, _nd2_to_tiff(image_path, destination, channel=channel, time=time, z=z, field=field)
    except ValueError as exc:
        raise InputRejected(str(exc)) from exc


def _extended_reports(inference_input: Path, output: Path, modules: set[str]) -> dict[str, object]:
    mask_path = output / "segmentation_mask.tif"
    if not mask_path.is_file():
        raise FileNotFoundError("segmentation_mask.tif was not produced by the scientific pipeline")
    mask = np.asarray(tifffile.imread(mask_path))
    image = np.asarray(tifffile.imread(inference_input))
    if mask.shape != image.shape:
        raise ValueError(f"Image and predicted mask shapes differ: {image.shape} != {mask.shape}")
    from skimage.measure import regionprops_table
    from scipy.spatial import cKDTree
    properties = ["label", "area", "centroid", "bbox"]
    if "morphology" in modules:
        properties += ["perimeter", "eccentricity", "solidity", "major_axis_length", "minor_axis_length"]
    if "intensity" in modules:
        properties += ["mean_intensity", "max_intensity", "min_intensity"]
    table = regionprops_table(mask.astype(np.int32), intensity_image=image, properties=tuple(properties))
    frame = pd.DataFrame(table)
    if "morphology" in modules and not frame.empty:
        frame["circularity"] = np.where(frame["perimeter"] > 0, 4.0 * np.pi * frame["area"] / (frame["perimeter"] ** 2), np.nan)
    spatial_summary: dict[str, object] = {
        "instance_count": int(len(frame)),
        "unit": "pixels",
        "mean_nearest_neighbor_distance_px": None,
        "median_nearest_neighbor_distance_px": None,
        "min_nearest_neighbor_distance_px": None,
        "max_nearest_neighbor_distance_px": None,
    }
    if len(frame) >= 2:
        centroids = frame[["centroid-0", "centroid-1"]].to_numpy(dtype=float)
        nearest = cKDTree(centroids).query(centroids, k=2)[0][:, 1]
        frame["nearest_neighbor_distance_px"] = nearest
        spatial_summary.update({
            "mean_nearest_neighbor_distance_px": float(np.mean(nearest)),
            "median_nearest_neighbor_distance_px": float(np.median(nearest)),
            "min_nearest_neighbor_distance_px": float(np.min(nearest)),
            "max_nearest_neighbor_distance_px": float(np.max(nearest)),
        })
    else:
        frame["nearest_neighbor_distance_px"] = np.nan
    frame.to_csv(output / "nuclei_analysis.csv", index=False)
    nuclei_count = int(len(frame))
    summary: dict[str, object] = {"nuclei_count": nuclei_count, "modules": sorted(modules), "measurement_file": "nuclei_analysis.csv", "spatial": spatial_summary}
    (output / "spatial_report.json").write_text(json.dumps(spatial_summary, indent=2) + "\n")
    if "morphology" in modules:
        summary["morphology"] = {"mean_area":float(frame["area"].mean()) if nuclei_count else None,"median_area":float(frame["area"].median()) if nuclei_count else None,"mean_perimeter":float(frame["perimeter"].mean()) if nuclei_count else None,"mean_eccentricity":float(frame["eccentricity"].mean()) if nuclei_count else None,"mean_solidity":float(frame["solidity"].mean()) if nuclei_count else None,"mean_circularity":float(frame["circularity"].mean()) if nuclei_count else None}
        (output / "morphology_report.json").write_text(json.dumps(summary["morphology"], indent=2) + "\n")
    if "intensity" in modules:
        summary["intensity"] = {"mean_nuclear_intensity":float(frame["mean_intensity"].mean()) if nuclei_count else None,"median_nuclear_intensity":float(frame["mean_intensity"].median()) if nuclei_count else None,"mean_max_intensity":float(frame["max_intensity"].mean()) if nuclei_count else None,"max_nuclear_intensity":int(frame["max_intensity"].max()) if nuclei_count else None}
        (output / "intensity_report.json").write_text(json.dumps(summary["intensity"], indent=2) + "\n")
    (output / "nuclei_report.json").write_text(json.dumps({"nuclei_count":nuclei_count,"modules":sorted(modules)}, indent=2) + "\n")
    return summary


def _run_in_slot(*args, **kwargs) -> None:
    """Wait for a free run slot, so only MAX_CONCURRENT_JOBS analyses use the CPU and memory at once."""
    with _RUN_SLOTS:
        _run(*args, **kwargs)


def _run(job_id: str, user_id: str, image_path: Path, original_name: str, research_consent: bool, algorithm_profile: str, analysis_modules: set[str], *, channel: int, time: int, z: int, field: int) -> None:
    root = _job_dir(job_id)
    output = root / "results"
    try:
        _set_job(job_id, status="planning")
        checkpoint = _checkpoint()
        raw = image_path.read_bytes()
        input_sha256 = hashlib.sha256(raw).hexdigest()
        inference_input, input_metadata = _prepare_input(image_path, root, channel=channel, time=time, z=z, field=field)
        plan = build_plan(inference_input, analysis_modules)
        output.mkdir(parents=True, exist_ok=True)
        (output / "adaptive_plan.json").write_text(json.dumps(to_dict(plan), indent=2) + "\n")
        if plan.status == "BLOCKED":
            raise InputRejected("The input-quality gate blocked inference: " + "; ".join(plan.warnings))
        _set_job(job_id, status="running")
        with INFERENCE_LOCK:
            result = predict(inference_input, checkpoint, output, device="cpu")
            gc.collect()
        _set_job(job_id, status="measuring")
        report_summary = _extended_reports(inference_input, output, analysis_modules)
        # Do not publish a completed job until all source bytes have been removed.
        # If removal cannot be verified, the exception path marks the job failed and
        # retries full artifact cleanup rather than exposing results with retained input.
        _remove_transient_input(image_path, "uploaded source image")
        _remove_transient_input(root / "input_plane.tif", "extracted input plane")
        result.update({"job_id":job_id,"analysis_profile":algorithm_profile,"analysis_modules":sorted(analysis_modules),"scientific_execution":True,"input_sha256":input_sha256,"source_filename":original_name,"input_metadata":input_metadata,"reports":report_summary,"adaptive_plan":to_dict(plan),"model":{"architecture":"Boundary U-Net","prediction_target":["background","nuclear interior","nuclear boundary"],"training_reference":"Not established","weights_updated_during_analysis":False}})
        _set_job(job_id, status="expert_review")
        expert = run_expert_agents(result)
        _validate_specialist_artifact(result, expert)
        result["expert_agents"] = expert
        (output / "expert_agents.json").write_text(json.dumps(expert, indent=2) + "\n")
        (output / "results.json").write_text(json.dumps(result, indent=2) + "\n")
        (output / "community_input.json").write_text(json.dumps({"source_filename":original_name,"source_sha256":input_sha256,**input_metadata}, indent=2) + "\n")
        _set_job(job_id, status="packaging")
        build_report(result, output)
        _sign_results(output)
        _seal_results(job_id, output)
        expiry = _now() + timedelta(hours=DEFAULT_RESULT_RETENTION_HOURS)
        _set_job(job_id,status="completed",expires_at=expiry.isoformat(),input_sha256=input_sha256,retained_copy=0,research_consent=0)
    except Exception as exc:
        try:
            if isinstance(exc, InputRejected):
                # Deterministic, user-safe reason: tell the user what to change.
                _cleanup_failed_job(job_id, root, failure_message=f"{INPUT_REJECTED_PREFIX} {exc}")
            else:
                _cleanup_failed_job(job_id, root)
        except Exception as cleanup_exc:
            print(f"bionuclei failure cleanup warning for {job_id}: {type(cleanup_exc).__name__}: {cleanup_exc}",flush=True)
        print(f"bionuclei job {job_id} failed: {type(exc).__name__}: {exc}",flush=True)
    finally:
        # Input planes are transient even when the worker fails. Record cleanup
        # failures rather than silently treating ignore_errors as successful deletion.
        try:
            image_path.unlink(missing_ok=True)
        except OSError as exc:
            print(
                f"bionuclei: source input cleanup deferred for job {job_id} "
                f"({type(exc).__name__})",
                flush=True,
            )
        try:
            (root / "input_plane.tif").unlink(missing_ok=True)
        except OSError as exc:
            print(
                f"bionuclei: extracted input-plane cleanup deferred for job {job_id} "
                f"({type(exc).__name__})",
                flush=True,
            )

        current_row = _get_job(job_id, user_id)
        if current_row is None:
            if not _remove_job_artifacts(job_id, root):
                print(
                    f"bionuclei: orphan artifact cleanup remains incomplete for job {job_id}",
                    flush=True,
                )
        elif current_row["status"] == "failed":
            _retry_failed_job_cleanup(job_id, user_id)

        with ACTIVE_JOB_THREADS_LOCK:
            if ACTIVE_JOB_THREADS.get(job_id) is threading.current_thread():
                ACTIVE_JOB_THREADS.pop(job_id, None)


def create_job(data: bytes, original_name: str, user_id: str, research_consent: bool, algorithm_profile: str, analysis_modules: list[str] | None = None, *, channel: int = 0, time: int = 0, z: int = 0, field: int = 0) -> str:
    if len(data) > MAX_UPLOAD_BYTES:
        raise ValueError(f"Upload exceeds {MAX_UPLOAD_BYTES} bytes")
    suffix = Path(original_name or "").suffix.lower()
    # Identify the file by its contents first: the name is not trusted.
    kind = check_upload(data[:512], original_name or "")
    if not kind.accepted:
        raise ValueError(kind.message())
    if suffix not in ALLOWED_UPLOAD_SUFFIXES:
        raise ValueError("Unsupported image format. Upload a TIFF (.tif/.tiff) or Nikon ND2 (.nd2) file.")
    if (kind.kind == "nd2") != (suffix == ".nd2"):
        raise ValueError(f"The file name ends in {suffix} but the contents are a {kind.label}. Rename it with the correct extension and upload again.")
    if algorithm_profile not in {"auto", "nucleus-segmentation"}:
        raise ValueError("Unsupported analysis profile")
    modules = set(analysis_modules or ["nuclei", "morphology", "intensity"])
    modules.add("nuclei")
    unknown = modules - ENABLED_MODULES
    if unknown:
        raise ValueError(f"Unsupported analysis modules: {', '.join(sorted(unknown))}")
    if any(value < 0 for value in (channel, time, z, field)):
        raise ValueError("ND2 indices must be non-negative")
    if kind.kind in ("tiff", "bigtiff"):
        try:
            decoded, pages, plane = _tiff_header_summary(data)
        except Exception as exc:
            raise ValueError("The TIFF could not be read. Check that the file is complete and not damaged.") from exc
        if pages > MAX_TIFF_PAGES:
            raise ValueError(f"The TIFF has {pages} pages, more than this server accepts ({MAX_TIFF_PAGES}). Send fewer planes, for example one channel or a Z projection.")
        if plane > MAX_PLANE_PIXELS:
            raise ValueError(f"One plane has {plane} pixels, more than this server accepts ({MAX_PLANE_PIXELS}). Crop the image first.")
        if decoded > MAX_DECODED_BYTES:
            raise ValueError(f"The image would need {decoded / 2**20:.0f} MiB once decoded, more than this server allows ({MAX_DECODED_BYTES / 2**20:.0f} MiB). Crop it or send one channel and plane.")
    total, mine = _active_job_counts(user_id)
    if mine >= MAX_ACTIVE_JOBS_PER_USER:
        raise ServerBusyError(f"You already have {mine} analyses waiting or running. Wait for one to finish, then try again.")
    if total >= MAX_ACTIVE_JOBS:
        raise ServerBusyError("The server is busy with other analyses. Try again in a minute.")
    job_id = uuid.uuid4().hex
    root = _job_dir(job_id)
    root.mkdir(parents=True, exist_ok=True)
    input_path = root / f"input{suffix}"
    input_path.write_bytes(data)
    expires = _now() + timedelta(hours=DEFAULT_RESULT_RETENTION_HOURS)
    with DB_LOCK, _db() as conn:
        job_key, wrapped_key = job_crypto.new_job_key(job_id)
        conn.execute("INSERT INTO jobs(id,status,created_at,updated_at,expires_at,user_id,input_name,retained_copy,research_consent,algorithm_profile,analysis_modules,data_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (job_id,"queued",_now().isoformat(),_now().isoformat(),expires.isoformat(),user_id,job_crypto.seal_name(job_key, job_id, original_name),0,0,algorithm_profile,",".join(sorted(modules)),wrapped_key))
        conn.commit()
    worker = threading.Thread(
        target=_run_in_slot,
        args=(job_id, user_id, input_path, original_name, False, algorithm_profile, modules),
        kwargs={"channel": channel, "time": time, "z": z, "field": field},
        name=f"bionuclei-job-{job_id[:8]}",
        daemon=True,
    )
    with ACTIVE_JOB_THREADS_LOCK:
        ACTIVE_JOB_THREADS[job_id] = worker
    try:
        worker.start()
    except Exception as exc:
        with ACTIVE_JOB_THREADS_LOCK:
            ACTIVE_JOB_THREADS.pop(job_id, None)
        _cleanup_failed_job(job_id, root)
        raise RuntimeError("Could not start the analysis worker. The job was recorded as failed.") from exc
    return job_id


def serialize(row: sqlite3.Row) -> dict[str, object]:
    result = json.loads(row["result_json"]) if row["result_json"] else None
    return {"job_id":row["id"],"status":row["status"],"created_at":row["created_at"],"updated_at":row["updated_at"],"expires_at":row["expires_at"],"input_name":_open_input_name(row),"input_sha256":row["input_sha256"],"research_consent":False,"retained_copy":False,"algorithm_profile":row["algorithm_profile"],"analysis_modules":row["analysis_modules"].split(",") if row["analysis_modules"] else [],"result":result,"error":row["error"],"downloads":{"zip":f"/jobs/{row['id']}/download","results":f"/jobs/{row['id']}/files/results.json"} if row["status"] == "completed" else {}}


def _terminal_job_is_expired(row: sqlite3.Row | None) -> bool:
    """Treat completed and failed jobs as expiring terminal records.

    Active jobs remain visible while their worker is running. Malformed expiry
    metadata on a terminal job fails closed.
    """
    if row is None or row["status"] not in {"completed", "failed"}:
        return False
    try:
        expiry = datetime.fromisoformat(str(row["expires_at"]))
        if expiry.tzinfo is None:
            expiry = expiry.replace(tzinfo=timezone.utc)
        return expiry <= _now()
    except (TypeError, ValueError, OverflowError):
        return True


def _remove_expired_job(job_id: str, user_id: str | None = None) -> bool:
    """Remove expired terminal artifacts before deleting their metadata.

    If physical cleanup fails, leave the row for retry but never return the
    expired job or its artifacts to a caller.
    """
    with DB_LOCK, _db() as conn:
        if user_id is None:
            row = conn.execute(
                "SELECT id, user_id, status, expires_at FROM jobs WHERE id = ?",
                (job_id,),
            ).fetchone()
        else:
            row = conn.execute(
                "SELECT id, user_id, status, expires_at FROM jobs WHERE id = ? AND user_id = ?",
                (job_id, user_id),
            ).fetchone()
    if row is None:
        return True
    if not _terminal_job_is_expired(row):
        return False

    root = _job_dir(job_id)
    archive = JOB_ROOT / f"{job_id}.zip"
    try:
        if _path_entry_exists(root):
            shutil.rmtree(root)
        archive.unlink(missing_ok=True)
        if _path_entry_exists(root) or _path_entry_exists(archive):
            raise OSError("expired job artifacts remain after cleanup")
    except OSError as exc:
        print(
            f"bionuclei: expiry cleanup deferred for job {job_id} ({type(exc).__name__})",
            flush=True,
        )
        return False

    with DB_LOCK, _db() as conn:
        if user_id is None:
            current = conn.execute(
                "SELECT id, user_id, status, expires_at FROM jobs WHERE id = ?",
                (job_id,),
            ).fetchone()
        else:
            current = conn.execute(
                "SELECT id, user_id, status, expires_at FROM jobs WHERE id = ? AND user_id = ?",
                (job_id, user_id),
            ).fetchone()
        if current is None:
            return True
        if not _terminal_job_is_expired(current):
            return False
        if user_id is None:
            deleted = conn.execute(
                "DELETE FROM jobs WHERE id = ? AND status IN ('completed', 'failed')",
                (job_id,),
            )
        else:
            deleted = conn.execute(
                "DELETE FROM jobs WHERE id = ? AND user_id = ? AND status IN ('completed', 'failed')",
                (job_id, user_id),
            )
        conn.commit()
        return deleted.rowcount == 1


def _live_owned_row(job_id: str, user_id: str) -> sqlite3.Row | None:
    row = _get_job(job_id, user_id)
    if row is None:
        return None
    if _terminal_job_is_expired(row):
        _remove_expired_job(job_id, user_id)
        return None
    return row


def get_job(job_id: str, user_id: str) -> dict[str, object] | None:
    row = _live_owned_row(job_id, user_id)
    return serialize(row) if row is not None else None


def get_jobs_for_user(user_id: str) -> list[dict[str, object]]:
    with DB_LOCK, _db() as conn:
        rows = conn.execute(
            "SELECT id FROM jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50",
            (user_id,),
        ).fetchall()
    live_rows: list[sqlite3.Row] = []
    for row in rows:
        live = _live_owned_row(row["id"], user_id)
        if live is not None:
            live_rows.append(live)
    return [serialize(row) for row in live_rows]


def _completed_key(job_id: str, user_id: str) -> bytes:
    row = _live_owned_row(job_id, user_id)
    if row is None or row["status"] != "completed":
        raise FileNotFoundError(job_id)
    try:
        return job_crypto.unwrap_job_key(job_id, row["data_key"])
    except job_crypto.SealedDataError as exc:
        raise FileNotFoundError("These results are no longer available. Run the analysis again.") from exc


def read_result(job_id: str, user_id: str, filename: str) -> bytes:
    """Decrypted bytes of one result file of a live job the user owns."""
    if filename not in _RESULT_ARTIFACTS:
        raise ValueError("File is not a downloadable BioNuclei result")
    key = _completed_key(job_id, user_id)
    path = _job_dir(job_id) / "results" / filename
    if not path.is_file() or path.is_symlink():
        raise FileNotFoundError(filename)
    try:
        return job_crypto.open_bytes(key, job_id, filename, path.read_bytes())
    except job_crypto.SealedDataError as exc:
        raise FileNotFoundError(filename) from exc


def read_archive(job_id: str, user_id: str) -> bytes:
    """The result zip, built in memory from decrypted files. No plaintext archive is written to disk."""
    import io

    key = _completed_key(job_id, user_id)
    results_root = _job_dir(job_id) / "results"
    buffer = io.BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as zf:
        if results_root.is_dir() and not results_root.is_symlink():
            for filename in sorted(_RESULT_ARTIFACTS):
                path = results_root / filename
                if path.is_file() and not path.is_symlink():
                    try:
                        zf.writestr(str(Path("results") / filename), job_crypto.open_bytes(key, job_id, filename, path.read_bytes()))
                    except job_crypto.SealedDataError as exc:
                        raise FileNotFoundError(filename) from exc
    return buffer.getvalue()


def delete_job(job_id: str, user_id: str) -> bool:
    """Delete an owner's job only after transient artifacts are physically removed."""
    row = _get_job(job_id, user_id)
    if row is None:
        raise FileNotFoundError(job_id)

    root = _job_dir(job_id)
    archive = JOB_ROOT / f"{job_id}.zip"
    try:
        if _path_entry_exists(root):
            shutil.rmtree(root)
        archive.unlink(missing_ok=True)
        if _path_entry_exists(root) or _path_entry_exists(archive):
            raise OSError("job artifacts remain after cleanup")
    except OSError as exc:
        # Keep the owner-scoped row so the owner can retry deletion. Never report
        # success or erase metadata while source/result bytes may still exist.
        raise OSError(
            "Could not remove all transient job artifacts. Job metadata was retained for retry"
        ) from exc

    with DB_LOCK, _db() as conn:
        deleted = conn.execute(
            "DELETE FROM jobs WHERE id = ? AND user_id = ?",
            (job_id, user_id),
        )
        conn.commit()
    if deleted.rowcount != 1:
        raise FileNotFoundError(job_id)
    return True


def delete_research_copy(job_id: str, user_id: str) -> bool:
    """Delete a retained research copy only for its owning user."""
    row = _get_job(job_id, user_id)
    if row is None:
        raise FileNotFoundError(job_id)
    if not bool(row["research_consent"]) or not bool(row["retained_copy"]):
        raise FileNotFoundError("No retained research copy exists for this job")

    root = _job_dir(job_id) / "research_copy"
    try:
        if _path_entry_exists(root):
            shutil.rmtree(root)
        if _path_entry_exists(root):
            raise OSError("research-copy artifacts remain after cleanup")
    except OSError as exc:
        # Preserve consent/retention metadata until deletion is confirmed.
        raise OSError(
            "Could not remove the retained research copy. Metadata was retained for retry"
        ) from exc

    with DB_LOCK, _db() as conn:
        updated = conn.execute(
            "UPDATE jobs SET retained_copy = 0, research_consent = 0, updated_at = ? "
            "WHERE id = ? AND user_id = ? AND research_consent = 1 AND retained_copy = 1",
            (_now().isoformat(), job_id, user_id),
        )
        conn.commit()
    if updated.rowcount != 1:
        raise FileNotFoundError("No retained research copy exists for this job")
    return True


def purge_expired() -> int:
    """Purge expired terminal jobs only after their artifacts are removed."""
    with DB_LOCK, _db() as conn:
        rows = conn.execute(
            "SELECT id, user_id, status, expires_at FROM jobs WHERE status IN ('completed', 'failed')"
        ).fetchall()
    removed = 0
    for row in rows:
        if _terminal_job_is_expired(row) and _remove_expired_job(row["id"], row["user_id"]):
            removed += 1
    return removed


def recover_interrupted_jobs(
    *,
    now: datetime | None = None,
    stale_after: timedelta | None = None,
) -> int:
    """Fail and clean jobs whose worker disappeared after a process restart.

    A job is considered recoverable only when its last stage update is older
    than the configured lease and no worker thread for that job is alive in
    this process. A live worker is never purged by this recovery path.
    """
    current_time = now or _now()
    lease = stale_after or timedelta(minutes=STALE_JOB_RECOVERY_MINUTES)
    cutoff = (current_time - lease).isoformat()
    message = (
        "Analysis worker stopped before completing this job. Artifact cleanup is being "
        "verified. Please retry the analysis."
    )
    interrupted: list[str] = []
    active_statuses = ("queued", "planning", "running", "measuring", "expert_review", "packaging")
    placeholders = ",".join("?" for _ in active_statuses)
    with DB_LOCK, _db() as conn:
        rows = conn.execute(
            f"SELECT id FROM jobs WHERE status IN ({placeholders}) AND updated_at < ?",
            (*active_statuses, cutoff),
        ).fetchall()
        for row in rows:
            job_id = str(row["id"])
            with ACTIVE_JOB_THREADS_LOCK:
                worker = ACTIVE_JOB_THREADS.get(job_id)
                if worker is not None and worker.is_alive():
                    continue
            expires_at = (current_time + timedelta(hours=DEFAULT_RESULT_RETENTION_HOURS)).isoformat()
            result = conn.execute(
                f"UPDATE jobs SET status = 'failed', error = ?, updated_at = ?, expires_at = ? "
                f"WHERE id = ? AND status IN ({placeholders}) AND updated_at < ?",
                (message, current_time.isoformat(), expires_at, job_id, *active_statuses, cutoff),
            )
            if result.rowcount:
                interrupted.append(job_id)
        conn.commit()

    for job_id in interrupted:
        _cleanup_failed_job(
            job_id,
            _job_dir(job_id),
            failure_message=_INTERRUPTED_JOB_ERROR,
        )
    if interrupted:
        print(
            f"bionuclei recovery marked {len(interrupted)} orphaned active job(s) as failed "
            "and verified artifact cleanup where possible",
            flush=True,
        )
    return len(interrupted)


def _cleanup_loop() -> None:
    next_expiry_sweep = 0.0
    while True:
        try:
            _retry_failed_cleanups()
            recover_interrupted_jobs()
            if time.monotonic() >= next_expiry_sweep:
                purge_expired()
                next_expiry_sweep = time.monotonic() + 300
        except Exception as exc:
            print(f"bionuclei cleanup warning: {type(exc).__name__}: {exc}", flush=True)
        time.sleep(60)


threading.Thread(target=_cleanup_loop, name="bionuclei-expiry-cleaner", daemon=True).start()
