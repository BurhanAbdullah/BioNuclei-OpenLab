# Limitations

This file lists what BioNuclei cannot do, or cannot yet claim. It is updated with every milestone.

## Science

- The 2-D model is trained on BBBC039 and evaluated under the E1 to E7 protocol. Results outside those domains are not known.
- Image quality: a 16-bit image whose brightest pixel is exactly 1023, 4095 or 16383 is read as a camera at its ceiling, even if only one pixel sits there. Costes thresholds on regions of a few hundred pixels can leave a correlation of up to -0.1 below them, because one pixel changes it that much.
- Foci counting, chromatin analysis and Studio morphology are validated on synthetic images. They are labelled Experimental. On 20 real crops of gamma-H2AX in blood cells (FociRad: 0, 2 and 6 Gy of X-rays), the default Sensitivity of 5 counted noise: 52 spots per unirradiated cell at a diameter of 24 px. These images have about 2 counts per pixel, and Studio now warns on such images. With Sensitivity set on the 0 Gy controls alone (15 at 24 px), the means were 0.9, 10.8 and 26.4 spots at 0, 2 and 6 Gy, without overlap between doses. The images have no counts per cell, so this checks the dose response, not the count of each cell.
- The Studio's organelle modules (lysosome tracking, mitochondria and cristae, ER, Golgi, actin and microtubules) are Experimental. They are checked on synthetic images and against SciPy and scikit-image, not on annotated real images. Shape classes and Golgi states use fixed cut-offs that are conventions, not biology. Fission and fusion events are candidates from object overlap and are wrong when objects move more than their own size between frames or touch. Cristae need electron microscopy or super-resolution. Proximity between channels in light microscopy is not proof of a membrane contact site, and no chromatic shift correction is applied between channels.
- Lysosome tracking cannot separate two identical spots that overlap completely, so identities can swap where tracks cross on top of each other.
- Nucleus tracking in Studio links outlines by position, on one 2-D plane. It is tested on synthetic movies only. A check on 20 frames of a real public movie was run, but its numbers are withdrawn until the data owners allow publishing them. It fails when nuclei overlap, move further than their own diameter between frames, or are very dim. It does not confirm mitosis or detect cell death, and it is not live tracking.
- Phenotype classes in Studio are two thresholds on measured values. They are not cell types, and the Studio does not suggest where to put a gate.
- Spatial statistics in Studio work on the centres of nuclei on one plane, without edge correction and without p-values. Crowded fields read as evenly spaced because nuclei cannot overlap.
- Studio presets are starting points. They have not been validated on real images.
- Single-molecule tracking in Studio is tested on simulated movies and one real recording of beads in water, not on single molecules in cells. On one real recording, 1 µm beads in water, Studio gives 0.39 µm²/s. trackpy gives 0.41 with drift removed and 0.45 without. The Stokes-Einstein equation gives 0.43 to 0.49 at 20 to 25 °C. The recording is compressed video, which makes every program read low from frame to frame and makes Studio report two populations where there is one kind of bead. Studio now warns when steps repeat earlier steps. Set the spot width to the width of the spot itself, not a search window: at 11 px instead of 4.7 px the result fell to 0.35. It is 2-D, assumes free diffusion, and links can swap where molecules are crowded. It does not localise overlapping molecules, so it is not a tool for dense PALM or STORM images.
- The analysis server (automated mode in the Lab) accepts uploads up to 25 MB on its current free hosting, which has about 512 MB of memory. Larger files must be analysed in Studio on the visitor's device. Raising the limit needs paid hosting, a maintainer's decision.
- ChromatinMap's texture values are image-derived and in pixel scales. They are checked against skimage and scipy and on synthetic nuclei only, not against annotated real chromatin data. Touching nuclei share the filter mask, so texture at a shared border mixes the two.
- Studio reads OME-Zarr but does not write it. It does not read sharded zarr v3 arrays, Blosc's blosclz compressor or HCS plates, and it reads a whole pyramid level into memory, so it cannot browse a level larger than its pixel limits tile by tile. Batch and the Lab do not take OME-Zarr folders. The datasets it was checked on were written by ome-zarr; folders from other writers (bioformats2raw, napari, NGFF converters) have only been checked through the hand-built bioformats2raw layout in the tests.
- Studio reads Leica LIF version 2 only. It was checked on 4 real LAS X files, all 8-bit; 12 and 16-bit LIF have been tested only on synthetic files built from the same understanding of the format as the reader. Mosaics and version 1 files are refused. The analysis server does not read LIF.
- Studio reads ND2 and CZI in the browser, but not every variant: older JPEG 2000 ND2, lossy or tiled ND2, CZI with JPEG or JPEG XR compression, colour CZI and pyramid levels are refused with a reason. Leica LIF, Olympus OIB/OIR and other formats are not read yet; save them as OME-TIFF in Fiji. The ND2 reader was checked on one real file (one channel, Z only); multi-channel and time-lapse ND2 were checked only through the code paths, not on real files.
- Studio writes OME-TIFF uncompressed, at one resolution and up to 4 GiB. It does not write BigTIFF, pyramids or compressed OME-TIFF. The files pass tifffile and the OME 2016-06 schema, but have not yet been opened by hand in Fiji, QuPath or OMERO.
- Studio reads the dye of a channel file from its name only. A file named for the wrong dye gets the wrong name and colour; check the names after opening. Fluorescence channel files from one field are assumed to be aligned; use Align if they are not.
- Bright-field and DIC adjustment in Studio is checked against SciPy and NumPy, not against outlines drawn on real transmitted-light images. Studio's nuclear outlining was not developed for bright-field or DIC, so outlines from an inverted transmitted-light channel are untested. A fluorescent nuclear stain gives far more reliable outlines. The local-contrast output is unitless, so do not compare its intensities with other images.
- Studio's alignment is a whole-image shift. It cannot rotate, scale or bend an image.
- The small network in the page (E11) was trained and tested on one public collection. Its F1 of 0.87 on that test set is not a promise for other microscopes, stains or magnifications.
- The ring around a nucleus stands in for the cytoplasm. It is not a cell outline.
- Teach by painting learns from one plane and is tested on synthetic images and on 45 real ones with strokes drawn by a program. Its displayed error is optimistic, because neighbouring painted pixels are alike.
- Colocalisation numbers describe overlap of signal, not binding. Studio does not correct for bleed-through.
- Studio's group comparison counts files as samples. It cannot know whether files share a dish, a slide or an animal.
- Agreement with SciPy and scikit-image on random inputs shows that Studio's arithmetic is right. It says nothing about biological validity.
- No learned 3-D model exists. The Studio's 3-D segmentation is a classical threshold method.
- BioNuclei is for research use only. It is not a medical device and must not be used for clinical diagnosis.

## Compute

- Everything runs on CPU. Large images are tiled, so memory stays bounded but time grows with image size.
- The hosted analysis server is a small CPU instance. It runs two analyses at a time and refuses images that would decode to more than 512 MiB.
- Training a new model is not part of the hosted service. Any training run that cannot finish overnight on an 8-core, 16 GB laptop is marked "needs outside compute" here before it is attempted.

- Image Studio runs on each visitor's own device. The site serves static files only (GitHub Pages), so many people can use it at the same time without a shared server, but each person's speed depends on their own computer. 3-D organelle analysis of a 256 × 256 × 30 stack takes 3 to 19 s per module and 300 to 600 MiB on the test machine. A batch of many large 3-D stacks can take tens of minutes and needs a computer with several GB of free memory. Files above the Studio's per-file limit are refused.
- GitHub Pages has usage limits (a soft bandwidth limit of about 100 GB a month). The Studio's code is small and images are never uploaded, so this is not expected to bind with hundreds of users, but it has not been measured.

## Browsers

- Browser tests run in Chrome only. Firefox and Safari are not tested in CI because Playwright cannot install them in the build environment.
- Some Studio operations (rolling ball at 2048 pixels) take tens of seconds and block the page until they move to Web Workers (M2).

## Installation

- `pip install -e .` on Linux pulls the default PyTorch wheel, which includes CUDA libraries and is several gigabytes. The CPU-only wheel is much smaller. The install guide gives the CPU index URL.
- The package is not yet on PyPI.
- ND2 on the analysis server has been checked on one real file: a single-channel confocal Z-stack (29 planes, 1568 × 1060, 16-bit). Multi-channel, time-lapse and multi-position ND2 files have not been checked on a real file; they are read through the whole-file path, which needs memory for the whole stack. Legacy JPEG 2000 ND2 files are refused.
- Segmentation methods match scikit-image's algorithms, not its results on integer images: scikit-image bins integer images one value per bin, Studio always uses 256 bins, so thresholds can differ by a fraction of a bin. Sauvola's default range is half the image's intensity range, not half the pixel type's range; pass r to match scikit-image exactly. Random walker, active contours and region growing are not offered.
- On the BBBC038 test images, no classical method beat the others clearly (best mean F1 about 0.80). Local thresholds, with defaults chosen on training images, reach 0.75 (local Gaussian) and trail the global ones on these evenly lit images; Sauvola and Niblack stay near 0.5. Yen and Minimum can miss nearly everything on images with a long bright tail; Studio warns when under 1% or over 60% of the image is foreground. Results on other images can differ; try the methods on a few of yours with masks you trust.
- Cell territories are geometry (Voronoi or nearest edge), not cell outlines.
- Replicate statistics assume each replicate is an independent biological repeat. Fields from one dish are technical repeats: put them in one replicate, not several. Three replicates per condition is the minimum for a test, and it detects only large effects.
- Batch speed depends on the device. 100 images of 512 × 512 × 3 took 115 s on one core of the 2-core test machine; larger images, chromatin texture and more channels take longer.
- The installed app keeps three offline copies (website app shell, Studio 1.x, Studio 2.0) so each can be updated on its own. Files the two Studios share are stored twice: about 4.5 MB on the device instead of 2.6 MB. Online, pages always load their newest version, and the browser also updates changed parts by itself on the next visit. Check for updates is for updating offline copies sooner, or one at a time. Tested in Chrome only.

## Platforms

- Python 3.10 works, but cannot get the patched `filelock` (4.3.0 and later need Python 3.11). Use Python 3.11 or newer where you can.
- On Windows, the local server's key file is protected by the access rules of your user folder, not by POSIX `0600` permissions.

## Assistant in the page (Studio 2.0)

- It follows fixed word rules, in English only. It is not a language model. Unusual wording gets a list of what it can do, and a wrong reading is possible, so read the plan before you approve it.
- Its default nuclei method is classical, not the trained model. On the public sample it outlines 135 objects, where experts outlined 142 nuclei and the trained model finds 131.
- Its warnings are simple rules on the results. They do not measure accuracy.

## Local runtime

- The runtime's own assistant picks steps with built-in word rules, or with a local language model that you install. It can inspect, segment, score, and read results. It cannot count foci, measure chromatin or organelles, work in 3-D or track. Unusual wording may not be understood.
- Circularity in the runtime's and command line's `measurements.csv` uses the pixel-edge outline, where a round nucleus scores about 0.6. The Studio and the Lab's reviews use a smoothed outline, where it scores about 0.9. Do not mix the two.
- The runtime is Experimental and tested on Linux. macOS and Windows are expected to work through Python but have not been run in CI yet.
- Encryption at rest protects copies of the workspace, not the running account: any program running as the same user can read the key file.
- A browser may block a public website from reaching 127.0.0.1, or ask first. Safari is untested.
- No language model is connected yet. The tool list, approvals and cancellation are in place for it.
- The runtime's assistant understands a fixed set of requests with its built-in rules: inspect, segment and measure, score against ground truth, read results or provenance. Anything else gets a list of what it can do. A local Ollama model widens the wording it understands, not the tools it can use.
- The assistant's checks (edge nuclei, size outliers, missing pixel size) are simple rules on the outputs. They point at objects to review. They do not measure segmentation accuracy.
- Agentic mode takes one approval for a request and then runs its steps. It follows fixed rules. It is not a language model, and it does not plan beyond the tools listed. In the page it may correct one setting and try once more, for two reasons only: no nuclei found, or more than one object in ten looking like debris. It logs the change. A corrected count is still unchecked against experts.
- Live folder mode in Studio reads frames that acquisition software has saved. It does not connect to or control a microscope, and it has been tested only by writing movies into a folder, not beside a microscope. It needs Chrome or Edge on a computer, one TIFF per time point and the same frame size throughout. Each frame takes about 0.7 s at 700 x 1100 on 2 CPU cores, so faster acquisitions fall behind. It keeps at most 1,000 frames in the tab.
