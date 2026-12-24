#!/usr/bin/env python3
"""Run the whole Studio 2.0 workflow against the real runtime, BioImagingMCP server and trained model.

    bionuclei-runtime fetch-model
    python scripts/run_biomcp_workflow.py

It starts bionuclei-runtime on a spare port with a temporary workspace, then does what Studio 2.0 does:
pair, send an image, ask in words, refuse to run without approval, approve, segment, read the result back,
export, and delete. Each step is checked. The record goes to docs/validation/biomcp_workflow_e2e.json.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import platform
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "docs" / "assets" / "showcase" / "sample_bbbc039.tif"
OUT = ROOT / "docs" / "validation" / "biomcp_workflow_e2e.json"
SITE = "https://burhanabdullah.github.io"


class Runtime:
    def __init__(self, port: int) -> None:
        self.base, self.token = f"http://127.0.0.1:{port}", None

    def call(self, method: str, path: str, body=None, *, origin: str = SITE, raw: bool = False, name: str | None = None):
        headers = {"Origin": origin}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        if name:
            headers["X-Image-Name"] = name
        data = body if isinstance(body, bytes) else json.dumps(body).encode() if body is not None else None
        if data is not None:
            headers["Content-Type"] = "image/tiff" if isinstance(body, bytes) else "application/json"
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base + path, data, headers, method=method), timeout=60) as r:
                got = r.read()
                return r.status, got if raw else json.loads(got)
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read() or b"{}")

    def job(self, tool: str, arguments: dict, approved: bool) -> dict:
        status, job = self.call("POST", "/v1/jobs", {"tool": tool, "arguments": arguments, "approved": approved})
        assert status == 200, job
        while job["state"] in ("queued", "running"):
            time.sleep(0.3)
            _, job = self.call("GET", f"/v1/jobs/{job['job_id']}")
        return job


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--port", type=int, default=47699)
    ap.add_argument("--output", type=Path, default=OUT)
    args = ap.parse_args()
    import numpy as np
    import tifffile

    from bionuclei.runtime.cli import cached_checkpoint

    checkpoint = cached_checkpoint()
    if checkpoint is None:
        print("The trained model is not downloaded. Run: bionuclei-runtime fetch-model", file=sys.stderr)
        return 2
    steps: list[dict] = []

    def step(name: str, ok: bool, **facts) -> None:
        steps.append({"step": name, "passed": bool(ok), **facts})
        print(f"[{'ok' if ok else 'FAIL'}] {name}  {facts}", flush=True)

    with tempfile.TemporaryDirectory() as ws:
        proc = subprocess.Popen([sys.executable, "-u", "-m", "bionuclei.runtime.cli", "--port", str(args.port), "--workspace", ws], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        lines: queue.Queue[str] = queue.Queue()
        threading.Thread(target=lambda: [lines.put(x) for x in proc.stdout], daemon=True).start()
        try:
            code, end = None, time.time() + 90
            while not code and time.time() < end:
                found = re.search(r"Pairing code[^:]*:\s+(\S+)", lines.get(timeout=90))
                code = found and found[1]
            rt = Runtime(args.port)
            for _ in range(100):
                try:
                    status, state = rt.call("GET", "/v1/status")
                    if state["biomcp"]["connected"]:
                        break
                except OSError:
                    pass
                time.sleep(0.3)
            step("Runtime starts and BioImagingMCP server connects", state["biomcp"]["connected"], runtime=state["version"], server=state["biomcp"].get("name"))
            step("Tools are closed before pairing", rt.call("GET", "/v1/tools")[0] == 401)
            step("Another website is refused", rt.call("GET", "/v1/status", origin="https://example.org")[0] == 403)
            status, got = rt.call("POST", "/v1/pair", {"code": code})
            rt.token = got.get("token")
            step("Pair with the one-time code", status == 200)
            again = Runtime(args.port)
            step("The code does not work twice", again.call("POST", "/v1/pair", {"code": code})[0] == 403)

            tools = rt.call("GET", "/v1/tools")[1]["tools"]
            step("Discover tools through MCP", len(tools) == 6, tools={t["name"]: t["permission"] for t in tools})

            image = SAMPLE.read_bytes()
            step("A file that is not a TIFF is refused", rt.call("POST", "/v1/images", b"not an image")[0] == 415)
            status, sent = rt.call("POST", "/v1/images", image, name=SAMPLE.name)
            step("Send the image to this computer", sent["image_id"] == hashlib.sha256(image).hexdigest(), bytes=len(image), image_sha256=sent["image_id"])
            iid = sent["image_id"]
            seen = rt.job("inspect_image", {"image_id": iid}, False)
            step("Inspect the image", seen["state"] == "succeeded", shape=seen["result"].get("shape"), dtype=seen["result"].get("dtype"))

            status, plan = rt.call("POST", "/v1/assistant/plan", {"request": "Count the nuclei and measure them", "image_id": iid})
            chosen = [s["tool"] for s in plan.get("steps", [])]
            step("The assistant proposes a plan", "predict_image" in chosen, planner=plan.get("planner"), steps=chosen)
            status, refused = rt.call("POST", "/v1/jobs", {"tool": "predict_image", "arguments": {"image_id": iid}, "approved": False})
            step("Segmentation is refused without approval", status == 403, message=refused.get("error") or refused.get("detail"))

            t0 = time.time()
            job = rt.job("predict_image", {"image_id": iid}, True)
            step("Segmentation runs after approval", job["state"] == "succeeded", seconds=round(time.time() - t0, 1), error=job.get("error"))
            files = {n: rt.call("GET", f"/v1/jobs/{job['job_id']}/files/{n}", raw=True)[1] for n in job["outputs"]}
            mask = tifffile.imread(io.BytesIO(files["segmentation_mask.tif"]))
            rows = len(files["measurements.csv"].decode().strip().splitlines()) - 1
            nuclei = len(np.unique(mask)) - 1
            stated = json.loads(files["results.json"])["n_instances"]
            step("Mask, table and result agree", nuclei == rows == stated, nuclei_in_mask=nuclei, rows_in_table=rows, stated=stated,
                 files={n: hashlib.sha256(b).hexdigest() for n, b in sorted(files.items())})
            prov = job["provenance"]
            weights = hashlib.sha256(checkpoint.read_bytes()).hexdigest()
            step("Provenance names the model, image and approval", prov["model_sha256"] == weights and prov["approved_by_user"] is True and prov["inputs"]["image_id"] == iid,
                 model_sha256=prov["model_sha256"], device=prov["device"])
            text = json.dumps(job)
            step("No local path reaches the browser", ws not in text and str(checkpoint.parent) not in text)
            _, said = rt.call("POST", "/v1/assistant/explain", {"job_id": job["job_id"]})
            step("The summary repeats the file's number", str(stated) in json.dumps(said))
            read = rt.job("read_provenance", {"job_id": job["job_id"]}, False)
            step("An earlier run can be read back", read["state"] == "succeeded")

            rt.call("DELETE", f"/v1/jobs/{job['job_id']}")
            rt.call("DELETE", f"/v1/images/{iid}")
            gone = rt.call("GET", f"/v1/jobs/{job['job_id']}/files/results.json")[0] == 404
            step("Deleted data is gone", gone)
            rt.call("POST", "/v1/unpair")
            step("Unpairing closes the session", rt.call("GET", "/v1/tools")[0] == 401)
        finally:
            proc.terminate()
            proc.wait(20)

    ok = all(s["passed"] for s in steps)
    args.output.write_text(json.dumps({
        "what": "Studio 2.0 workflow through bionuclei-runtime and the BioImagingMCP-BioNuclei server, on one real image",
        "status": "Experimental", "limits": "One public BBBC039 image. It shows that the steps connect, not how accurate the model is.",
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "platform": f"{platform.system()} {platform.machine()}, Python {platform.python_version()}, CPU only",
        "image": str(SAMPLE.relative_to(ROOT)), "passed": ok, "steps": steps}, indent=2) + "\n", encoding="utf-8")
    print("all steps passed" if ok else "SOME STEPS FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
