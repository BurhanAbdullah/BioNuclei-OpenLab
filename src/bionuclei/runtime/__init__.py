"""BioNuclei local runtime: the installed service that Studio 2.0 connects to.

The website is static and cannot run Python, MCP servers or local language models.
The runtime runs on the researcher's own computer, starts the BioImagingMCP server as a
separate process, talks to it as an MCP client, and offers a narrow, paired and
origin-checked HTTP bridge on 127.0.0.1 for the browser.

Status: Experimental.
"""

RUNTIME_VERSION = "0.2.0"
DEFAULT_PORT = 47615
