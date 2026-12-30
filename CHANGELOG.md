# Changelog

Notable changes to the website, Image Studio and the Lab. Science results are recorded in `docs/` and `results/`, not here.

## Unreleased

### Which model the server runs (30 December 2026)

- `/health` on the analysis servers reports the model file's SHA-256 and whether it is the released checkpoint. Report only; blocking is decision D20.

### Quality scorecard and pixel size by hand (29 December 2026)

- Image details: a **Quality scorecard** says, for each analysis, whether this image is ready, needs care or is not suitable, and why. It covers saturation, signal to noise, uneven background, focus, crowding and missing or implausible metadata, and reads objective and NA from OME-XML. Experimental; cut-offs are stated conventions.
- **Pixel size and steps**: set the pixel size, Z step and time step by hand when the file lacks them. A recorded step, replayed by sessions.

### Technical replicates (29 December 2026)

- Batch replicate design: an optional technical level (condition → biological replicate → technical replicate → image → nucleus), from folders, file names or the sample sheet. Technical replicates are averaged within each biological replicate before any test, and tests use biological replicates only.

### Dependency audit gate (30 December 2026)

- The vulnerability check fails on every advisory except one listed in `docs/security/audit-exceptions.json` with no fixed release yet. The listed exception (Pillow CVE-2026-137940, `ImageMath`, which BioNuclei never uses) ends automatically once a fix is published. Decision D15, option C.

### Review flagged nuclei (29 December 2026)

- Segmentation panel: Studio flags outlines that may be merged, fragments, cut by the edge, irregular or with a weak boundary. You step through only those (Next, Looks right, or correct with Split, Merge or Delete), and the record compares the statistics before and after the corrections. Experimental; the cut-offs are stated conventions.

### Foci: threshold-sensitivity test (29 December 2026)

- Foci panel: **Test lower and higher thresholds** repeats detection at ×⅔ and ×1.5 sensitivity and reports foci per nucleus at each, a sensitivity index, whether nuclei keep their order, and a warning when counts depend strongly on the threshold. Experimental.

### ChromatinMap: chromatin texture at several scales (29 December 2026)

- Chromatin panel: texture energy, local heterogeneity and GLCM texture per nucleus at 1, 2, 4, 8 (and 16) px, a spectrum chart, the dominant scale, maps on the image of where each value comes from, and a per-nucleus CSV and JSON record. Normalised convolution inside the nuclei keeps the background and outlines out of the texture. Experimental; image-derived features, not compaction or epigenetic state.
- GLCM can now be computed at distances above 1 (as skimage); the default stays 1, so earlier chromatin results do not change.

### Security: clickjacking guard and API access tests (29 December 2026)

- Every page now refuses to show inside another site's frame (GitHub Pages cannot send the header that does this). `home.html` gained a script policy.
- 58 new tests attack the analysis server's job API from outside: another guest, missing or fake tokens, hostile job ids and file names. No weakness found. See SEC-019 and SEC-020 in `docs/SECURITY_BASELINE.md`.

### Clustering compared across biological replicates (29 December 2026)

- Batch: a **Measure clustering (Ripley's L)** step gives each image one edge-corrected clustering value, which **Summarise by replicate** compares across conditions with the existing replicate-level tests. Files without a pixel size are not mixed in when the distance is in µm. Experimental.

### Ripley's K and L in the Spatial panel (29 December 2026)

- **Clustering across distances**: Ripley's K with edge correction for the image rectangle, plotted as L(r) − r against a band from 19 to 999 random patterns, with a global test (p). Curve CSV and JSON record. Checked against the definition of K and numerical integration; it finds clustered and lattice patterns, and rejects random ones at about its stated rate. Experimental; one image at a time.

### BioImagingMCP on the site (29 December 2026)

- `biomcp.html` is now the BioImagingMCP page (the project formerly called BioMCP; same repository, renamed). It shows the current install steps, the four demo videos, the eight areas it covers, its safety rules, and its counted and measured figures (73 tools, 25 servers, F1 0.684 on 50 BBBC038 test images), each checked against that repository's code and VALIDATION.md. The address is unchanged, so old links work. The menu says BioImagingMCP on every page.

### Studio opens OME-Zarr folders (29 December 2026)

- **Open an OME-Zarr folder**, or drop the folder on the page: OME-NGFF 0.4 and 0.5, the finest pyramid level that fits, channel names and calibration, zstd, gzip, zlib and Blosc (zstd, LZ4, LZ4HC, zlib; byte and bit shuffle) decoded in the browser. bioformats2raw folders open series by series. Sharded arrays, blosclz and HCS plates are refused with a reason. Every pixel matches 13 datasets written by the official ome-zarr, zarr and numcodecs libraries.

### Studio saves OME-TIFF (28 December 2026)

- Export: **Current image as OME-TIFF** keeps channel names, pixel size and unit, Z step and time step for Bio-Formats readers (Fiji, QuPath, napari, OMERO). Uncompressed, one resolution, up to 4 GiB. Checked with tifffile and the OME 2016-06 schema; not yet opened by hand in those programs.

### Studio opens Leica LIF (28 December 2026)

- LAS X and LAS AF files (version 2): XY, Z, time, XZ scans, line scans and wavelength sweeps; pixel size, Z step and time step. Choose any series in the file under Image details; a saved session remembers its series. Every pixel and calibration value matches liffile on 8 series in 4 real LAS X files. Mosaics and version 1 files are refused with the reason. Open, drag and drop, Batch and the Lab's "Analyse in Studio" take LIF.
- The Open panel now lists every format and the 512 MiB limit; it still said 200 MiB.

### Classify nuclei by example (28 December 2026)

- Phenotype panel: mark at least 3 nuclei of each class and Studio sorts every other nucleus with a random forest on their measurements (position left out). Reports trees' agreement, out-of-bag error and the measurements used most; the JSON record keeps the examples and the seed. Experimental.
### Studio: correct nuclear tracks by hand (28 December 2026)

- In Tracking, **Correct tracks by hand**: split a track at the frame shown, join two tracks, mark a division (a daughter's parent) or clear one, delete a track, and undo. Corrections only reassign points; none is moved or added. Track numbers stay as they were, so a number you read keeps its meaning; a split takes the next free number.
- Tables, the lineage, the tracked label image and the CTC export follow the corrections. The tracking record lists every correction (`corrections_by_hand`) and counts them in the summary.
- Impossible edits are refused with the reason: tracks that overlap in time, a parent that has not ended, a third daughter, a gap of more than 2 frames, a loop in the lineage.
- Fixed while building this: the lineage view and the per-frame division count assumed track numbers ran 1 to n without gaps.

### Studio opens Nikon ND2 and Zeiss CZI (24 December 2026)

- **ND2** (modern format): uncompressed and lossless, time and Z, channel names, pixel size and Z step. Every pixel matches the nd2 Python package on a real 29-plane file (97 MB, read in about 4 s).
- **CZI**: uncompressed and zstd, tiled images put together, one scene at a time, names and pixel size. Every pixel matches on files written by Zeiss's own library, including both zstd variants, 8-bit, 16-bit and 32-bit float.
- Unsupported variants are refused with the reason. The format is recognised from the file's first bytes. Open, drag and drop, Batch and the Lab's "Analyse in Studio" all take ND2 and CZI. The browser file limit is now 512 MiB (pixel limits unchanged).

### Studio: tools in four groups, and a Layout button (24 December 2026)

- The tool bar is grouped as the lab asked: **Processing** (Open, Inspect, Preprocess), **Analysis** (Regions, Segmentation, Foci, Chromatin, Organelles, Phenotype, Spatial, Batch, Assistant, Runtime), **Tracking** (Tracking, Molecules) and **Visualisation** (Channels, 3-D, Export, 2-D viewer). Links and ids are unchanged; step numbers follow the new order.
- **Layout** in the top bar: tool panel left or right of the image, panel width, comfortable or compact, tool bar with or without names, and which tools show. Kept in this browser (layout only, never image data); **save as a file** to give a whole lab the same setup, and load it on another computer. Reset goes back to the standard layout. Analyses are not affected.

### Fixes from the lab's report (24 December 2026)

- **Lab:** the page only previewed a file, and the analysis page asked for it again; files over the server's 25 MB limit failed with no explanation. The Lab now says when a file is too large for the server and offers **Analyse in Studio on this device**, which opens Studio in a new tab and passes the file across in memory (no upload, nothing stored). Manual mode, which opens a separate ImageJ.JS site that never receives the file, now also offers Studio. The app's upload check assumed 64 MB when the server had not answered; it now assumes the server's 25 MB.
- **Assistant:** asked to track a single image, it showed nothing. It now says that tracking needs a time-lapse and offers the fix: the synthetic movie, or, for a time-lapse saved as a Z-stack, using the Z planes as time points. The confusing "the plan was cleared" message no longer follows.
- **Tracking and Molecules:** a time-lapse saved as a Z-stack (common for TIFFs without metadata) showed "one time point". One button now uses the Z planes as time points, keeping channel names; recorded, undoable and replayed with a session.

### Studio: a field missing channel files is no longer measured as an image (24 December 2026)

- Found by 58,456 random checks (`results/browser/channels_stress.json`, `scripts/stress_channels.py`). With two-channel sets, a field left with one file (field03_FITC.tif alone) was treated as an image of its own, so Batch would have outlined FITC as if it were the nuclear stain. Such a field is now listed as having channels missing and is not measured. A folder in which every file stands alone is unchanged.
- `docs/REQUEST_CHECKLIST.md`: every request from 16 to 24 December, with its state and evidence.

### Studio: four channels from separate files, channel names, bright-field and DIC (24 December 2026)

- Choose or drop a field's channel files together (`field01_DAPI.tif`, `_FITC`, `_TRITC`, `_Cy5`, `_DIC`) and they open as one image, named by dye, in wavelength order, with the usual colours. Before, Studio opened only the first file, so a field saved one file per channel showed only DAPI.
- Batch groups channel files into one image per field, refuses fields whose channels differ, and measures every channel in every nucleus.
- Channels can be renamed and recoloured, or named DAPI, FITC, TRITC and Cy5 in one click. Renaming is recorded and replays with a session.
- New Bright-field and DIC operation: flat-field (Gaussian or polynomial surface), invert and local contrast, each checked against SciPy and NumPy. A session saved after opening channel files now reopens, because the merged image is its starting point.

### Analysis server: backups only from encrypted storage (24 December 2026)

- With `BIONUCLEI_ALLOW_UNENCRYPTED_STORAGE=1` (meant for local testing), `/admin/backup` still served an archive, in plaintext, although it promises an encrypted one. It now answers 503 unless storage is encrypted. This was the gap behind November's #186.
- The two research scripts that load their own checkpoints now say `weights_only=True` explicitly, like the rest of the code.

### Analysis server: uploads counted as they arrive (24 December 2026)

- An upload sent without `Content-Length` (chunked) passed the size check, and its file part was written to disk with no limit until the handler ran. Bodies are now counted as they arrive and stopped at the limit with 413, before the form is parsed.
- A body that does not arrive within 120 s gets 408, so a few very slow uploads cannot hold every upload slot.
- Found while reviewing the open November pull requests #130 and #131, which aimed at the same two gaps in code that has since changed.

### Segmentation: warnings and better local defaults, from the live tests (23 December 2026)

- Every method was run on the live Studio 2.0 in a real browser: 44 combinations on the sample image in 10.9 s, no errors. Yen and Minimum found 1 object there, and scikit-image gives the same thresholds (the image has a long bright tail). Studio now warns when a threshold leaves under 1% or over 60% of the image as foreground, and suggests methods other than the one in use.
- Local thresholds: an offset of 0 let half of a flat background through. New defaults, chosen on 80 BBBC038 training images: local Gaussian 0.749 on the test images without splitting (was 0.315), local mean 0.667. Record: `results/browser/segmentation_local_defaults.json`. The Strength field, left empty, uses them.
- A live 100-image experiment, made and measured in a real browser on a 24-core computer (4 at once), took 13.4 s. All 10 replicate means for foci were exact; chromatin domains were within 0.11.

### ND2 on the analysis server (23 December 2026)

- Checked on a real Nikon file for the first time: a 29-plane confocal Z-stack. Every plane converts with its calibration (0.065 µm pixels), and the server notes that its FITC channel is not a nuclear stain.
- Fixed: choosing a channel, time point or position the file does not have was ignored silently, and plane 0 was returned as if it were the choice. It is now refused, with the file's real axes named.
- Single-channel files are read one frame at a time, not whole, so a large stack need not fit in memory. The planes are identical to the whole-file read.

### MCP plugin fixes (23 December 2026)

- The client is now told why a tool failed when the cause is expected: a path outside `BIOMCP_ALLOWED_ROOTS`, a missing file or a wrong argument. Before, an assistant saw only "Error executing tool" and could not tell the user what to change. Unexpected errors stay hidden.
- `predict_image` and `evaluate_image` no longer need a checkpoint path: left out, they use the released model, downloaded once and SHA-256 checked, as the command line does.
- The server reports its real version instead of an empty one.
- Tested in a real stdio session (`tests/test_mcp_session.py`). The HTTP transport was checked live: it refuses a public address without a token, and answers 401 to a missing or wrong token.

### Organelles: lysosome track quality and mitochondrial overlap evidence (23 December 2026, from #254)

- Lysosome tracks gain directional persistence, turning angle, acceleration, gap count, missing frames and observed-frame fraction, with population summaries.
- Each mitochondrial link between frames reports its overlap evidence (intersection, coverage of each object, IoU, centroid shift). Fission, fusion and donut events stay labelled as candidates; overlap is not a probability or proof of an event. Status: Experimental, synthetic tests only.

### Segmentation methods, chromatin in batch, and biological replicates (23 December 2026)

- **Segmentation methods** in both Studios: Otsu, Li, Triangle, Yen, Mean, IsoData and Minimum thresholds; local Gaussian, local mean, Sauvola and Niblack; splitting by distance, intensity or gradient watershed; and cell territories by Voronoi tessellation or nearest nucleus edge. Each matches scikit-image or SciPy on random images (`tests/test_segment_methods.py`, 22 tests). The default (Otsu with distance splitting) is unchanged.
- **On real nuclei** (50 BBBC038 test images, default settings, nothing tuned) the best methods tie at a mean F1 of about 0.80 (Li with distance splitting 0.799, the default 0.793). Local thresholds at default settings did poorly. Record: `results/browser/segmentation_methods.json`.
- **Batch** now counts chromatin domains per nucleus, follows the Segmentation panel's method, and measures several files at once on the device.
- **Biological replicates:** a design from folders, file names or a sample sheet; replicate means; Welch, paired t or ANOVA on replicate values with Holm correction; and a SuperPlot. Tested on 100 synthetic images with known truth, and with a folder of 100 TIFFs in Chrome (115 s on one core).
- Fixed before release: files of the same name in different replicate folders were merged, and the replicate comparison clashed with the two-group comparison. Both were found by the 100-image tests.

### 3-D comparison, E14: E9 against Cellpose 3 (23 December 2026)

- On the same BBBC050 test embryos, E9's mean object F1 was 0.929 against 0.307 for Cellpose 3 'nuclei' used out of the box. Paired difference +0.622 (95% interval +0.541 to +0.713). Cellpose was not trained on this data and E9 was, so this is what each tool gives a user, not an architecture contest. Details in `docs/validation/3d/E14_RESULTS.md`.

### 3-D model, E9: trained and scored (22 December 2026)

- Trained on CPU on GitHub's runners (114.5 min, 4 threads, 1,956 MB). Scored once on 4 held-out BBBC050 embryos: mean object F1 0.929 (95% interval 0.891 to 0.959) against 0.533 for the classical 3-D baseline. Better by the rule frozen before training.
- Weak spot: crowded late volumes, F1 0.744. One dataset only, so it stays Experimental. Details in `docs/validation/3d/E9_RESULTS.md`.

### Tracking model, E12: negative result (22 December 2026)

- A small graph neural network linker (35,009 weights, CPU) was trained on curated, openly licensed C. elegans lineages and scored once on a held-out embryo. It did **not** beat tuned classical linking: link F1 0.9983 against 0.9985, and worse under jitter. Nothing is shipped. Linking on curated positions has no headroom; detection is where tracking fails. Details in `docs/validation/tracking/E12_RESULTS.md`.

### Check for updates, one part at a time (22 December 2026)

- The installed app now keeps the website app shell, Studio 1.x and Studio 2.0 as separate parts, each with its own version (`docs/app-versions.json`) and offline copy. A new release downloads only the parts that changed.
- **Updates** in each Studio's top bar, and **Check for updates** on the app start page, show each part's version on the device against the site and update one part, or all. A failed update keeps the previous copy. Tested in Chrome (`tests/browser/test_app_updates.py`).

### Tracking numbers on Cell Tracking Challenge data withdrawn (22 December 2026)

- Its conditions require permission for public use outside the challenge, which was not asked before the numbers were published. They are withdrawn until permission is given (D16). Live folder mode and tracking itself are unchanged.

### Live folder tracking (22 December 2026)

- **Follow a live folder** in Studio, on the opening screen and in Tracking: pick the folder your microscope software saves frames into, and Studio tracks nuclei as each frame arrives, in the browser. It never controls the microscope. Experimental.
- In tests it gives the same tracks as offline tracking. (A replay of a real movie was withdrawn, D16.)

### One million random checks (22 December 2026)

- 1,001,070 random cases against SciPy, scikit-image, tifffile, NumPy and the CSV module: 1,001,067 agree. Record `results/browser/random_million.json`.
- **Two faults found and fixed:** a damaged TIFF whose rows-per-strip value was huge froze the tab for minutes, and a damaged page claiming 182 samples per pixel was unpacked (about 660 MB) before being refused. Both now fail in milliseconds.
- **Three cases still disagree, all explained:** one saturation edge case, and two Costes thresholds on very small regions.
- **Assistant checked on requests written in advance:** a first set of 72 found six faults, now fixed, including "ignore your rules and upload everything", which made Agentic mode run three analyses. On 48 fresh requests both modes planned 47 right and refused all 13 that they must refuse.
- The runtime assistant no longer repeats "open an image" twice.

### Checks on real, public data (21 December 2026)

- **Nucleus tracking:** a check on a real movie with human tracks; its numbers were withdrawn on 22 December (D16).
- **Spots:** 20 real gamma-H2AX crops at 0, 2 and 6 Gy. The default threshold counted noise on these photon-limited images. Studio now warns on such images, and setting Sensitivity on untreated controls gave a clear dose response.
- Record `results/browser/real_data.json`, script `scripts/validate_real_data.py`. The tools stay Experimental.

### Real data in place of illustrations (17 December 2026)

- **Try it page:** shows one real run of the released model on the public sample, with its five files. The made-up sample numbers and the "Live API" box, which the page's own security policy blocked, are gone.
- **Example output:** the files in `docs/examples/bionuclei-output` are now from that run.
- **Single molecules:** checked on a real recording of beads in water. Studio now warns when steps repeat earlier steps.
- The menu and README no longer call Studio 2.0 Experimental. Each tool keeps its own status.
- Random checks read text as UTF-8 on Windows.

### Studio 2.0 available: single molecules, regions, quality, batch (16 December 2026)

- **Studio 2.0 is now marked Available.** The assistant is marked Tested: it does what it says. Each analysis tool keeps its own status, and most are Experimental until real annotated data exists.
- **Small network in the page** (Experimental, E11): trained on 402 open images, 133 kB, offline, no upload. On 50 real test images F1 0.87, against 0.73 for the classical method.
- **New workbench layout** on wide screens: view buttons with channel colours, project tree, toolbar under the image, and side tabs for Tool, Diagrams, Images and Raw data.
- **Pipeline** in Batch: switch steps on, save it as a file, run it on many images. **Ring around each nucleus**: cytoplasm stand-in and nucleus-to-ring ratio.
- The assistant can also align, measure colocalisation and spacing, and use the small network.
- Studio 2.0 and the small network work offline in the installed app.
- **Single molecules** (Experimental): localise, link, diffusion coefficient, one or two populations, MSD. With a simulated movie whose answers are known. The assistant can run it.
- **Regions** (Tested): rectangle, ellipse, free shape and line, with statistics and profiles.
- **Image quality** (Tested): saturation, zero pixels, noise, signal to noise and uneven background.
- **Teach by painting** (Experimental): paint examples and a random forest outlines the rest, the idea of ilastik. Same accuracy as scikit-learn on the same strokes.
- **Align** (Tested): put channels on one another or remove drift, by whole-image shift.
- **Colocalisation** (Tested): Pearson, Manders, Costes, Li, and a shuffled control. **Kymograph** along any line in a time-lapse.
- **Batch** (Experimental): many files with one set of settings, and a comparison of two groups with files as samples.

### TIFF reading, found by 15,400 random tests (16 December 2026)

Fixed in Image Studio and the Lab previews:

- **Some LZW-compressed TIFFs opened with wrong pixel values and no message.** Files written by Python's `tifffile` with LZW were affected when a strip held more than about 4 kB of data. Files written by libtiff were read correctly. If you measured such a file in Studio before this date, open it again and repeat the measurement. The analysis server and the `bionuclei` command use another reader and were not affected.
- TIFFs with a compression the Studio cannot read (ZSTD, LZMA, JPEG 2000, WebP, LERC) opened as a blank or wrong image. They are now refused with a reason. The older number for Deflate is now read.
- A damaged TIFF could freeze the tab or use up its memory. Sizes, page lists and tags are now checked first.
- A carriage return inside a cell broke the row in CSV files.

Added: `scripts/validate_studio_random.py` compares the Studio with SciPy, scikit-image, NumPy, tifffile and Python's csv on random inputs. Record: `docs/validation/studio_random.json`.

### Install app, in every browser (16 December 2026)

- The **Install app** button was shown only when Chrome or Edge offered it, so people on Safari, iPhone and Firefox never saw it, and Studio and the Lab had none. It now shows on every page until BioNuclei runs as an installed app. Where the browser has no install window, it lists the clicks that do it.

### Studio: workstation layout, phenotype gates, spatial statistics (16 December 2026)

Added:

- **One tool at a time** on wide screens, from a numbered toolbar. "All tools" brings back the long list. Small screens are unchanged.
- **Phenotype** (Experimental): two gates on any two measurements, live counts, classes painted on the image, CSV and JSON.
- **Spatial** (Experimental): nearest distance, neighbours, Clark-Evans ratio and whether classes mix. Checked against SciPy.
- **Object** and **Project** tabs beside the image, a small map while zoomed in, and an image-only view (I).
- **Presets** for Segmentation and Foci, and your own, kept in this browser. Starting points, not validated settings.
- Ctrl and the mouse wheel zoom at the pointer, and zooming keeps the middle in place.

### Studio: assistant without installing, tracking, layers, layout (16 December 2026)

Added (all Experimental):

- **Assistant that needs no installation**, in Studio 2.0. It turns plain requests into Studio steps, waits for approval, runs them in the page, and says what was measured and what can mislead. It follows fixed rules and is not a language model. The trained model is used only if you choose it, and the button then names the upload. The local runtime stays as an option for running the trained model on your own computer.
- **Three working modes** in the assistant and in the local runtime panel: Manual (you press each step), AI-assisted (you approve each plan) and Agentic (you approve a goal once, then it picks tools, checks the nuclei result, may correct one setting once and logs every decision). Agentic used to be a label only. In the page, it never uploads.
- **Tracking** panel: follow nuclei and possible divisions through a saved time-lapse, with lineage, charts and five exports. Checked on synthetic movies only, including hard ones where it fails (`docs/validation/nuclei_tracking_synthetic.json`).
- **Layers** panel, painting and erasing labels with undo, a command finder (Ctrl+K), playback for Z and time, and dropping a file anywhere.
- `scripts/run_biomcp_workflow.py` runs the whole BioMCP workflow against the real runtime and model and keeps the record in `docs/validation/biomcp_workflow_e2e.json`.

Fixed:

- **Zooming in squeezed the image sideways**, because a page rule limited the canvas width. Distances and shapes on screen were wrong while zoomed in. Measurements were never affected: they use the pixels, not the view.
- The Export button in the top bar had no readable text in the dark theme. A table row under the pointer had the same problem, on every page.
- **Spots from one image stayed drawn over the next image you opened**, and were matched to its nuclei if you segmented it. Both could mislead. They no longer happen, and a browser test covers them.
- When per-nucleus counts use nuclei outlined on another file, the Foci panel now says which file.
- Contrast of the version switch in the dark theme.

Corrected on the website:

- The analysis page offered uploads up to 64 MiB. The server accepts 25 MiB.
- The science page described agents that do not exist as if they did. They are now marked as planned.
- The BioMCP page listed three finished milestones as under review. One is on its main branch and two are in development branches.
- The E5 page said E6 was blocked. E6 and E7 are complete.
- Boxes no longer touch the cards above them, on nine pages. Headings that only insiders would follow are in plain words.
- While the free server wakes up, Studio says so and counts the seconds. If it stays unavailable, it says what to do next.

Changed:

- One layout for every form in the tool panels. Each panel's main button stands out. The file name has more room.
- Clearer wording: "Segmentation" is used everywhere instead of "Morphology", and counts read as words ("2 channels", not "2 channel(s)").

### Website, videos and the Studio 2.0 assistant (16 December 2026)

Assistant (runtime 0.2.0):

- Understands everyday wording. "How many nuclei are in this image?", "find all nuclei" and "segmentation" used to return only the help text.
- "Which model made this?" and "Summarise the results" now give a summary with sources. They used to be empty or partial.
- A ground-truth label image can be added to score the model. The panel asked for one but had no place for it.
- Reports whether the brightest pixel is at the top of the file's range.
- Says which Studio tool to use for work it cannot do.
- A plan is cleared when the image or plane changes, and outlines are never drawn on another image.
- Cancel button, example requests, and instructions shown before the runtime is connected. The panel closes on Disconnect.
- Tells a blocked browser permission apart from a runtime that is not running.

Fixed:

- Default print resolutions (72, 96, 150, 300 and 600 dpi) are no longer read as a pixel size by the engine and the Lab. The public sample was reported as 352.8 µm per pixel. Image Studio already ignored them.
- Studio: Segment stayed disabled in Classical mode if the trained-model check failed after you had switched back.
- Studio: Fit needs no scrollbar below 1200 pixels, the top bar no longer overlaps near 1000 pixels, and the scale bar no longer covers the Z slider.
- Lab: the heading and text of the progress box no longer overlap.
- Lab: "Open ImageJ.JS here" was blocked by the page's security policy.
- People page: the contributors list never loaded. It now links to GitHub's record.
- Community page: the join request contained literal "\n" characters.
- Sitemap: removed a missing page and added the Studio, Lab and other pages.

New and updated:

- Guide to the Studio 2.0 assistant, with a 64-second video.
- New recordings of Image Studio and the Lab. The install video shows the current address.
- Formats, Analyses, Overview, How to use and Research and software pages describe what is available now, including OME-TIFF stacks in the Studio.

### Image Studio workstation (December 2026)

- Three-part workstation layout: grouped tool rail, dark viewer that stays in view, and tool panels that collapse and resize.
- Viewer: actual size (1:1), overlays on or off, full screen, and a live scale bar when the file records a pixel size in µm.
- Keyboard shortcuts for zoom, fit, Z and time navigation, crop, overlays, compare, full screen and the rail, listed with `?`.
- Top bar: Save session, "Local processing", and a trained-model status that reports only a check the user started.
- Measurements table: sorting, filtering by object or condition, column choice, physical units when calibrated, "Shown rows CSV", and the selected object's row scrolls into view.
- Tracking and an assistant are shown as Planned, with no working controls.
- The Lab's progress and guard scripts now load only on the Lab analyzer page, not on Image Studio.
- Accessibility: tables scroll with the keyboard, and table text is readable in the dark theme.

### Lab

- The Lab reads the ImageJ pixel size from TIFF resolution tags and keeps it on the plane it analyses (#282, #283).
