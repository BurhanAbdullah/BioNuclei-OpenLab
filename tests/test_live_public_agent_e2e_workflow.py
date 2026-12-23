from pathlib import Path

import yaml


ROOT = Path(__file__).resolve().parents[1]


def test_public_upload_job_is_restricted_to_upstream_main() -> None:
    path = ROOT / ".github" / "workflows" / "live-public-agent-e2e.yml"
    workflow = yaml.load(path.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)

    assert workflow["jobs"]["public-upload-to-agent"]["if"] == (
        "${{ github.event_name != 'pull_request' "
        "&& github.repository == 'BurhanAbdullah/BioNuclei-OpenLab' "
        "&& github.ref == 'refs/heads/main' }}"
    )
    assert workflow["jobs"]["validate-pr"]["if"] == "github.event_name == 'pull_request'"
    assert workflow["on"]["push"]["branches"] == ["main"]
    assert "schedule" in workflow["on"]
    assert "workflow_dispatch" in workflow["on"]


def test_pr_validation_uses_pinned_actions_and_never_calls_public_api() -> None:
    path = ROOT / ".github" / "workflows" / "live-public-agent-e2e.yml"
    workflow = yaml.load(path.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)
    steps = workflow["jobs"]["validate-pr"]["steps"]
    uses = [step.get("uses", "") for step in steps]
    assert "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1" in uses
    assert "actions/setup-python@a26af69be951a213d495a4c3e4e4022e16d87065" in uses
    assert all("playwright install" not in step.get("run", "") for step in steps)
    assert all("BIONUCLEI_PUBLIC_API_URL" not in step.get("env", {}) for step in steps)


def test_live_check_expects_the_columns_the_server_writes() -> None:
    """The live end-to-end check must ask for columns that inference.py really writes."""
    import ast

    from bionuclei.inference import _measurement_fieldnames

    tree = ast.parse((ROOT / "scripts" / "live_public_agent_e2e.py").read_text(encoding="utf-8"))
    required = None
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", "") == "REQUIRED_MEASUREMENT_COLUMNS" for t in node.targets):
            required = {elt.value for elt in node.value.args[0].elts}
    assert required, "REQUIRED_MEASUREMENT_COLUMNS is missing from the live check"
    assert required <= set(_measurement_fieldnames(None))
    assert required == {"instance_id", "area_pixels", "centroid_row_px", "centroid_col_px"}
