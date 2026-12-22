# Website V2

The new site lives beside the current one. The current site does not change until the maintainer says so.

## Where things are today (audit, 16 December 2026)

| Item | Value |
|---|---|
| Live site | GitHub Pages, from `docs/` on `main`, by `.github/workflows/static.yml` |
| Production commit | `ecc779ebcac93d2581d8ca13b0d8b7b15a983346` |
| Analysis server | Render, redeploys when `main` changes |
| V2 branch | `website-v2` |
| V2 source | `site_v2/pages/*.html`, built by `scripts/build_v2.py` into `docs/v2/` |
| V2 assets | `docs/assets/v2/`, plus the shared Studio modules in `docs/assets/studio/` |

A branch cannot change the live site: the workflow runs only on pushes to `main`.

## Pages

| Page | Content |
|---|---|
| `index` | What it is, a viewer that runs the real Studio engine, the three tools, status of each capability |
| `studio`, `biomcp`, `ai` | What each does, what it does not, and how they connect |
| `temporal`, `track` | Tracking, its measured failures, and the workspace |
| `validation`, `research` | Retained results, including the poor ones |
| `demos`, `docs` | Recordings of the real software, and a quickstart |

Studio 1.x, Studio 2.0, the Lab and every old page keep their addresses.

## Rules the build enforces

- `LIVE = False` in `scripts/build_v2.py` adds `noindex` and a preview notice to every page.
- `tests/test_v2_site.py` fails if a current page links to the preview, if a link, file or anchor is missing, if a page weakens the security policy, if a planned feature is not marked Planned, or if the built pages are out of date.
- `tests/browser/test_v2_pages.py` opens each page at phone and desktop width and fails on any error or sideways scroll.
- Tracking numbers on the pages are read from the results file, so they cannot drift from it.

## Preview it

```bash
git fetch && git switch website-v2
python -m http.server 8000 --directory docs
# open http://127.0.0.1:8000/v2/
```

## Security of this change

- Every page has a strict Content-Security-Policy: scripts from this site only, no inline scripts, no plugins. V2 pages may connect only to this site.
- Only `bionuclei-studio2.html` may reach `127.0.0.1:47615`, and only after the user presses Check connection.
- The in-page assistant makes no network request. A browser test checks that. An upload happens only for the trained model, after a button that names it.
- File names, channel names and tool messages are escaped before they are shown.
- No keys or tokens are in the site.
- What this does not protect against: a compromised browser or extension, another program running under the same user account, or a compromise of GitHub or Render.

## Release gates

1. All tests pass, locally and in CI.
2. No console error, broken link or accessibility violation (axe, WCAG 2.1 A and AA) on any V2 page.
3. Each claim matches a retained file.
4. The rollback below has been rehearsed.
5. The maintainer approves in writing.

## Launch

1. Merge the approved pull request into `main`. The preview is then at `/v2/`, unlinked and not indexed. The Studio changes in the same branch go live at this step.
2. Check `/v2/` on the live site.
3. In a second, small pull request: set `LIVE = True`, run `python scripts/stamp_assets.py`, replace `docs/index.html` with a page that sends visitors to `v2/index.html`, update the sitemap, and change the test that keeps production from linking to the preview.
4. Merge, then check the live site.

## Rollback

Each step is one merge commit, so it is undone with one revert. History is never rewritten.

```bash
git switch -c rollback-v2 main
git revert -m 1 <merge commit>
git push -u origin rollback-v2      # open a pull request and merge it
```

Pages redeploys from `main` after the merge. Visitors who installed the app get the old files on their next visit, because the service worker's file list is fingerprinted.

### Rollback rehearsal

Done on 16 December 2026 in a throwaway clone. `website-v2` was merged into a copy of `main` (163 files), then reverted with the command above. The result had 0 differing files, and the same Git tree as `main` before the merge (`8523deb37efb58b16ef3cd58339f557e3497777f`). The live Pages deployment itself was not touched, so the redeploy step is documented but not rehearsed.
