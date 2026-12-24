"""BioImagingMCP: a registry, installer and launcher for bioimaging MCP servers.

BioImagingMCP was called BioMCP until December 2026. It was renamed because
GenomOncology's unrelated biomedical project already uses the name BioMCP and
the ``biomcp`` command. The old ``biomcp`` import and the old ``BIOMCP_*``
settings still work (see ``bioimagingmcp/MIGRATION.md``).

BioImagingMCP is separate from the scientific packages it launches. It only
discovers, launches and configures MCP access to them; the measurements come
from each backend.
"""

__version__ = "0.2.0"
