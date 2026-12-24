"""Which BioImagingMCP tools the browser may call, with typed arguments and permissions.

The browser never sends a file path. It names images by id and earlier results by
job id. The bridge decrypts what a call needs into a fresh scratch folder, gives
the BioImagingMCP tool those paths, and encrypts what the tool writes. A tool that is not
listed here cannot be called from the browser, even if the BioImagingMCP server has it.

Permission classes:
- read: inspects or compares data, writes nothing new. Runs when asked.
- compute: runs a model or a long analysis. Needs "approved": true, which Studio
  sends only after the researcher confirms the step.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from pydantic import BaseModel, ConfigDict, Field

HEX64 = r"^[0-9a-f]{64}$"
JOB = r"^[0-9a-f]{32}$"


class _Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ImageArgs(_Args):
    image_id: str = Field(pattern=HEX64, description="Id returned when the image was added")


class EvaluateArgs(_Args):
    image_id: str = Field(pattern=HEX64)
    ground_truth_image_id: str = Field(pattern=HEX64, description="Instance label image of the same size")


class MetricsArgs(_Args):
    prediction_image_id: str = Field(pattern=HEX64)
    ground_truth_image_id: str = Field(pattern=HEX64)


class JobArgs(_Args):
    job_id: str = Field(pattern=JOB, description="A finished segmentation job")


@dataclass(frozen=True)
class BridgeTool:
    name: str            # the BioImagingMCP tool it calls
    title: str
    permission: str      # read | compute
    timeout_s: float
    args: type[_Args]
    # Builds the BioImagingMCP arguments: (validated args, context) -> dict
    build: Callable[[Any, CallContext], dict]


@dataclass
class CallContext:
    call_dir: Path
    output_dir: Path
    image_path: Callable[[str], Path]
    job_output: Callable[[str, str], Path]
    checkpoint: Callable[[], Path]
    device: str = "cpu"


TOOLS: dict[str, BridgeTool] = {t.name: t for t in [
    BridgeTool("inspect_image", "Inspect image", "read", 60, ImageArgs,
               lambda a, c: {"input_path": str(c.image_path(a.image_id))}),
    BridgeTool("predict_image", "Segment nuclei with the trained BioNuclei model", "compute", 900, ImageArgs,
               lambda a, c: {"input_path": str(c.image_path(a.image_id)), "checkpoint": str(c.checkpoint()),
                             "output_dir": str(c.output_dir), "device": c.device}),
    BridgeTool("evaluate_image", "Segment and score against ground truth", "compute", 900, EvaluateArgs,
               lambda a, c: {"input_path": str(c.image_path(a.image_id)),
                             "ground_truth": str(c.image_path(a.ground_truth_image_id)),
                             "checkpoint": str(c.checkpoint()), "output_dir": str(c.output_dir), "device": c.device}),
    BridgeTool("compute_instance_metrics", "Dice, IoU, AJI and Boundary F1 of two label images", "read", 120, MetricsArgs,
               lambda a, c: {"prediction_mask": str(c.image_path(a.prediction_image_id)),
                             "ground_truth_mask": str(c.image_path(a.ground_truth_image_id))}),
    BridgeTool("load_result_summary", "Read the results of a segmentation job", "read", 30, JobArgs,
               lambda a, c: {"results_path": str(c.job_output(a.job_id, "results.json"))}),
    BridgeTool("read_provenance", "Read the provenance of a segmentation job", "read", 30, JobArgs,
               lambda a, c: {"provenance_path": str(c.job_output(a.job_id, "provenance.json"))}),
]}


def describe(server_tools: list[dict]) -> list[dict]:
    """The bridge's tool list: what the browser may call, joined with what the server reports."""
    by_name = {t["name"]: t for t in server_tools}
    out = []
    for t in TOOLS.values():
        server = by_name.get(t.name)
        out.append({
            "name": t.name, "title": t.title, "permission": t.permission, "timeout_s": t.timeout_s,
            "available": server is not None,
            "description": (server or {}).get("description", ""),
            "arguments": t.args.model_json_schema(),
        })
    for name in sorted(set(by_name) - set(TOOLS)):
        out.append({"name": name, "available": False, "permission": "not exposed",
                    "description": "The BioImagingMCP server has this tool, but the browser bridge does not expose it."})
    return out
