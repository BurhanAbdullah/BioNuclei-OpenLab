"""Studio 2.0 assistant: plans only from the registry, runs nothing itself, reports only real outputs."""
from __future__ import annotations

import json

import pytest

pytest.importorskip("mcp")
pytest.importorskip("cryptography")

from bionuclei.runtime.assistant import (  # noqa: E402
    LocalModel, PlanRequest, make_plan, parse_model_tools, rule_plan, summarise,
)

IMG = "a" * 64
GT = "b" * 64
JOB = "c" * 32


def tools(plan):
    return [s["tool"] for s in plan["steps"]]


def test_rules_map_requests_to_registry_tools_with_ids_only():
    plan = make_plan(PlanRequest(request="Count the nuclei and measure their size", image_id=IMG), None)
    assert plan["planner"] == "rules" and tools(plan) == ["inspect_image", "predict_image"]
    seg = plan["steps"][1]
    assert seg["needs_approval"] and seg["arguments"] == {"image_id": IMG}, "only ids the browser sent"
    assert tools(make_plan(PlanRequest(request="score it against my ground truth", image_id=IMG, ground_truth_image_id=GT), None)) == ["inspect_image", "evaluate_image"]
    assert tools(make_plan(PlanRequest(request="which model made this? provenance", job_id=JOB), None)) == ["read_provenance"]
    assert tools(make_plan(PlanRequest(request="what is the pixel size", image_id=IMG), None)) == ["inspect_image"]


def test_missing_inputs_become_notes_not_guesses():
    plan = make_plan(PlanRequest(request="segment the nuclei"), None)
    assert plan["steps"] == [] and any("Open an image" in n for n in plan["notes"])
    plan = make_plan(PlanRequest(request="evaluate against ground truth", image_id=IMG), None)
    assert tools(plan) == ["inspect_image"] and any("ground-truth" in n for n in plan["notes"])
    assert rule_plan(PlanRequest(request="hello"))["intent"] == "help"


def test_untrusted_model_text_cannot_name_other_tools_or_arguments():
    assert parse_model_tools('{"tools": ["inspect_image", "predict_image"]}') == ["inspect_image", "predict_image"]
    for bad in ('{"tools": ["run_shell"]}', '{"tools": []}', '{"tools": "predict_image"}', "rm -rf /",
                '{"tools": ["a","b","c","d"]}', '{"tools": [{"name": "predict_image", "input_path": "/etc"}]}'):
        with pytest.raises(Exception):
            parse_model_tools(bad)


def test_bad_or_absent_local_model_falls_back_to_rules():
    class Broken(LocalModel):
        def choose_tools(self, text):
            return parse_model_tools('{"tools": ["delete_everything"]}')

    plan = make_plan(PlanRequest(request="count nuclei", image_id=IMG), Broken("llama3.2"))
    assert plan["planner"] == "rules" and tools(plan) == ["inspect_image", "predict_image"]
    assert any("not used" in n for n in plan["notes"])
    unreachable = LocalModel("llama3.2", url="http://127.0.0.1:9", timeout=1)
    assert make_plan(PlanRequest(request="count nuclei", image_id=IMG), unreachable)["planner"] == "rules"
    with pytest.raises(ValueError):
        LocalModel("llama3.2", url="https://api.example.com")
    with pytest.raises(ValueError):
        LocalModel("x; rm -rf /")


def test_summary_uses_only_numbers_in_the_outputs():
    result = {"n_instances": 4, "image_shape_px": [100, 100],
              "spatial_calibration": {"available": False}}
    csv = ("instance_id,area_pixels,circularity,bbox_min_row_px,bbox_min_col_px,bbox_max_row_px,bbox_max_col_px\n"
           "1,400,0.9,10,10,30,30\n2,420,0.8,40,40,60,60\n3,410,0.85,0,50,20,70\n4,30,0.5,80,80,85,85\n")
    s = summarise("predict_image", result, {"measurements.csv": csv.encode()}, {"model_sha256": "f" * 64, "device": "cpu"})
    text = json.dumps(s, ensure_ascii=False)
    assert "4 nuclei found" in text and "Median area 405 px²" in text
    assert any("pixels only" in f["text"] for f in s["flags"])
    assert any("touch the image edge" in f["text"] and f["text"].startswith("1 ") for f in s["flags"])
    assert all(o["source"] for o in s["observations"]) and all(f["source"] and f["action"] for f in s["flags"])
    empty = summarise("predict_image", {}, {}, {})
    assert empty["observations"] == [] and empty["flags"] == [], "no outputs, no claims"


def test_assistant_routes_in_the_bridge(tmp_path):
    from fastapi.testclient import TestClient

    from bionuclei.runtime.app import RuntimeConfig, create_app
    from test_runtime_bridge import FAKE, SITE, pair, tiff_bytes, wait

    codes = []
    ckpt = tmp_path / "model" / "fake.pt"
    ckpt.parent.mkdir()
    ckpt.write_bytes(b"weights")
    cfg = RuntimeConfig(workspace=tmp_path / "ws", checkpoint=ckpt, mcp_command=FAKE, on_code=lambda c, r: codes.append(c))
    with TestClient(create_app(cfg), base_url="http://127.0.0.1:47615", headers={"Origin": SITE}) as rt:
        rt.codes = codes
        assert rt.post("/v1/assistant/plan", json={"request": "count"}).status_code == 401, "pairing first"
        pair(rt)
        assert rt.get("/v1/status").json()["assistant"]["planner"] == "rules"
        image_id = rt.post("/v1/images", content=tiff_bytes(tmp_path)).json()["image_id"]
        plan = rt.post("/v1/assistant/plan", json={"request": "segment and count the nuclei", "image_id": image_id}).json()
        assert tools(plan) == ["inspect_image", "predict_image"]
        assert rt.post("/v1/assistant/plan", json={"request": "x", "image_id": "../../etc"}).status_code == 400
        step = plan["steps"][1]
        assert rt.post("/v1/jobs", json={"tool": step["tool"], "arguments": step["arguments"]}).status_code == 403, \
            "a plan is not an approval"
        job = rt.post("/v1/jobs", json={"tool": step["tool"], "arguments": step["arguments"], "approved": True}).json()
        done = wait(rt, job["job_id"])
        assert done["state"] == "succeeded"
        summary = rt.post("/v1/assistant/explain", json={"job_id": job["job_id"]}).json()
        assert f"{done['result']['n_instances']} nuclei found" in json.dumps(summary)
        assert rt.post("/v1/assistant/explain", json={"job_id": "0" * 32}).status_code == 404
        audit = (tmp_path / "ws" / "audit.jsonl").read_text()
        assert "assistant_plan" in audit and "segment and count" not in audit, "the request text is not logged"


@pytest.mark.parametrize("text", [
    "How many nuclei are in this image?", "find all nuclei", "Segmentation please", "Give me the measurements of every nucleus",
    "Summarise the size of the nuclei", "count cells and explain the results", "outline each nucleus",
])
def test_everyday_wording_asks_for_a_segmentation(text):
    assert tools(make_plan(PlanRequest(request=text, image_id=IMG), None)) == ["inspect_image", "predict_image"]


def test_results_are_read_when_a_run_exists_and_new_work_still_runs():
    assert tools(rule_plan_public("summarise the results", JOB)) == ["load_result_summary"]
    assert tools(rule_plan_public("count the cells and explain the results", JOB)) == ["inspect_image", "predict_image"]
    assert tools(rule_plan_public("is the image saturated?")) == ["inspect_image"]


def rule_plan_public(text, job=None):
    return make_plan(PlanRequest(request=text, image_id=IMG, job_id=job), None)


def test_work_the_assistant_cannot_do_is_pointed_to_not_pretended():
    for text, word in (("measure mitochondria", "Organelles"), ("track objects", "not available"), ("segment in 3D", "2-D plane")):
        plan = rule_plan_public(text)
        assert plan["steps"] == [] and any(word in n for n in plan["notes"]), (text, plan)
    plan = rule_plan_public("detect foci in each nucleus")
    assert tools(plan) == ["inspect_image", "predict_image"] and any("Foci tool" in n for n in plan["notes"])


def test_provenance_and_inspection_summaries_say_something():
    s = summarise("read_provenance", {"decoder": "seeded", "timestamp_utc": "2026-12-16T00:00:00+00:00",
                                      "spatial_calibration": {"available": False}}, {}, {"model_sha256": "f" * 64, "device": "cpu"})
    text = json.dumps(s, ensure_ascii=False)
    assert "seeded" in text and "ffffffffffff" in text and "in pixels" in text
    full = summarise("inspect_image", {"shape": [4, 4], "dtype": "uint16", "min": 0, "max": 4095, "mean": 9.0}, {}, {})
    assert any("12-bit" in f["text"] for f in full["flags"])
    fine = summarise("inspect_image", {"shape": [4, 4], "dtype": "uint16", "min": 0, "max": 3000, "mean": 9.0}, {}, {})
    assert not fine["flags"]


def test_a_missing_image_is_mentioned_once():
    """Inspect and predict both need the image; the reply says so once, not twice."""
    from bionuclei.runtime.assistant import PlanRequest, rule_plan

    plan = rule_plan(PlanRequest(request="count the nuclei"))
    assert plan["steps"] == []
    assert len(plan["notes"]) == len(set(plan["notes"])) >= 1
