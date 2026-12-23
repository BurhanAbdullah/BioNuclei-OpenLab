"""Cross-validate the browser Image Studio engine against tifffile, NumPy, SciPy
and scikit-image. Python writes the fixtures and computes the references, the
browser modules run in Node on the same files, and the results must agree.
All fixtures are synthetic and generated here with fixed seeds."""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
import tifffile
from scipy import ndimage
from skimage.restoration import ball_kernel, rolling_ball

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "tests" / "js" / "studio_cli.mjs"
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is required for Image Studio tests")


def run(*args: str) -> str:
    done = subprocess.run([NODE, "--import", (ROOT / "tests" / "js" / "register.mjs").as_uri(), str(CLI), *args], capture_output=True, text=True, encoding="utf-8", timeout=300)
    assert done.returncode == 0, done.stderr
    return done.stdout


def read(path: Path) -> dict:
    return json.loads(run("read", str(path)))


def digest(plane: np.ndarray, dtype: str) -> str:
    return hashlib.sha256(np.ascontiguousarray(plane).astype(np.dtype(dtype).newbyteorder("<")).tobytes()).hexdigest()


def stack_planes(arr: np.ndarray, sizes: dict[str, int], axes: str) -> list[np.ndarray]:
    """Return planes in Image Studio order: index (t * Z + z) * C + c."""
    full = arr.reshape([sizes[a] for a in axes] + list(arr.shape[-2:]))
    for a in "TZC":  # add size-1 axes the file does not have
        if a not in axes:
            full = full[np.newaxis]
            axes = a + axes
    order = [axes.index(a) for a in "TZC"]
    full = np.transpose(full, order + [len(axes), len(axes) + 1])
    return [full[t, z, c] for t in range(sizes["T"]) for z in range(sizes["Z"]) for c in range(sizes["C"])]


@pytest.fixture
def rng():
    return np.random.default_rng(20261201)


def test_imagej_hyperstack_axes_calibration_and_pixels(tmp_path, rng):
    arr = rng.integers(0, 65535, size=(2, 3, 2, 24, 31), dtype=np.uint16)  # T Z C Y X
    path = tmp_path / "hyper.tif"
    tifffile.imwrite(path, arr, imagej=True, resolution=(1 / 0.325, 1 / 0.325),
                     metadata={"axes": "TZCYX", "spacing": 0.5, "unit": "um"})
    out = read(path)
    assert out["ok"], out
    assert (out["width"], out["height"], out["sizeZ"], out["sizeC"], out["sizeT"]) == (31, 24, 3, 2, 2)
    assert out["dtype"] == "uint16"
    assert out["calibration"]["x"] == pytest.approx(0.325, rel=1e-5)
    assert out["calibration"]["z"] == pytest.approx(0.5)
    assert out["calibration"]["unit"] == "µm"
    expected = [digest(p, "uint16") for p in stack_planes(arr, {"T": 2, "Z": 3, "C": 2}, "TZC")]
    assert out["planes"] == expected


def test_ome_tiff_dimension_order_channel_names_and_size(tmp_path, rng):
    arr = rng.integers(0, 4000, size=(3, 2, 20, 18), dtype=np.uint16)  # Z C Y X
    path = tmp_path / "ome.ome.tif"
    tifffile.imwrite(path, arr, ome=True, metadata={"axes": "ZCYX", "PhysicalSizeX": 0.11, "PhysicalSizeY": 0.11,
                                                   "PhysicalSizeZ": 0.3, "Channel": {"Name": ["DAPI", "Cy3"]}})
    out = read(path)
    assert out["ok"], out
    assert (out["sizeZ"], out["sizeC"], out["sizeT"]) == (3, 2, 1)
    assert out["channels"] == ["DAPI", "Cy3"]
    assert out["calibration"]["x"] == pytest.approx(0.11)
    assert out["calibration"]["z"] == pytest.approx(0.3)
    expected = [digest(p, "uint16") for p in stack_planes(arr, {"T": 1, "Z": 3, "C": 2}, "ZC")]
    assert out["planes"] == expected


def test_big_endian_16_bit_reads_correct_values(tmp_path, rng):
    arr = rng.integers(0, 65535, size=(17, 23), dtype=np.uint16)
    path = tmp_path / "be.tif"
    tifffile.imwrite(path, arr, byteorder=">")
    out = read(path)
    assert out["source"]["byteOrder"] == "big-endian"
    assert out["planes"] == [digest(arr, "uint16")]


@pytest.mark.parametrize("compression", ["lzw", "zlib", "packbits"])
def test_compressed_tiffs_decode_exactly(tmp_path, rng, compression):
    pytest.importorskip("imagecodecs")
    arr = rng.integers(0, 3000, size=(40, 33), dtype=np.uint16)
    path = tmp_path / f"{compression}.tif"
    tifffile.imwrite(path, arr, compression=compression)
    out = read(path)
    assert out["ok"], out
    assert out["planes"] == [digest(arr, "uint16")]


def test_rgb_float_and_plain_multipage(tmp_path, rng):
    rgb = rng.integers(0, 255, size=(12, 14, 3), dtype=np.uint8)
    tifffile.imwrite(tmp_path / "rgb.tif", rgb, photometric="rgb")
    out = read(tmp_path / "rgb.tif")
    assert (out["sizeC"], out["channels"]) == (3, ["Red", "Green", "Blue"])
    assert out["planes"] == [digest(rgb[..., c], "uint8") for c in range(3)]

    f = rng.normal(size=(9, 11)).astype(np.float32)
    tifffile.imwrite(tmp_path / "f.tif", f)
    out = read(tmp_path / "f.tif")
    assert out["dtype"] == "float32" and out["planes"] == [digest(f, "float32")]

    pages = rng.integers(0, 255, size=(4, 10, 10), dtype=np.uint8)
    with tifffile.TiffWriter(tmp_path / "pages.tif") as tw:
        for p in pages:
            tw.write(p, metadata=None)
    out = read(tmp_path / "pages.tif")
    assert out["sizeZ"] == 4 and any("treated as Z" in n for n in out["notes"])
    assert any("No pixel size" in n for n in out["notes"])


def test_bad_inputs_are_refused_with_reasons(tmp_path, rng):
    arr = rng.integers(0, 65535, size=(64, 64), dtype=np.uint16)
    good = tmp_path / "good.tif"
    tifffile.imwrite(good, arr)
    data = good.read_bytes()
    (tmp_path / "trunc.tif").write_bytes(data[: len(data) // 3])
    out = read(tmp_path / "trunc.tif")
    assert not out["ok"] and ("corrupt" in out["error"] or "incomplete" in out["error"] or "shorter" in out["error"])
    (tmp_path / "x.png").write_bytes(b"\x89PNG\r\n\x1a\n" + b"\0" * 64)
    out = read(tmp_path / "x.png")
    assert not out["ok"] and "not a TIFF" in out["error"]


def _bg(img: np.ndarray, method: str, size: int, tmp_path: Path) -> np.ndarray:
    raw = tmp_path / f"{method}_{size}.f32"
    raw.write_bytes(img.astype("<f4").tobytes())
    run("background", str(raw), str(img.shape[1]), str(img.shape[0]), method, str(size))
    return np.frombuffer((tmp_path / f"{method}_{size}.f32.out").read_bytes(), dtype="<f4").reshape(img.shape)


def _scene(rng) -> np.ndarray:
    yy, xx = np.mgrid[0:70, 0:90]
    background = 200 + 2.0 * xx + 1.5 * yy
    spots = np.zeros_like(background)
    for _ in range(25):
        cy, cx = rng.uniform(5, 65), rng.uniform(5, 85)
        spots += 800 * np.exp(-((yy - cy) ** 2 + (xx - cx) ** 2) / (2 * 2.0 ** 2))
    return (background + spots + rng.normal(0, 5, background.shape)).astype(np.float32)


@pytest.mark.parametrize("radius", [3, 8, 15])
def test_ball_erosion_matches_skimage_rolling_ball(tmp_path, rng, radius):
    img = _scene(rng)
    ours = _bg(img, "ball_erosion", radius, tmp_path)
    np.testing.assert_allclose(ours, rolling_ball(img, radius=radius), rtol=0, atol=1e-3)


@pytest.mark.parametrize("radius", [3, 8, 15])
def test_rolling_ball_opening_matches_numpy_reference(tmp_path, rng, radius):
    img = _scene(rng)
    k = ball_kernel(radius, 2)
    diff = (k[radius, radius] - k).astype(np.float64)
    ero = rolling_ball(img, radius=radius).astype(np.float64)  # erosion step, verified above
    pad = np.pad(ero, radius, constant_values=-np.inf)
    ref = np.full(img.shape, -np.inf)
    for i in range(2 * radius + 1):
        for j in range(2 * radius + 1):
            if np.isfinite(diff[i, j]):
                ref = np.maximum(ref, pad[i:i + img.shape[0], j:j + img.shape[1]] - diff[i, j])
    ours = _bg(img, "rolling_ball", radius, tmp_path)
    np.testing.assert_allclose(ours, ref, rtol=0, atol=1e-2)
    assert np.all(ours <= img + 1e-3), "an opening never rises above the image"


@pytest.mark.parametrize("window", [3, 9, 21])
def test_square_opening_matches_scipy(tmp_path, rng, window):
    img = _scene(rng)
    ours = _bg(img, "square_opening", window, tmp_path)
    np.testing.assert_allclose(ours, ndimage.grey_opening(img, size=(window, window), mode="reflect"), rtol=0, atol=1e-3)


@pytest.mark.parametrize("sigma", [3, 12, 40])
def test_gaussian_background_matches_scipy(tmp_path, rng, sigma):
    img = _scene(rng)
    ours = _bg(img, "gaussian", sigma, tmp_path)
    ref = ndimage.gaussian_filter(img.astype(np.float64), sigma, mode="reflect", truncate=4.0)
    np.testing.assert_allclose(ours, ref, rtol=1e-5, atol=1e-3)


def test_background_subtraction_recovers_spots_on_a_ramp(tmp_path, rng):
    img = _scene(rng)
    bg = _bg(img, "rolling_ball", 10, tmp_path)
    yy, xx = np.mgrid[0:70, 0:90]
    true_bg = 200 + 2.0 * xx + 1.5 * yy
    interior = (slice(12, 58), slice(12, 78))
    # Away from the border the estimate follows the ramp to within the noise floor.
    assert np.median(np.abs(bg[interior] - true_bg[interior])) < 25


@pytest.mark.parametrize("method", ["max", "min", "mean", "sum"])
def test_z_projections_match_numpy(tmp_path, rng, method):
    arr = rng.integers(0, 4000, size=(5, 2, 13, 17), dtype=np.uint16)  # Z C Y X
    path = tmp_path / "z.tif"
    tifffile.imwrite(path, arr, imagej=True, metadata={"axes": "ZCYX"})
    out = json.loads(run("project", str(path), method, "1", "3"))
    sub = arr[1:4].astype(np.float64)
    ref = {"max": sub.max(0), "min": sub.min(0), "mean": sub.mean(0), "sum": sub.sum(0)}[method]
    assert out["sizeZ"] == 1 and out["sizeC"] == 2
    assert out["dtype"] == ("uint16" if method in ("max", "min") else "float32")
    for c in range(2):
        assert out["sums"][c] == pytest.approx(ref[c].sum(), rel=1e-5)
    if method in ("max", "min"):
        assert out["planes"] == [digest(ref[c].astype(np.uint16), "uint16") for c in range(2)]
    assert out["history"][-1] == "z_projection"


def test_written_tiff_reopens_in_tifffile_with_axes_and_calibration(tmp_path, rng):
    arr = rng.integers(0, 65535, size=(2, 3, 2, 21, 19), dtype=np.uint16)  # T Z C Y X
    src = tmp_path / "src.tif"
    tifffile.imwrite(src, arr, imagej=True, resolution=(1 / 0.2, 1 / 0.2), metadata={"axes": "TZCYX", "spacing": 0.4, "unit": "um"})
    dst = tmp_path / "exported.tif"
    run("roundtrip", str(src), str(dst))
    with tifffile.TiffFile(dst) as tf:
        assert tf.is_imagej
        back = tf.asarray()
        assert tf.imagej_metadata["channels"] == 2 and tf.imagej_metadata["slices"] == 3 and tf.imagej_metadata["frames"] == 2
        assert tf.imagej_metadata["spacing"] == pytest.approx(0.4)
        xres = tf.pages[0].tags["XResolution"].value
        assert xres[1] / xres[0] == pytest.approx(0.2, rel=1e-5)
    np.testing.assert_array_equal(back.reshape(arr.shape), arr)
    assert hashlib.sha256(src.read_bytes()).hexdigest() == read(src)["source"]["sha256"]


# ---------- foci building blocks ----------

def _raw(tmp_path: Path, name: str, arr: np.ndarray, dtype: str) -> Path:
    p = tmp_path / name
    p.write_bytes(np.ascontiguousarray(arr).astype(dtype).tobytes())
    return p


@pytest.mark.parametrize("sigma", [0.8, 1.5, 3.0])
def test_gaussian_laplace_and_filter_match_scipy(tmp_path, rng, sigma):
    img = _scene(rng)
    for kind, ref in (("laplace", ndimage.gaussian_laplace), ("gaussian", ndimage.gaussian_filter)):
        p = _raw(tmp_path, f"{kind}{sigma}.f32", img, "<f4")
        run("filter", str(p), str(img.shape[1]), str(img.shape[0]), kind, str(sigma))
        ours = np.frombuffer(Path(str(p) + ".out").read_bytes(), dtype="<f8").reshape(img.shape)
        expected = ref(img.astype(np.float64), sigma, mode="reflect")
        np.testing.assert_allclose(ours, expected, rtol=1e-6, atol=1e-6 * np.abs(expected).max())


def test_connected_components_match_scipy_label(tmp_path, rng):
    mask = (ndimage.gaussian_filter(rng.random((80, 97)), 2) > 0.52).astype(np.uint8)
    p = _raw(tmp_path, "mask.u8", mask, "u1")
    count = json.loads(run("label", str(p), str(mask.shape[1]), str(mask.shape[0])))["count"]
    ours = np.frombuffer(Path(str(p) + ".out").read_bytes(), dtype="<i4").reshape(mask.shape)
    ref, n = ndimage.label(mask, structure=np.ones((3, 3)))
    assert count == n
    np.testing.assert_array_equal(ours, ref)


def test_otsu_matches_skimage_within_one_bin(tmp_path, rng):
    from skimage.filters import threshold_otsu
    img = np.concatenate([rng.normal(100, 10, 5000), rng.normal(400, 30, 3000)]).astype(np.float32)
    p = _raw(tmp_path, "otsu.f32", img, "<f4")
    ours = json.loads(run("otsu", str(p)))["threshold"]
    bin_width = (img.max() - img.min()) / 256
    assert abs(ours - threshold_otsu(img, nbins=256)) <= 1.5 * bin_width


# ---------- 3-D filter and watershed ----------

@pytest.mark.parametrize("sxy,sz", [(1.2, 0.9), (2.0, 1.5)])
def test_log3d_matches_scipy(tmp_path, rng, sxy, sz):
    vol = rng.normal(100, 10, (7, 20, 24)).astype(np.float32)
    vol[3, 10, 12] += 500
    raw = tmp_path / "vol.f32"
    raw.write_bytes(vol.astype("<f4").tobytes())
    run("log3d", str(raw), "24", "20", "7", str(sxy), str(sz))
    ours = np.frombuffer((tmp_path / "vol.f32.out").read_bytes(), dtype="<f8").reshape(vol.shape)
    v = vol.astype(np.float64)
    g = lambda order: ndimage.gaussian_filter(v, (sz, sxy, sxy), order=order, mode="reflect", truncate=4.0)  # noqa: E731
    ref = -(sxy**2 * g((0, 0, 2)) + sxy**2 * g((0, 2, 0)) + sz**2 * g((2, 0, 0)))
    np.testing.assert_allclose(ours, ref, rtol=1e-6, atol=1e-6)


def test_watershed_matches_skimage(tmp_path, rng):
    from skimage.segmentation import watershed as sk_watershed

    yy, xx = np.mgrid[0:60, 0:80]
    img = sum(np.exp(-((yy - cy) ** 2 + (xx - cx) ** 2) / (2 * 7.0**2)) for cy, cx in [(30, 25), (30, 41), (20, 60)])
    img = img + rng.normal(0, 1e-4, img.shape)  # breaks exact ties so both orders agree
    mask = (img > 0.2).astype(np.uint8)
    markers = np.zeros(img.shape, np.int32)
    for k, (cy, cx) in enumerate([(30, 25), (30, 41), (20, 60)], 1):
        markers[cy, cx] = k
    elev = (-img).astype("<f8")
    (tmp_path / "e.f64").write_bytes(elev.tobytes())
    (tmp_path / "m.i32").write_bytes(markers.astype("<i4").tobytes())
    (tmp_path / "k.u8").write_bytes(mask.tobytes())
    run("watershed", str(tmp_path / "e.f64"), str(tmp_path / "m.i32"), str(tmp_path / "k.u8"), "80", "60")
    ours = np.frombuffer((tmp_path / "e.f64.out").read_bytes(), dtype="<i4").reshape(img.shape)
    ref = sk_watershed(-img, markers, mask=mask.astype(bool), connectivity=2)
    agree = (ours == ref).mean()
    assert agree > 0.999, f"agreement {agree:.5f}"
    assert set(np.unique(ours)) == {0, 1, 2, 3}


# ---------- morphology ----------

def _shapes():
    """Label image with ellipses at several angles, a rectangle, a ring segment and a lobed blob."""
    from skimage.draw import ellipse, rectangle

    img = np.zeros((160, 220), np.int32)
    k = 0
    for cy, cx, ry, rx, rot in [(30, 30, 12, 20, 0.3), (30, 90, 18, 9, -0.9), (30, 160, 15, 15, 0), (100, 40, 8, 25, 1.2)]:
        k += 1
        rr, cc = ellipse(cy, cx, ry, rx, img.shape, rotation=rot)
        img[rr, cc] = k
    k += 1
    rr, cc = rectangle((80, 100), (110, 140), shape=img.shape)
    img[rr, cc] = k
    yy, xx = np.mgrid[0:160, 0:220]
    k += 1
    lobed = ((yy - 120) ** 2 + (xx - 185) ** 2 < 20**2) & ~(((yy - 120) ** 2 + (xx - 205) ** 2) < 9**2)
    img[lobed] = k
    k += 1
    img[(np.abs(yy - 140) < 6) & (np.abs(xx - 60) < 30) | (np.abs(xx - 60) < 6) & (np.abs(yy - 140) < 15)] = k  # a cross
    return img, k


def test_shape_measurements_match_skimage(tmp_path):
    from skimage.measure import perimeter, regionprops

    img, n = _shapes()
    path = tmp_path / "labels.i32"
    path.write_bytes(img.astype("<i4").tobytes())
    rows = {r["object_id"]: r for r in json.loads(run("measure", str(path), "220", "160", str(n)))}
    for p in regionprops(img):
        r = rows[p.label]
        assert r["area_px"] == p.area
        assert r["centroid_y"] == pytest.approx(p.centroid[0], abs=1e-3) and r["centroid_x"] == pytest.approx(p.centroid[1], abs=1e-3)
        assert r["perimeter_px"] == pytest.approx(perimeter(img == p.label, 4), abs=1e-3)
        assert r["major_axis_length_px"] == pytest.approx(p.axis_major_length, rel=1e-4)
        assert r["minor_axis_length_px"] == pytest.approx(p.axis_minor_length, rel=1e-4)
        assert r["eccentricity"] == pytest.approx(p.eccentricity, abs=1e-4)
        assert r["extent"] == pytest.approx(p.extent, abs=1e-4)
        assert r["equivalent_diameter_px"] == pytest.approx(p.equivalent_diameter_area, abs=1e-3)
        # Convex hull pixel counts can differ by a few pixels on the hull edge.
        assert r["solidity"] == pytest.approx(p.solidity, abs=0.005), (p.label, r["solidity"], p.solidity)


def test_distance_transform_matches_scipy(tmp_path, rng):
    mask = (ndimage.gaussian_filter(rng.random((70, 90)), 3) > 0.5).astype(np.uint8)
    path = tmp_path / "m.u8"
    path.write_bytes(mask.tobytes())
    run("edt", str(path), "90", "70")
    ours = np.frombuffer((tmp_path / "m.u8.out").read_bytes(), dtype="<f8").reshape(mask.shape)
    np.testing.assert_allclose(ours, ndimage.distance_transform_edt(mask), atol=1e-9)


# ---------- chromatin texture and group statistics ----------

def test_glcm_matches_skimage(tmp_path, rng):
    from skimage.feature import graycomatrix, graycoprops

    img = (ndimage.gaussian_filter(rng.random((40, 50)), 1.5) * 1000)
    q = np.clip(np.floor((img - img.min()) / (np.ptp(img) + 1e-12) * 32), 0, 31).astype(np.uint8)
    path = tmp_path / "q.u8"; path.write_bytes(q.tobytes())
    ours = json.loads(run("glcm", str(path), "50", "40", "32"))
    P = graycomatrix(q, [1], [0, np.pi / 4, np.pi / 2, 3 * np.pi / 4], levels=32, symmetric=True, normed=True)
    for prop in ["contrast", "dissimilarity", "homogeneity", "energy", "correlation", "ASM"]:
        assert ours[prop] == pytest.approx(graycoprops(P, prop).mean(), rel=1e-6), prop
    ent = np.mean([-(p[p > 0] * np.log2(p[p > 0])).sum() for p in [P[:, :, 0, a] for a in range(4)]])
    assert ours["entropy"] == pytest.approx(ent, rel=1e-6)


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_group_statistics_match_scipy(seed):
    from scipy import special, stats as st

    r = np.random.default_rng(seed)
    a = list(np.round(r.normal(10, 2, 6), 3)); b = list(np.round(r.normal(12, 3, 9), 3))
    b[0] = a[0]  # a tie across groups
    out = json.loads(run("stats", json.dumps({"a": a, "b": b})))
    w = st.ttest_ind(a, b, equal_var=False)
    assert out["welch"]["t"] == pytest.approx(w.statistic, rel=1e-9)
    assert out["welch"]["p"] == pytest.approx(w.pvalue, rel=1e-6)
    m = st.mannwhitneyu(a, b, alternative="two-sided", method="asymptotic", use_continuity=True)
    assert out["mw"]["U"] == pytest.approx(m.statistic)
    assert out["mw"]["p"] == pytest.approx(m.pvalue, rel=1e-5)
    assert out["ibeta"] == pytest.approx(special.betainc(2.5, 3.5, 0.4), rel=1e-10)
    sp = np.sqrt(((len(a) - 1) * np.var(a, ddof=1) + (len(b) - 1) * np.var(b, ddof=1)) / (len(a) + len(b) - 2))
    assert out["g"] == pytest.approx((np.mean(a) - np.mean(b)) / sp * (1 - 3 / (4 * (len(a) + len(b)) - 9)), rel=1e-9)


# ---------- GIF export ----------

@pytest.mark.parametrize("kind,w,h,n", [("grad", 64, 40, 5), ("noise", 120, 90, 3), ("noise", 400, 300, 2)])
def test_gif_decodes_exactly(tmp_path, kind, w, h, n):
    """Frames with at most 200 colours on the 5-bit grid must decode to the same pixels.
    Random noise fills the LZW dictionary and forces resets."""
    from PIL import Image

    out = tmp_path / "t.gif"
    done = subprocess.run([NODE, "--import", (ROOT / "tests" / "js" / "register.mjs").as_uri(), str(ROOT / "tests" / "js" / "gif_cli.mjs"), str(out), str(w), str(h), str(n), kind], capture_output=True, text=True, encoding="utf-8", timeout=300)
    assert done.returncode == 0, done.stderr
    expected = np.frombuffer((tmp_path / "t.gif.rgb").read_bytes(), np.uint8).reshape(n, h, w, 3)
    im = Image.open(out)
    assert im.n_frames == n and im.info.get("loop") == 0 and im.info.get("duration") == 40
    for f in range(n):
        im.seek(f)
        np.testing.assert_array_equal(np.asarray(im.convert("RGB")), expected[f])


def test_frame_interval_is_read_from_imagej_and_ome(tmp_path, rng):
    arr = rng.integers(0, 1000, size=(4, 16, 16), dtype=np.uint16)
    p1 = tmp_path / "ij.tif"
    tifffile.imwrite(p1, arr, imagej=True, resolution=(10, 10), metadata={"axes": "TYX", "finterval": 2.5, "unit": "um"})
    assert read(p1)["calibration"]["t"] == pytest.approx(2.5)
    p2 = tmp_path / "ome.ome.tif"
    tifffile.imwrite(p2, arr, ome=True, metadata={"axes": "TYX", "PhysicalSizeX": 0.1, "PhysicalSizeY": 0.1, "TimeIncrement": 500, "TimeIncrementUnit": "ms"})
    assert read(p2)["calibration"]["t"] == pytest.approx(0.5)
    p3 = tmp_path / "plain.tif"
    tifffile.imwrite(p3, arr, photometric="minisblack")
    cal = read(p3)["calibration"]
    assert cal is None or cal.get("t") is None, "no frame interval is invented when the file has none"
