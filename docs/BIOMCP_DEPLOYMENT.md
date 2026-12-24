# BioImagingMCP Deployment

Settings use the `BIOIMAGINGMCP_` prefix. The names used before December 2026 (`BIOMCP_ALLOWED_ROOTS`, `BIOMCP_MCP_HOST`, `BIOMCP_MCP_PORT`, `BIOMCP_MCP_TOKEN`) still work; when both are set, the new name wins.

BioImagingMCP has two supported execution modes.

## Local agent mode

Install the optional MCP dependency and run the server over stdio:

```bash
python -m pip install -e '.[mcp]'
bionuclei-mcp
```

The MCP SDK handles protocol framing; scientific computation remains inside the BioNuclei package.

## Hosted MCP mode

For an agent or shared client that needs a network endpoint, use Streamable HTTP. The server listens on 127.0.0.1 by default. Tools may only read and write inside the folders in `BIOIMAGINGMCP_ALLOWED_ROOTS` (separated by `:` on Linux and macOS, `;` on Windows). Without it, only the folder the server was started in is allowed.

```bash
python -m pip install -e '.[mcp]'
BIOIMAGINGMCP_ALLOWED_ROOTS=/srv/bionuclei/data:/srv/bionuclei/models \
BIOIMAGINGMCP_MCP_PORT=8001 \
bionuclei-mcp-http
```

To accept connections from other machines, set a random token of at least 32 characters. The server refuses to start on a non-loopback address without one, and every request must send `Authorization: Bearer <token>`. Put TLS in front of it (a reverse proxy), because the token must not travel in clear text.

```bash
export BIOIMAGINGMCP_MCP_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
BIOIMAGINGMCP_MCP_HOST=0.0.0.0 BIOIMAGINGMCP_ALLOWED_ROOTS=/srv/bionuclei/data bionuclei-mcp-http
```

`read_provenance` reads only files named `provenance.json`, and `load_result_summary` only files named `results.json`. `inspect_image` returns the file name, not the full server path.

The current MCP Python SDK documents Streamable HTTP as the deployment transport; SSE is retained only for legacy clients. The repository therefore does not build new deployment paths on SSE.

## Browser website

The GitHub Pages console is [`docs/use.html`](use.html). It talks to the separate web adapter in `webapp/app.py` through HTTPS. Configure the console with the deployed API base URL.

The web adapter exposes the same six implemented operations:

- inspect image;
- predict image;
- evaluate image;
- compute instance metrics;
- read provenance;
- read structured result summaries.

A server must set `BIONUCLEI_CHECKPOINT` to a validated checkpoint before prediction/evaluation endpoints are enabled. The API does not accept arbitrary checkpoint uploads or arbitrary shell commands.

## Deployment recipe

A Docker image is provided at `webapp/Dockerfile`, with a Render service template at `webapp/render.yaml`. These files are deployment recipes, not evidence that a hosted endpoint is already live.

## Research boundary

Registered E6/E7 benchmark workflows remain controlled scientific experiments. They are not exposed as unrestricted public web actions. This keeps the public interface useful while preserving the experiment and provenance boundaries of the research release.
