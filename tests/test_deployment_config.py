"""Prevent deployment manifests from silently weakening upload/retention limits."""
from __future__ import annotations

from pathlib import Path

import yaml

from webapp.community import DEFAULT_RESULT_RETENTION_HOURS, MAX_UPLOAD_BYTES


def test_render_upload_limits_match_application_safety_defaults() -> None:
    """Both deployed services must retain the documented 25 MiB upload ceiling."""
    config = yaml.safe_load(Path("render.yaml").read_text(encoding="utf-8"))
    services = {service["name"]: service for service in config["services"]}

    expected = str(25 * 1024 * 1024)
    for name in ("bionuclei-api", "bionuclei-community"):
        env = {item["key"]: item.get("value") for item in services[name].get("envVars", [])}
        assert env["BIONUCLEI_MAX_UPLOAD_BYTES"] == expected

    assert MAX_UPLOAD_BYTES == 25 * 1024 * 1024


def test_render_result_retention_matches_short_lived_job_policy() -> None:
    """Hosted results must expire after the one-hour default unless deliberately changed."""
    config = yaml.safe_load(Path("render.yaml").read_text(encoding="utf-8"))
    community = next(service for service in config["services"] if service["name"] == "bionuclei-community")
    env = {item["key"]: item.get("value") for item in community.get("envVars", [])}

    assert env["BIONUCLEI_RESULT_RETENTION_HOURS"] == "1"
    assert DEFAULT_RESULT_RETENTION_HOURS == 1
