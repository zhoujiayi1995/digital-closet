from __future__ import annotations

import io
import re

import numpy as np
from PIL import Image, ImageOps

try:
    from pillow_heif import register_heif_opener

    register_heif_opener()
except Exception:
    pass

VISUAL_HASH_VERSION = "v1"
MAX_DHASH_DISTANCE = 4
MAX_PHASH_DISTANCE = 4
MAX_RGB_GRID_MAD = 1.0
MAX_RGB_GRID_DIFF = 2
MAX_ASPECT_RATIO_DIFF = 1.15

_VISUAL_HASH_RE = re.compile(r"^v1:([0-9a-f]{16}):([0-9a-f]{16}):([0-9a-f]{27})$")


def _build_dct_matrix(n: int = 32, k: int = 8) -> np.ndarray:
    """Precompute the orthonormal k x n 1D DCT-II basis matrix."""
    x = np.arange(n, dtype=np.float32)
    mat = np.zeros((k, n), dtype=np.float32)
    for u in range(k):
        scale = np.sqrt(1.0 / n) if u == 0 else np.sqrt(2.0 / n)
        mat[u] = scale * np.cos((np.pi * (2.0 * x + 1.0) * u) / (2.0 * n))
    return mat


_DCT_MATRIX = _build_dct_matrix(32, 8)


def _to_rgb(img: Image.Image) -> Image.Image:
    if img.mode == "RGBA":
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.getchannel("A"))
        return bg
    if img.mode in ("LA", "PA"):
        rgba = img.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.getchannel("A"))
        return bg
    if img.mode != "RGB":
        return img.convert("RGB")
    return img


def _bits_to_hex16(bits: np.ndarray) -> str:
    value = 0
    for bit in bits.tolist():
        value = (value << 1) | (1 if bit else 0)
    return f"{value:016x}"


def compute_visual_hash(image_bytes: bytes) -> tuple[str, int, int]:
    """Compute a deterministic visual fingerprint plus oriented image dimensions."""
    img = Image.open(io.BytesIO(image_bytes))
    img = ImageOps.exif_transpose(img)
    width, height = img.size
    rgb = _to_rgb(img)

    # 1. 64-bit horizontal dHash on 9x8 grayscale
    gray_dhash = rgb.convert("L").resize((9, 8), Image.Resampling.LANCZOS)
    arr_dhash = np.asarray(gray_dhash, dtype=np.int16)
    d_bits = (arr_dhash[:, :-1] > arr_dhash[:, 1:]).reshape(-1)
    dhash_hex = _bits_to_hex16(d_bits)

    # 2. 64-bit 2D DCT pHash on 32x32 grayscale (low 8x8 frequencies, excluding DC bit 0)
    gray_phash = rgb.convert("L").resize((32, 32), Image.Resampling.LANCZOS)
    arr_phash = np.asarray(gray_phash, dtype=np.float32)
    dct = _DCT_MATRIX @ arr_phash @ _DCT_MATRIX.T
    low = dct[:8, :8].reshape(-1)
    ac_median = float(np.median(low[1:]))
    p_bits = np.zeros(64, dtype=bool)
    p_bits[1:] = low[1:] > ac_median
    phash_hex = _bits_to_hex16(p_bits)

    # 3. 3x3 quantized RGB grid (4-bit per channel => 27 nibbles / 27 hex chars)
    grid = rgb.resize((3, 3), Image.Resampling.LANCZOS)
    arr_grid = np.asarray(grid, dtype=np.uint8).reshape(-1)
    rgb_hex = "".join(f"{int(v) >> 4:x}" for v in arr_grid.tolist())

    return f"{VISUAL_HASH_VERSION}:{dhash_hex}:{phash_hex}:{rgb_hex}", width, height


def parse_visual_hash(value: str | None) -> tuple[str, str, str] | None:
    if not value or not isinstance(value, str):
        return None
    match = _VISUAL_HASH_RE.match(value)
    if not match:
        return None
    return match.group(1), match.group(2), match.group(3)


def hamming_distance_hex(a: str, b: str) -> int:
    return (int(a, 16) ^ int(b, 16)).bit_count()


def rgb_grid_distance(a: str, b: str) -> tuple[float, int]:
    diffs = [abs(int(ca, 16) - int(cb, 16)) for ca, cb in zip(a, b, strict=True)]
    return sum(diffs) / len(diffs), max(diffs)


def aspect_ratio_compatible(
    w1: int | None,
    h1: int | None,
    w2: int | None,
    h2: int | None,
    max_ratio: float = MAX_ASPECT_RATIO_DIFF,
) -> bool:
    if not w1 or not h1 or not w2 or not h2 or w1 <= 0 or h1 <= 0 or w2 <= 0 or h2 <= 0:
        return True
    ar1 = w1 / h1
    ar2 = w2 / h2
    return max(ar1 / ar2, ar2 / ar1) <= max_ratio


def match_visual_hash(
    hash_a: str | None,
    hash_b: str | None,
    *,
    dims_a: tuple[int | None, int | None] | None = None,
    dims_b: tuple[int | None, int | None] | None = None,
) -> int | None:
    """Return combined Hamming score when two visual hashes match strictly, else None."""
    parsed_a = parse_visual_hash(hash_a)
    parsed_b = parse_visual_hash(hash_b)
    if not parsed_a or not parsed_b:
        return None
    if dims_a and dims_b and not aspect_ratio_compatible(dims_a[0], dims_a[1], dims_b[0], dims_b[1]):
        return None
    d_a, p_a, rgb_a = parsed_a
    d_b, p_b, rgb_b = parsed_b
    d_dist = hamming_distance_hex(d_a, d_b)
    if d_dist > MAX_DHASH_DISTANCE:
        return None
    p_dist = hamming_distance_hex(p_a, p_b)
    if p_dist > MAX_PHASH_DISTANCE:
        return None
    rgb_mad, rgb_max = rgb_grid_distance(rgb_a, rgb_b)
    if rgb_mad > MAX_RGB_GRID_MAD or rgb_max > MAX_RGB_GRID_DIFF:
        return None
    return d_dist + p_dist
