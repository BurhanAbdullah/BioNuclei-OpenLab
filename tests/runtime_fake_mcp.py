"""A stand-in BioMCP server for runtime tests: same tool names, no model, one slow path.

inspect_image sleeps for 60 s when the image name contains "slow", so a test can
cancel it. Everything else answers at once. Run as: python tests/runtime_fake_mcp.py
"""
import time
from pathlib import Path

import numpy as np
import tifffile
from mcp.server.mcpserver import MCPServer

server = MCPServer("BioMCP-fake")


@server.tool()
def inspect_image(input_path: str) -> dict:
    path = Path(input_path)
    if "slow" in path.name:
        time.sleep(60)
    image = np.asarray(tifffile.imread(path))
    return {"path": path.name, "shape": list(image.shape), "dtype": str(image.dtype), "mean": float(image.mean())}


@server.tool()
def predict_image(input_path: str, checkpoint: str, output_dir: str, device: str = "cpu") -> dict:
    """Stand-in for the model: objects are connected regions above the mean, at least 20 pixels."""
    from scipy import ndimage

    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)
    image = np.asarray(tifffile.imread(input_path)).astype(float)
    labels, n = ndimage.label(image > image.mean())
    sizes = np.bincount(labels.ravel())
    keep = sizes >= 20
    keep[0] = False
    labels = (np.cumsum(keep) * keep)[labels].astype(np.uint16)
    count = int(labels.max())
    tifffile.imwrite(out / "segmentation_mask.tif", labels)
    (out / "results.json").write_text(f'{{"n_instances": {count}}}')
    return {"n_instances": count, "decoder": "stand-in threshold", "where": str(out)}


if __name__ == "__main__":
    server.run()
