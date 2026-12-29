"""Every page in docs/ loads the clickjacking guard first in its <head> (scripts/frame_guard.py)."""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_every_page_has_the_frame_guard():
    done = subprocess.run([sys.executable, str(ROOT / "scripts" / "frame_guard.py"), "--check"], capture_output=True, text=True)
    assert done.returncode == 0, done.stdout + done.stderr


def test_the_guard_comes_before_any_other_script_and_every_page_has_a_policy():
    for p in sorted((ROOT / "docs").rglob("*.html")):
        s = p.read_text(encoding="utf-8")
        assert 'http-equiv="Content-Security-Policy"' in s, p.name
        first = re.search(r"<script\b[^>]*>", s, re.IGNORECASE)  # HTML tag names are case-insensitive
        assert first and "frame-guard.js" in first.group(0), (p.name, first.group(0) if first else None)
