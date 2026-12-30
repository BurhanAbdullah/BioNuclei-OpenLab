// Processing history: every operation appends a record that names its input
// and output by pixel digest, its parameters and the software version, so a
// result can be reproduced from the original file.

import { SOFTWARE, pixelId, derive } from './stack.js?v=d332d25910';

export async function record(input, output, operation, parameters = {}, notes = '') {
  const [inputId, outputId] = await Promise.all([pixelId(input), pixelId(output)]);
  const entry = {
    operation,
    parameters: JSON.parse(JSON.stringify(parameters)),
    input_id: inputId,
    output_id: outputId,
    timestamp: new Date().toISOString(),
    software: SOFTWARE,
    image: { width: output.width, height: output.height, sizeZ: output.sizeZ, sizeC: output.sizeC, sizeT: output.sizeT, dtype: output.dtype },
  };
  if (notes) entry.notes = notes;
  return derive(output, { history: [...input.history, entry] });
}

export function provenance(stack) {
  return {
    software: SOFTWARE,
    project: "BioNuclei-OpenLab",
    project_url: "https://burhanabdullah.github.io/BioNuclei-OpenLab/",
    repository_url: "https://github.com/BurhanAbdullah/BioNuclei-OpenLab",
    copyright: "Copyright (c) 2026 Burhan Abdullah",
    license: "MIT",
    citation_file: "CITATION.cff",
    source: stack.source,
    axes_in_file: stack.axes,
    calibration: stack.calibration,
    channels: stack.channels,
    import_notes: stack.notes,
    history: stack.history,
  };
}
