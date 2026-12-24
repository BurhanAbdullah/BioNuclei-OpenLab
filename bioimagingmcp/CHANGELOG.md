# BioImagingMCP changelog (BioMCP before December 2026)

## 0.2.0 (24 December 2026)

- Renamed this repository's BioMCP copy to BioImagingMCP; command `bioimagingmcp`. Old `BIOMCP_*` settings still work. No `biomcp` package or command is installed from here any more, so it cannot clash with the BioMCP repository's package. See MIGRATION.md.
- `install` writes the right Claude Desktop file on macOS, Windows and Linux; prints `mcp add` commands for Claude Code and Codex; writes full command paths; `--allow FOLDER`.
- A server started at the disk root allows no folders instead of the whole disk.
- The registry ships inside the package.
- New `bioimagingmcp.mcp_client`: discover and call any registered server's tools.

## 0.1.0

Initial standalone interoperability surface.

- Added `biomcp install` for MCP client configuration.
- Added `biomcp list` for server-pack discovery.
- Added `biomcp doctor` for local readiness checks.
- Added `biomcp run bionuclei` for stdio server launch.
- Added committed example client configuration and registry metadata.
- Exposes the six canonical BioNuclei-backed MCP tools without duplicating scientific measurement logic.
- Supports the same server over stdio and Streamable HTTP.
