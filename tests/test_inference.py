import numpy as np
import pytest
import torch
import torch.nn.functional as F
import tifffile

import bionuclei.inference as inference
from bionuclei.inference import (
    _axis_tile_starts,
    _measure,
    _normalise,
    _predict_logits,
    _tile_core_ranges,
)
from bionuclei.models import BoundaryUNet


def test_normalise_is_finite_and_bounded():
    image = np.array([[0, 1], [10, 20]], dtype=np.uint16)
    x = _normalise(image)
    assert x.dtype == np.float32
    assert np.isfinite(x).all()
    assert x.min() >= 0
    assert x.max() <= 1


def test_measure_reports_instances():
    instances = np.array([[0, 1, 1], [0, 0, 2], [2, 2, 0]], dtype=np.int32)
    rows = _measure(instances)
    assert len(rows) == 2
    assert rows[0]["instance_id"] == 1
    assert rows[0]["area_pixels"] == 2
    assert rows[1]["instance_id"] == 2
    assert rows[1]["area_pixels"] == 3


@pytest.mark.parametrize("length", [32, 40, 64, 320, 328, 512, 768, 1024])
def test_tile_cores_cover_each_padded_axis_pixel_exactly_once(length):
    tile_size, overlap = 320, 128
    starts = _axis_tile_starts(length, tile_size, overlap)
    assert starts[0] == 0
    assert all(start % 8 == 0 for start in starts)
    assert starts == sorted(set(starts))

    tile_length = min(tile_size, length)
    cores = _tile_core_ranges(starts, tile_length, length)
    coverage = np.zeros(length, dtype=np.uint8)
    for start, (begin, end) in zip(starts, cores, strict=True):
        assert start <= begin < end <= start + tile_length
        coverage[begin:end] += 1
    assert np.all(coverage == 1)


class _PointwiseLogits(torch.nn.Module):
    """Deterministic model that isolates tile stitching from receptive-field effects."""

    def __init__(self):
        super().__init__()
        self.conv = torch.nn.Conv2d(1, 3, kernel_size=1, bias=True)
        with torch.no_grad():
            self.conv.weight.copy_(torch.tensor([[[[0.5]]], [[[-1.0]]], [[[2.0]]]]))
            self.conv.bias.copy_(torch.tensor([0.25, -0.5, 1.0]))

    def forward(self, x):
        return self.conv(x)


@pytest.mark.parametrize("shape", [(512, 512), (319, 321), (64, 328)])
def test_tiled_logits_preserve_shape_and_exact_pointwise_predictions(shape):
    model = _PointwiseLogits().eval()
    height, width = shape
    x = torch.arange(height * width, dtype=torch.float32).reshape(1, 1, height, width)
    x = x.remainder(997).div(997.0)

    pad_height = (-height) % 8
    pad_width = (-width) % 8
    padded = F.pad(x, (0, pad_width, 0, pad_height), mode="replicate")
    with torch.inference_mode():
        expected = model(padded)[..., :height, :width]
        actual = _predict_logits(model, x, tile_size=32, overlap=16)

    assert actual.shape == (1, 3, height, width)
    assert torch.isfinite(actual).all()
    assert torch.equal(actual, expected)


def test_tiled_logits_reject_invalid_geometry_and_channels():
    model = _PointwiseLogits().eval()
    x = torch.zeros((1, 1, 64, 64))
    with pytest.raises(ValueError, match="multiples of eight"):
        _predict_logits(model, x, tile_size=31, overlap=16)
    with pytest.raises(ValueError, match="single-image, single-channel"):
        _predict_logits(model, torch.zeros((1, 2, 64, 64)), tile_size=32, overlap=16)


class _RecordingPointwiseLogits(_PointwiseLogits):
    def __init__(self):
        super().__init__()
        self.forward_shapes = []

    def forward(self, x):
        self.forward_shapes.append(tuple(x.shape[-2:]))
        return super().forward(x)


def test_default_tiling_bounds_every_512px_forward_pass():
    model = _RecordingPointwiseLogits().eval()
    x = torch.arange(512 * 512, dtype=torch.float32).reshape(1, 1, 512, 512)
    x = x.remainder(997).div(997.0)

    with torch.inference_mode():
        expected = model(x)
        model.forward_shapes.clear()
        actual = _predict_logits(model, x)

    assert actual.shape == (1, 3, 512, 512)
    assert torch.equal(actual, expected)
    assert len(model.forward_shapes) == 9
    assert all(height <= 256 and width <= 256 for height, width in model.forward_shapes)


def test_160px_cpu_tiles_match_boundary_unet_receptive_field_context():
    """The lower-memory CPU geometry must preserve the actual U-Net seam outputs."""
    torch.manual_seed(23)
    model = BoundaryUNet(base_channels=2).eval()
    x = torch.linspace(0.0, 1.0, 512 * 512, dtype=torch.float32).reshape(1, 1, 512, 512)

    with torch.inference_mode():
        expected = model(x)
        actual = _predict_logits(model, x, tile_size=160, overlap=128)

    assert actual.shape == expected.shape == (1, 3, 512, 512)
    torch.testing.assert_close(actual, expected, rtol=0.0, atol=1e-6)


@pytest.mark.parametrize("shape", [(512, 512), (319, 321), (512, 520), (600, 520)])
def test_tiled_logits_match_boundary_unet_receptive_field_context(shape):
    """Exercise the actual U-Net topology and seam context on square and irregular images."""
    torch.manual_seed(17)
    model = BoundaryUNet(base_channels=2).eval()
    height, width = shape
    x = torch.linspace(0.0, 1.0, height * width, dtype=torch.float32).reshape(1, 1, height, width)
    pad_height = (-height) % 8
    pad_width = (-width) % 8
    padded = F.pad(x, (0, pad_width, 0, pad_height), mode="replicate") if pad_height or pad_width else x

    with torch.inference_mode():
        expected = model(padded)[..., :height, :width]
        actual = _predict_logits(model, x)

    assert actual.shape == expected.shape == (1, 3, height, width)
    torch.testing.assert_close(actual, expected, rtol=0.0, atol=1e-6)

def test_trim_cpu_allocator_calls_glibc_when_available(monkeypatch):
    calls = []

    class FakeFunction:
        argtypes = None
        restype = None

        def __call__(self, padding):
            calls.append(padding)
            return 1

    fake_trim = FakeFunction()

    class FakeLibc:
        malloc_trim = fake_trim

    monkeypatch.setattr(inference.sys, "platform", "linux")
    monkeypatch.setattr(inference.ctypes, "CDLL", lambda _name: FakeLibc())

    assert inference._trim_cpu_allocator() is True
    assert calls == [0]
    assert fake_trim.argtypes == [inference.ctypes.c_size_t]
    assert fake_trim.restype == inference.ctypes.c_int


def test_trim_cpu_allocator_is_safe_when_symbol_or_platform_is_unsupported(monkeypatch):
    monkeypatch.setattr(inference.sys, "platform", "darwin")
    monkeypatch.setattr(
        inference.ctypes,
        "CDLL",
        lambda _name: (_ for _ in ()).throw(AssertionError("must not load libc off Linux")),
    )
    assert inference._trim_cpu_allocator() is False

    monkeypatch.setattr(inference.sys, "platform", "linux")
    monkeypatch.setattr(inference.ctypes, "CDLL", lambda _name: object())
    assert inference._trim_cpu_allocator() is False


def test_predict_trims_cpu_heap_after_tensor_cleanup(monkeypatch, tmp_path):
    input_path = tmp_path / "input.tif"
    tifffile.imwrite(input_path, np.arange(64, dtype=np.uint16).reshape(8, 8))
    output_path = tmp_path / "results"
    events = []

    class DummyModel:
        pass

    mask = np.where(np.indices((8, 8))[0] < 4, 1, 2).astype(np.int32)
    tile_settings = {}
    monkeypatch.setattr(inference, "_load_model", lambda *_args, **_kwargs: DummyModel())

    def fake_predict_classes(_model, x, *, tile_size, overlap):
        tile_settings.update(tile_size=tile_size, overlap=overlap)
        return np.zeros(tuple(x.shape[-2:]), dtype=np.uint8)

    monkeypatch.setattr(inference, "_predict_classes", fake_predict_classes)
    monkeypatch.setattr(inference, "_instances_from_classes", lambda _classes: mask.copy())
    monkeypatch.setattr(inference.gc, "collect", lambda: events.append("gc"))
    monkeypatch.setattr(inference, "_trim_cpu_allocator", lambda: events.append("trim"))

    result = inference.predict(input_path, tmp_path / "checkpoint.pt", output_path)

    assert result["n_instances"] == 2
    assert (output_path / "segmentation_mask.tif").is_file()
    assert tile_settings == {"tile_size": 160, "overlap": 64}
    assert events[-2:] == ["gc", "trim"]


@pytest.mark.parametrize("shape", [(512, 512), (319, 321), (600, 520), (40, 40)])
def test_uint8_class_stitch_matches_argmax_of_stitched_logits(shape):
    """The low-memory label stitcher must give the exact same mask as the logit stitcher."""
    torch.manual_seed(31)
    model = BoundaryUNet(base_channels=2).eval()
    height, width = shape
    x = torch.rand((1, 1, height, width), dtype=torch.float32)
    with torch.inference_mode():
        reference = inference._split_instances(_predict_logits(model, x, tile_size=160, overlap=128))
        classes = inference._predict_classes(model, x, tile_size=160, overlap=128)
    assert classes.dtype == np.uint8
    assert classes.shape == (height, width)
    assert np.array_equal(inference._instances_from_classes(classes), reference)


def test_cpu_tiling_with_64px_overlap_matches_whole_image_prediction():
    """The product CPU setting (160 px tiles, 64 px overlap) must equal untiled output."""
    import torch
    from bionuclei import inference
    torch.manual_seed(0)
    from bionuclei.models import BoundaryUNet
    model = BoundaryUNet(in_channels=1, out_channels=3, base_channels=8).eval()
    x = torch.rand(1, 1, 200, 344)
    with torch.no_grad():
        reference = model(x).argmax(dim=1).numpy()[0]
        tiled = inference._predict_classes(model, x, tile_size=160, overlap=64)
    assert (tiled == reference).mean() > 0.999



def test_empty_prediction_preserves_full_calibrated_csv_schema(monkeypatch, tmp_path):
    import csv

    input_path = tmp_path / "empty.tif"
    tifffile.imwrite(input_path, np.zeros((8, 8), dtype=np.uint16))
    output_path = tmp_path / "results"
    calibration = inference.SpatialCalibration(0.1, 0.2, "test", "µm")

    monkeypatch.setattr(inference, "_load_model", lambda *_args, **_kwargs: object())
    monkeypatch.setattr(inference, "_predict_classes", lambda *_args, **_kwargs: np.zeros((8, 8), dtype=np.uint8))
    monkeypatch.setattr(inference, "_instances_from_classes", lambda _classes: np.zeros((8, 8), dtype=np.int32))
    monkeypatch.setattr(inference, "read_spatial_calibration", lambda _path: calibration)
    monkeypatch.setattr(inference.gc, "collect", lambda: None)
    monkeypatch.setattr(inference, "_trim_cpu_allocator", lambda: False)

    result = inference.predict(input_path, tmp_path / "checkpoint.pt", output_path)
    with (output_path / "measurements.csv").open(newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        rows = list(reader)

    assert result["n_instances"] == 0
    assert rows == []
    assert {"area_um2", "perimeter_um", "eccentricity", "circularity"} <= set(reader.fieldnames)


def test_empty_prediction_preserves_pixel_only_csv_schema_without_calibration(monkeypatch, tmp_path):
    import csv

    input_path = tmp_path / "empty.tif"
    tifffile.imwrite(input_path, np.zeros((8, 8), dtype=np.uint16))
    output_path = tmp_path / "results"

    monkeypatch.setattr(inference, "_load_model", lambda *_args, **_kwargs: object())
    monkeypatch.setattr(inference, "_predict_classes", lambda *_args, **_kwargs: np.zeros((8, 8), dtype=np.uint8))
    monkeypatch.setattr(inference, "_instances_from_classes", lambda _classes: np.zeros((8, 8), dtype=np.int32))
    monkeypatch.setattr(inference, "read_spatial_calibration", lambda _path: None)
    monkeypatch.setattr(inference.gc, "collect", lambda: None)
    monkeypatch.setattr(inference, "_trim_cpu_allocator", lambda: False)

    inference.predict(input_path, tmp_path / "checkpoint.pt", output_path)
    with (output_path / "measurements.csv").open(newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        rows = list(reader)

    assert rows == []
    assert "area_pixels" in reader.fieldnames
    assert "eccentricity" in reader.fieldnames
    assert "area_um2" not in reader.fieldnames
