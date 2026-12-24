"""Old name of BioImagingMCP, kept so existing imports and ``python -m biomcp`` keep working.

BioMCP was renamed BioImagingMCP in December 2026, because GenomOncology's unrelated
biomedical project already uses the name BioMCP and the ``biomcp`` command. This
package only forwards to ``bioimagingmcp``; it does not install a ``biomcp`` command.
"""
from __future__ import annotations

import importlib
import sys
import warnings

warnings.warn("'biomcp' was renamed 'bioimagingmcp'; import bioimagingmcp instead.", DeprecationWarning, stacklevel=2)

import bioimagingmcp as _new  # noqa: E402

__version__ = _new.__version__

for _name in ("cli", "clients", "config", "mcp_client", "registry", "runner"):
    sys.modules[f"{__name__}.{_name}"] = importlib.import_module(f"bioimagingmcp.{_name}")
    globals()[_name] = sys.modules[f"{__name__}.{_name}"]
