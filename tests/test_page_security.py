"""Every page carries a Content-Security-Policy that forbids inline and outside scripts."""
from __future__ import annotations

import base64
import hashlib
import re
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1] / "docs"
ALLOWED_CONNECT = {"'self'", "https://bionuclei-community-analyzer.onrender.com", "https://neokbveqyydrfxgebvcf.supabase.co"}
# Studio 2.0, and only Studio 2.0, may reach the local runtime on this computer (docs/LOCAL_RUNTIME.md).
LOCAL_RUNTIME = {"http://127.0.0.1:47615", "http://localhost:47615"}
LOCAL_RUNTIME_PAGES = {"bionuclei-studio2.html"}


def pages():
    for page in sorted(DOCS.glob("*.html")):
        text = page.read_text(encoding="utf-8")
        if 'http-equiv="refresh"' in text and "<title>" not in text:
            continue  # bare redirect stub
        yield page, text


def policy(text: str) -> dict[str, list[str]]:
    m = re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)">', text, re.I)
    assert m, "no Content-Security-Policy"
    out = {}
    for part in m.group(1).split(";"):
        bits = part.split()
        if bits:
            out[bits[0]] = bits[1:]
    return out


def test_every_page_has_a_strict_script_policy():
    for page, text in pages():
        p = policy(text)
        src = p.get("script-src", [])
        assert src[:1] == ["'self'"] and all(x.startswith("'sha256-") for x in src[1:]), (page.name, src)
        assert p.get("object-src") == ["'none'"], page.name
        assert p.get("base-uri") == ["'self'"], page.name
        assert "'unsafe-eval'" not in " ".join(sum(p.values(), [])), page.name
        extra = LOCAL_RUNTIME if page.name in LOCAL_RUNTIME_PAGES else set()
        assert set(p.get("connect-src", [])) <= ALLOWED_CONNECT | extra, (page.name, p.get("connect-src"))


def test_only_studio2_may_reach_this_computer():
    for page, text in pages():
        reach = set(policy(text).get("connect-src", [])) & LOCAL_RUNTIME
        assert reach == (LOCAL_RUNTIME if page.name in LOCAL_RUNTIME_PAGES else set()), (page.name, reach)


def test_inline_scripts_only_when_pinned_by_hash_and_no_inline_handlers():
    for page, text in pages():
        allowed = set(policy(text).get("script-src", [])[1:])
        for body in re.findall(r"<script(?![^>]*\bsrc=)(?![^>]*application/ld\+json)[^>]*>(.*?)</script[^>]*>", text, re.S | re.I):
            digest = "'sha256-" + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode() + "'"
            assert digest in allowed, (page.name, "inline script not pinned in the policy")
        assert not re.search(r"\son[a-z]+\s*=\s*[\"']", text, re.I), page.name


def test_scripts_load_only_from_this_site():
    for page, text in pages():
        for src in re.findall(r'<script[^>]*\bsrc\s*=\s*["\']([^"\']+)["\']', text, re.I):
            assert not re.match(r"(https?:)?//", src), (page.name, src)
