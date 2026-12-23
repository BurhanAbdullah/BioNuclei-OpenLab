# BioNuclei microscope hand-off and integration guide

**Scope:** current public BioNuclei website and the proposed BioNuclei Live integration layer.

## 1. What is available now

The public BioNuclei Lab currently accepts:
- TIFF/TIF images.
- Nikon ND2 files, with explicit channel, time, Z and field/position selection in the analysis workflow.

The current public analyzer does **not** provide direct microscope control, live camera streaming, a background folder watcher, or vendor SDK plugins. Do not interpret the vendor list on the website as a claim that those integrations are already implemented.

## 2. Choose the acquisition system

| Acquisition system | Current hand-off route | Important boundary |
|---|---|---|
| Micro-Manager | Save the selected image/plane as TIFF/TIF, then upload to BioNuclei Lab. | Micro-Manager hardware support is model- and device-adapter-dependent. No BioNuclei live plugin is released. |
| ZEISS ZEN | Export the selected 2-D plane as TIFF/TIF. Keep the original CZI file and metadata. | Direct CZI ingestion is not enabled in the public analyzer. |
| Nikon NIS-Elements | Upload ND2 directly, or export TIFF/TIF. | ND2 multidimensional axes must be selected explicitly. |
| Leica LAS X | Export a 2-D TIFF/TIF. Keep the original LIF/acquisition file. | Direct LIF ingestion is not enabled in the public analyzer. |
| Evident/Olympus cellSens | Export a 2-D TIFF/TIF. | Native vendor-format ingestion is not enabled. |
| Andor | Export a 2-D TIFF/TIF using the acquisition software appropriate to the instrument. | No Andor SDK adapter is released or validated. |
| Hamamatsu | Export a 2-D TIFF/TIF using the acquisition software appropriate to the instrument. | No Hamamatsu SDK adapter is released or validated. |
| Other/custom | Use TIFF/TIF export if available. | Unsupported extensions must not be renamed to TIFF. |

Official software resources:
- Micro-Manager: https://micro-manager.org/Micro-Manager_Open_Source_Microscopy_Software
- ZEISS downloads: https://www.zeiss.com/microscopy/en/service-support/downloads.html
- Nikon NIS-Elements resources: https://www.microscope.healthcare.nikon.com/products/software/nis-elements/software-resources
- Leica LAS X downloads: https://www.leica-microsystems.com/products/microscope-software/p/leica-las-x-ls/downloads/
- Evident downloads: https://evidentscientific.com/en/downloads?language=English
- Andor: https://andor.oxinst.com/
- Hamamatsu: https://www.hamamatsu.com/

## 3. Export checklist

1. Preserve the original acquisition file. Never overwrite it with an exported or contrast-adjusted copy.
2. Select the intended channel, time point, Z plane and field/position in the acquisition software. The public TIFF workflow is a 2-D image workflow.
3. Export as TIFF/TIF without lossy compression. Preserve native bit depth where the software allows it.
4. Record pixel size (µm/pixel), Z spacing, time interval, channel identity, objective, exposure and acquisition software/version in your experiment notes.
5. Do not apply display contrast changes to the quantitative source unless that transformation is part of a documented analysis protocol.
6. Open https://burhanabdullah.github.io/BioNuclei-OpenLab/bionuclei-lab.html and upload the TIFF/TIF or supported ND2 file.
7. Inspect the selected plane and returned evidence. Keep a copy of the source and record the BioNuclei analysis output/provenance with the experiment.

## 4. BioNuclei Live design and safety requirements

A future live adapter must use a local acquisition bridge and a separate analysis worker. Microscope acquisition must remain independent of analysis latency.

Minimum requirements before a live adapter is released:
- Supported microscope model, camera, driver, acquisition-software version and operating-system matrix.
- Explicit timestamps, pixel calibration, channel, Z and time metadata.
- Bounded asynchronous buffering and observable dropped-analysis-frame counters.
- No back-pressure from the analysis worker into the microscope acquisition loop.
- Original raw acquisition stored independently of analysis.
- Reconnect/restart behavior and safe shutdown.
- Replay tests using recorded acquisitions, synthetic stream tests, and end-to-end tests on the named hardware.
- Latency/throughput benchmarks and tracking/segmentation quality assessment on annotated real microscopy data.
- Clear separation between software event candidates and biological interpretation.

A vendor SDK integration cannot be declared compatible solely because the vendor name appears on the downloads page. It must be tested against the exact hardware/software combination. Until then, use the documented file hand-off route.

## 5. Requesting a new adapter

When requesting support, include:
- Microscope make and exact model.
- Camera make/model.
- Acquisition software and version.
- Operating system and version.
- Available export formats and whether the acquisition software supports Micro-Manager.
- Whether the desired workflow is file hand-off, live display, or live analysis.

Open an adapter request: https://github.com/BurhanAbdullah/BioNuclei-OpenLab/issues/new/choose


## 6. Direct live camera streaming

Direct live camera streaming is not currently implemented or supported by the public BioNuclei analyzer. The released workflow uses TIFF/TIF and supported Nikon ND2 file hand-off. Live acquisition requires a separately validated local acquisition bridge, hardware-specific adapter, bounded buffering, timestamp and calibration preservation, and tests on the exact microscope/camera combination. Do not describe this planned capability as available today.
