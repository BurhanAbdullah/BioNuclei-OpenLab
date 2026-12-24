# BioImagingMCP migration notes

## BioMCP → BioImagingMCP (December 2026)

This repository's own MCP package was renamed BioImagingMCP because GenomOncology's
unrelated biomedical project already uses the name BioMCP, the `biomcp` command and the
MCP registry name `io.github.genomoncology/biomcp`.

This is the copy that lives inside BioNuclei-OpenLab. The separate BioMCP repository
(`BurhanAbdullah/BioMCP`) is its own product, with its own `biomcp` package and command;
it is renamed in its own pull request there. This repository no longer installs a
`biomcp` package or command, so it cannot overwrite that one.

| Before | Now | Old form still works? |
|---|---|---|
| `biomcp list`, `install`, `doctor`, `run` (from this repository) | `bioimagingmcp …` | No: the `biomcp` name belongs to the BioMCP repository's package |
| `import biomcp` (this repository's copy) | `import bioimagingmcp` | No, for the same reason |
| `BIOMCP_ALLOWED_ROOTS`, `BIOMCP_MCP_HOST`, `BIOMCP_MCP_PORT`, `BIOMCP_MCP_TOKEN`, `BIOMCP_STREAMABLE_HTTP_PATH` | `BIOIMAGINGMCP_…` | Yes. If both are set, the new name wins |
| `~/.biomcp/config.json` | `~/.bioimagingmcp/config.json` | Read until something is saved under the new name; the old file is left alone |
| Client entry `biomcp_bionuclei` | `bioimagingmcp_bionuclei` | `bioimagingmcp install` replaces the old entry, so the server is not listed twice |
| Server name `BioMCP-BioNuclei` | `BioImagingMCP-BioNuclei` | Clients see the new name |
| `biomcp/` folder, `src/biomcp/` | `bioimagingmcp/`, `src/bioimagingmcp/` (the registry now ships inside the package) | `biomcp/README.md` points here |

Site pages keep their addresses (`biomcp.html`, `docs/biomcp/`), so existing links work.
Records written before the rename, such as `docs/validation/biomcp_workflow_e2e.json`
and changelog entries, keep the name they were written with.

### Fixed at the same time

- `install --clients claude` wrote `~/.config/claude/…` on every system. Claude Desktop reads
  `~/Library/Application Support/Claude/` on macOS and `%APPDATA%\Claude\` on Windows, so on those
  systems the step did nothing. It now writes the right file.
- `install --clients codex` wrote a JSON file Codex never reads (Codex uses `~/.codex/config.toml`).
  For Codex and Claude Code it now prints their own `mcp add` command instead of editing their files.
- The installer writes the full path to the server command, because desktop apps start servers
  without the user's shell PATH. `--allow FOLDER` writes the folders the server may use.
- With no allowed folders set, a server started in `/` (or a drive root) allowed the whole disk.
  It now allows nothing there and says which setting to use.
- `registry.json` was read from the repository layout, so a normal (non-editable) install could not
  find it. It now ships inside the package.
- New `bioimagingmcp.mcp_client` starts any registered server and calls its tools, for
  scripts and checks. (`scripts/biomcp_interop_smoke.py` still uses the BioMCP repository's
  own client on purpose: that check proves an independent client works with BioNuclei.)

---

# Earlier history: BioMCP consolidation

## Source repository check

The requested source repository is `BurhanAbdullah/Bio-MCP-`.

At the time of consolidation it is public but empty: GitHub reports no files, no commits and no branches. There was therefore no source implementation to copy from that repository.

## Canonical BioMCP implementation in this repository

BioMCP is maintained here as an independent interoperability product. The canonical implementation is split by responsibility:

- `src/biomcp/` — registry, installer and client-facing orchestration.
- `src/bionuclei/mcp_server.py` — first scientific MCP server exposed by BioMCP.
- `biomcp/registry.json` — machine-readable server-pack registry.
- `biomcp/config.json` — example MCP client configuration.
- `biomcp/README.md` — user/developer entry point.
- `docs/BIOMCP_MANIFESTO.md` — research scope and principles.
- `docs/ARCHITECTURE.md` — architecture and tool-contract model.
- `docs/ROADMAP.md` — staged implementation roadmap.
- `.github/workflows/biomcp-ci.yml` — automated BioMCP validation.
- `.github/workflows/biomcp_web_validation.yml` — web/registry validation.
- `tests/test_biomcp_cli.py` — CLI regression tests.
- `tests/test_biomcp_registry.py` — registry integrity tests.

## Product boundary

BioMCP is the interoperability layer. It does not replace the underlying scientific software and must not invent scientific measurements or benchmark claims.

The first installable server pack is `bionuclei`. Planned integrations such as ImageJ/Fiji and CellProfiler are represented in the registry as non-installable until concrete adapters and validation suites exist.

## Intended A-to-Z flow

```text
research question
      -> agent / LLM
      -> BioMCP registry
      -> validated server pack
      -> typed scientific tool
      -> structured artifact
      -> provenance
      -> human review
```

A server is eligible for the installable registry only when its runtime command, tool contract, scientific boundary and validation status are explicitly represented in machine-readable metadata.
