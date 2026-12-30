"""The offline assistant runs the tools added on 29 December 2026, in a real browser, and sends nothing off the page."""
from __future__ import annotations

import pytest

pytest.importorskip("playwright.sync_api")

from test_studio_assistant import ask, page, sample  # noqa: E402, F401  (fixture and helpers)
from test_studio_e2e import browser, server  # noqa: E402, F401  (fixtures)


@pytest.mark.parametrize("mode", ["assisted", "agentic"])
def test_new_tools_through_the_assistant(page, mode):  # noqa: F811
    sample(page)
    page.check(f"input[name=asMode][value={mode}]")
    text = ask(page, "outline the nuclei and flag any that look wrong")
    assert "flagged for review" in text, text
    text = ask(page, "profile the chromatin texture at several scales")
    assert "most common dominant scale" in text and "not measurements of compaction" in text, text
    text = ask(page, "count the spots and test how sensitive the count is to the threshold")
    assert "sensitivity index" in text, text
    text = ask(page, "are the nuclei randomly placed? use ripley")
    assert "random patterns, the global test gives p =" in text, text
    text = ask(page, "is the image in focus?")
    assert "Values run from" in text, text
    assert page.sent == [], page.sent  # everything ran in the page: no request left it
