# Feature map: Studio, old place to new place

Wide screens (1200 px and more). Below that width nothing moved. Every element ID is unchanged.

| Feature | ID | Before | Now | Test file in `tests/` |
|---|---|---|---|---|
| Open an image, sample, session | `openCard` | Left list, Open and sessions | 01 Open | `browser/test_studio_e2e.py`, `browser/test_studio_session.py` |
| Axes, size, calibration | `inspCard` | Inspect | 02 Inspect | `browser/test_studio_e2e.py` |
| Channel display | `channelsCard` | Channels | 03 Channels, and Layers beside the image | `browser/test_studio_e2e.py`, `browser/test_studio_layers.py` |
| Crop, project, background, history | `procCard` | Preprocess | 04 Preprocess | `browser/test_studio_e2e.py` |
| Outline and measure nuclei | `morphCard` | Segmentation | 06 Segmentation | `browser/test_studio_e2e.py`, `browser/test_studio_pro_shell.py` |
| Spots per nucleus | `fociCard` | Foci | 07 Foci | `browser/test_studio_e2e.py` |
| Chromatin | `chromatinCard` | Chromatin | 08 Chromatin | `browser/test_studio_e2e.py` |
| Organelles | `organelleCard` | Organelles | 09 Organelles | `browser/test_studio_organelles.py` |
| Nuclei over time | `trackCard` | Tracking | 10 Tracking | `browser/test_studio_assistant.py` |
| Single molecules | `moleculeCard` | New | 11 Molecules | `browser/test_studio_tools.py`, `test_studio_random.py` |
| Regions, profiles | `regionCard` | New | 05 Regions | `browser/test_studio_tools.py`, `test_studio_random.py` |
| Image quality | `qualityMount` | New | 02 Inspect | `browser/test_studio_tools.py`, `test_studio_random.py` |
| Align channels, remove drift | `opAlign` | New | 04 Preprocess | `browser/test_studio_tools.py`, `test_studio_random.py` |
| Colocalisation | `clBox` | New | 03 Channels | `browser/test_studio_tools.py`, `test_studio_random.py` |
| Teach by painting | `teBox` | New | 06 Segmentation | `browser/test_studio_tools.py` |
| Kymograph | `rgKymo` | New | 05 Regions | `browser/test_studio_tools.py` |
| Many files | `batchCard` | New | 15 Batch | `browser/test_studio_tools.py` |
| Gates and classes | `phenoCard` | New | 12 Phenotype | `browser/test_studio_shell.py`, `test_phenotype_js.py` |
| Distances and neighbours | `spatialCard` | New | 13 Spatial | `browser/test_studio_shell.py`, `test_phenotype_js.py` |
| Volume, slices, recording | `view3dCard` | 3-D and time | 14 3-D | `browser/test_studio_e2e.py` |
| Images, tables, provenance | `exportCard` | Export and figures | 16 Export, and Export in the top bar | `browser/test_studio_e2e.py` |
| Assistant (2.0) | `assistantCard` | Assistant | 17 Assistant | `browser/test_studio_assistant.py` |
| Local runtime (2.0) | `runtimeCard` | Local runtime | 18 Runtime | `browser/test_studio2_runtime.py` |
| Undo, redo, save, shortcuts, command finder | `barUndo`, `barRedo`, `barSave`, `keysOpen`, `paletteOpen` | Top bar | Top bar | `browser/test_studio_pro_shell.py`, `browser/test_studio_layers.py` |
| One nucleus in detail | `dkObject` | New | Object tab | `browser/test_studio_shell.py` |
| What was done so far | `dkProject` | New | Project tab | `browser/test_studio_shell.py` |
| Presets, small map, image only | `presetBar`, `miniMap`, `imageOnly` | New | Under the toolbar, on the image | `browser/test_studio_shell.py` |
