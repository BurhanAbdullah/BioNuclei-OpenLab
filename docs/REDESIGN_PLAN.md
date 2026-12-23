# Redesign plan (premium kit)

Source: the maintainer's premium kit (December 2026). Branch: `premium-redesign`, built on `current-site-studio` (PR #296). Nothing here reaches the live site until the maintainer merges it.

Where the kit and this repository's rules differ, the repository's rules win.

| Kit asks for | Decision | Why |
|---|---|---|
| Dark theme by default | Kept: follow the visitor's system setting, with a switch | `tests/browser/test_theme.py` pins it |
| Keep all features, URLs and element IDs | Done. The new shell moves nothing and renames nothing | Existing tests and links |
| Numbered toolbar, one tool per panel | Done at 1200 px and wider, with "All tools" | Smaller screens keep the long page |
| Presets | Done, labelled as starting points | No validation exists for any preset |
| No cloud model calls | Kept. The assistant is fixed rules. The trained model still uploads one plane, only after consent | Existing, documented behaviour |

## Phases

| Phase | Scope | State |
|---|---|---|
| 0 | Audit, this plan, `FEATURE_MAP.md` | Done |
| 1 | Shared colours and components | Studio uses the kit's dark colours. The public `design-system.html` page and the other pages are not done. They belong with phase 7 |
| 2 | Workstation shell | Done |
| 3 | Object inspector, correction, gating, presets | Done. Correction by painting already existed |
| 4 | Spatial, regions, quality control, statistics, batch | Done: spatial, regions, image quality, batch, comparison of two groups with files as samples |
| 5 | Private mode (ONNX), vault, encrypted export, security page | Not started. ONNX needs an accuracy comparison against the frozen model first |
| 6 | Studio 2.0 and Lab workspace | Studio 2.0 done and marked Available. Lab not started |
| 7 | Home, Lab hub, content pages | Not started. PR #295 holds an earlier proposal for these pages |
| 8 | Videos, tours, Learn | Not started for the new layout. Current videos show the old one |
| 9 | Full verification and report | After phases 4 to 8 |

## Going back

The shell is one module (`docs/assets/studio/shell.js`) and one block of CSS. Removing the `mountShell(studio)` line in `app.js` and that block returns the previous layout. Reverting the merge commit returns everything.
