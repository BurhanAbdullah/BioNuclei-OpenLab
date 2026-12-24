"""Persistent BioImagingMCP user configuration."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

CONFIG_PATH = Path.home() / ".bioimagingmcp" / "config.json"
LEGACY_CONFIG_PATH = Path.home() / ".biomcp" / "config.json"  # used before the rename


def _source() -> Path:
    # Until something is saved under the new name, keep reading the old file.
    if not CONFIG_PATH.exists() and LEGACY_CONFIG_PATH.exists():
        return LEGACY_CONFIG_PATH
    return CONFIG_PATH


def load() -> dict[str, Any]:
    source = _source()
    if not source.exists():
        return {"servers": {}, "clients": {}}
    try:
        data = json.loads(source.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"Invalid BioImagingMCP config: {source}: {exc}") from exc
    if not isinstance(data, dict):
        raise RuntimeError(f"Invalid BioImagingMCP config root: {source}")
    data.setdefault("servers", {})
    data.setdefault("clients", {})
    return data


def save(data: dict[str, Any]) -> None:
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_PATH.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def set_value(dotted: str, value: str) -> None:
    if "." not in dotted:
        raise ValueError("expected server.key or client.key")
    section, key = dotted.split(".", 1)
    data = load()
    if section not in {"servers", "clients"}:
        raise ValueError("section must be 'servers' or 'clients'")
    data[section][key] = value
    save(data)


def show() -> str:
    return json.dumps(load(), indent=2)
