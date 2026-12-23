from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"


def test_analysis_page_exposes_microscope_specific_download_hub():
    html = (DOCS / "bionuclei-analysis.html").read_text(encoding="utf-8")
    assert 'id="microscope-plugins"' in html
    for vendor in ("Micro-Manager", "ZEISS ZEN", "Nikon NIS-Elements", "Leica LAS X",
                   "Evident / Olympus cellSens", "Andor", "Hamamatsu", "Other microscope"):
        assert vendor in html
    assert 'id="microscope-filter"' in html
    assert 'id="microscope-grid"' in html
    assert 'href="microscope-integration-guide.md" download' in html
    assert 'href="microscope-integration.html"' in html


def test_microscope_hub_does_not_claim_unreleased_live_or_vendor_format_support():
    html = (DOCS / "bionuclei-analysis.html").read_text(encoding="utf-8").lower()
    for statement in ("not yet released", "not enabled in the public analyzer",
                      "does not take control of microscope hardware", "tiff/tif", "nikon nd2"):
        assert statement in html
    assert "direct live camera streaming, microscope control, and vendor sdk plugins are not yet released" in html


def test_microscope_integration_guide_is_published_and_downloadable():
    page = (DOCS / "microscope-integration.html").read_text(encoding="utf-8")
    guide = (DOCS / "microscope-integration-guide.md").read_text(encoding="utf-8")
    assert "What works today" in page
    assert "acquisition must never depend on analysis speed" in page.lower()
    assert "Micro-Manager" in guide and "Nikon NIS-Elements" in guide
    assert "Direct live camera streaming" in guide
    assert "raw acquisition" in guide.lower()
