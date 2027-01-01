from __future__ import annotations

import hashlib
import io
from collections import Counter
from datetime import date
from pathlib import Path
from uuid import UUID

from PIL import Image, ImageFilter, ImageOps, UnidentifiedImageError

from app.config import Settings
from app.core.errors import ValidationFailed
from app.core.security import sign_image_url
from app.domain.colors import nearest_color_key
from app.domain.image_fingerprint import compute_visual_hash
from app.domain.enums import (
    CANVAS_BACKGROUNDS,
    is_dark_canvas_background,
    resolve_canvas_background,
    sync_canvas_background_tone,
)
from app.models.item import ImageAsset, Item
from app.models.outfit import Outfit
from app.providers.storage.base import StorageProvider

try:
    from pillow_heif import register_heif_opener

    register_heif_opener()
except Exception:
    pass


class ImageService:
    def __init__(self, settings: Settings, storage: StorageProvider) -> None:
        self.settings = settings
        self.storage = storage

    def prepare_upload(self, data: bytes) -> tuple[bytes, str, int, int]:
        try:
            img = Image.open(io.BytesIO(data))
            img = ImageOps.exif_transpose(img)
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGB")
            max_dim = self.settings.UPLOAD_MAX_DIMENSION
            if max(img.size) > max_dim:
                img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            save_mode = img.convert("RGB")
            save_mode.save(out, format="JPEG", quality=85, optimize=True)
            payload = out.getvalue()
            return payload, "image/jpeg", save_mode.width, save_mode.height
        except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as exc:
            raise ValidationFailed("图片格式无效，请上传 JPG、PNG、WebP 或 HEIC 格式照片") from exc

    def prepare_vision_jpeg(self, data: bytes, max_dim: int = 600, quality: int = 80) -> bytes:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img).convert("RGB")
        if max(img.size) > max_dim:
            img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=quality, optimize=True)
        return buf.getvalue()

    async def delete_asset_files(self, asset: ImageAsset) -> bool:
        keys: list[str] = []
        if asset.storage_key:
            keys.append(asset.storage_key)
        for info in (asset.variants or {}).values():
            if isinstance(info, dict) and info.get("key"):
                keys.append(str(info["key"]))
        removed = True
        for key in dict.fromkeys(keys):
            try:
                await self.storage.delete(key)
            except Exception:
                removed = False
        return removed

    async def store_original(self, user_id: UUID, image_id: UUID, data: bytes, mime: str, w: int, h: int) -> str:
        year = date.today().strftime("%Y")
        month = date.today().strftime("%m")
        key = f"{user_id}/{year}/{month}/{image_id}_original.jpg"
        await self.storage.put(key, data, mime)
        return key

    async def generate_variants(
        self,
        user_id: UUID,
        image_id: UUID,
        png_bytes: bytes,
        *,
        sizes: list[int] | tuple[int, ...] | None = None,
        variants: dict | None = None,
        key_suffix: str = "",
    ) -> dict:
        img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
        # Callers staging a batch need the keys even if a later write fails.
        if variants is None:
            variants = {}
        year = date.today().strftime("%Y")
        month = date.today().strftime("%m")
        target_sizes = list(sizes) if sizes is not None else self.settings.image_size_list
        suffix = f"_{key_suffix}" if key_suffix else ""
        for size in target_sizes:
            cloned = img.copy()
            cloned.thumbnail((size, size), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            quality = self.settings.IMAGE_WEBP_QUALITY_LARGE if size >= 1200 else self.settings.IMAGE_WEBP_QUALITY
            cloned.save(buf, format="WEBP", quality=quality, method=4)
            payload = buf.getvalue()
            key = f"{user_id}/{year}/{month}/{image_id}_{size}{suffix}.webp"
            variants[f"{size}{suffix}"] = {"key": key, "w": cloned.width, "h": cloned.height, "size": len(payload)}
            await self.storage.put(key, payload, "image/webp")
        return variants

    def crop_and_pad(self, png_bytes: bytes, pad_ratio: float = 0.04) -> bytes:
        data, _, _ = self.crop_and_pad_with_size(png_bytes, pad_ratio=pad_ratio)
        return data

    def crop_and_pad_with_size(self, png_bytes: bytes, pad_ratio: float = 0.04) -> tuple[bytes, int, int]:
        img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
        alpha = img.getchannel("A")
        bbox = alpha.getbbox()
        if bbox:
            img = img.crop(bbox)
        pad_x = max(1, int(img.width * pad_ratio))
        pad_y = max(1, int(img.height * pad_ratio))
        canvas = Image.new("RGBA", (img.width + pad_x * 2, img.height + pad_y * 2), (0, 0, 0, 0))
        canvas.paste(img, (pad_x, pad_y), img)
        buf = io.BytesIO()
        canvas.save(buf, format="PNG")
        return buf.getvalue(), canvas.width, canvas.height

    def strip_solid_background_fallback(self, png_bytes: bytes, tolerance: float = 28.0) -> bytes:
        """Fallback matte removal when an image-gen relay returns an opaque solid backdrop instead of RGBA."""
        import numpy as np

        img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
        arr = np.array(img, dtype=np.uint8)
        h, w, _ = arr.shape
        if h < 4 or w < 4:
            return png_bytes

        # Sample border strips to estimate the solid backdrop color
        border_pixels = np.concatenate(
            [
                arr[0, :, :3],
                arr[h - 1, :, :3],
                arr[:, 0, :3],
                arr[:, w - 1, :3],
            ],
            axis=0,
        )
        bg_rgb = np.median(border_pixels, axis=0).astype(np.float32)

        # Ensure borders are reasonably uniform so we don't destroy real photo backgrounds
        border_dist = np.linalg.norm(border_pixels.astype(np.float32) - bg_rgb, axis=1)
        if float(np.mean(border_dist <= tolerance * 1.5)) < 0.6:
            return png_bytes

        rgb = arr[:, :, :3].astype(np.float32)
        dist = np.linalg.norm(rgb - bg_rgb, axis=2)
        bg_candidate = dist <= tolerance

        # Keep only background pixels connected to image borders (protects white details inside garments)
        bg_mask = _border_connected_mask(bg_candidate)
        if not np.any(bg_mask):
            return png_bytes

        out = arr.copy()
        out[bg_mask, 3] = 0

        # Soft 1px edge feathering on foreground pixels touching removed background
        padded = np.pad(bg_mask, 1, mode="constant", constant_values=False)
        touches_bg = (
            padded[:-2, 1:-1] | padded[2:, 1:-1] | padded[1:-1, :-2] | padded[1:-1, 2:]
        ) & (~bg_mask)
        feather = touches_bg & (dist <= tolerance * 1.8)
        if np.any(feather):
            ramp = np.clip((dist[feather] - tolerance) / max(tolerance * 0.8, 1.0), 0.0, 1.0)
            out[feather, 3] = (out[feather, 3].astype(np.float32) * ramp).astype(np.uint8)

        buf = io.BytesIO()
        Image.fromarray(out, mode="RGBA").save(buf, format="PNG")
        return buf.getvalue()

    def extract_colors(self, png_bytes: bytes) -> tuple[str | None, str | None]:
        import numpy as np

        img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
        # Respect true cutouts. Estimate a connected backdrop only for opaque photos,
        # before display padding is added and without modifying any stored image.
        opaque = img.getchannel("A").getextrema()[0] == 255
        img.thumbnail((200, 200))
        if opaque:
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            cleaned = self.strip_solid_background_fallback(buf.getvalue(), tolerance=18)
            img = Image.open(io.BytesIO(cleaned)).convert("RGBA")
            if img.getchannel("A").histogram()[0] > img.width * img.height * 0.95:
                return None, None
        rgba = np.asarray(img)
        pixels = rgba[rgba[:, :, 3] >= 128, :3]
        if len(pixels) < 20:
            return None, None
        try:
            from sklearn.cluster import KMeans

            sample = pixels
            if len(sample) > 4000:
                idx = np.random.default_rng(0).choice(len(sample), 4000, replace=False)
                sample = sample[idx]
            n = min(3, len(np.unique(sample, axis=0)))
            if n == 1:
                return nearest_color_key(*sample[0]), None
            km = KMeans(n_clusters=n, n_init=4, random_state=0)
            labels = km.fit_predict(sample)
            counts = Counter(labels.tolist())
            ordered = [c for c, _ in counts.most_common()]
            centers = km.cluster_centers_.astype(int)
            total = sum(counts.values())
            primary = nearest_color_key(*centers[ordered[0]])
            secondary = None
            if len(ordered) > 1 and counts[ordered[1]] / total > 0.15:
                secondary = nearest_color_key(*centers[ordered[1]])
                if primary == secondary:
                    secondary = None
            return primary, secondary
        except Exception:
            avg = pixels.mean(axis=0).astype(int)
            return nearest_color_key(*avg), None

    def checksum(self, data: bytes) -> str:
        return hashlib.sha256(data).hexdigest()

    def visual_hash(self, data: bytes) -> tuple[str, int, int]:
        try:
            return compute_visual_hash(data)
        except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as exc:
            raise ValidationFailed("图片格式无效，请上传 JPG、PNG、WebP 或 HEIC 格式照片") from exc

    async def read_bytes_for_visual_hash(self, asset: ImageAsset) -> bytes | None:
        if self.storage is None:
            return None
        keys: list[str] = []
        variants = asset.variants if isinstance(asset.variants, dict) else {}
        thumb = variants.get("200")
        if isinstance(thumb, dict) and thumb.get("key"):
            keys.append(str(thumb["key"]))
        if asset.storage_key:
            keys.append(asset.storage_key)
        for key in dict.fromkeys(keys):
            try:
                return await self.storage.get(key)
            except Exception:
                continue
        return None

    def signed_urls(self, asset: ImageAsset | None, user_id: UUID) -> dict | None:
        if not asset:
            return None
        return {
            "icon": sign_image_url(self.settings, asset.id, "100", user_id),
            "thumb": sign_image_url(self.settings, asset.id, "200", user_id),
            "medium": sign_image_url(self.settings, asset.id, "600", user_id),
            "large": sign_image_url(self.settings, asset.id, "1200", user_id),
        }

    def original_url(self, asset: ImageAsset | None, user_id: UUID) -> str | None:
        if not asset:
            return None
        return sign_image_url(self.settings, asset.id, "original", user_id)

    async def render_outfit_cover(
        self,
        outfit: Outfit,
        items_by_id: dict[UUID, Item],
        images: dict[UUID, bytes],
        *,
        background_key: str | None = None,
    ) -> bytes:
        resolved_bg = resolve_canvas_background(background_key or outfit.canvas_background)
        dark_bg = is_dark_canvas_background(resolved_bg)
        canvas = _load_studio_backdrop(resolved_bg)
        layers = sorted(outfit.layers, key=lambda l: l.z_index)
        for layer in layers:
            raw = images.get(layer.item_id)
            if not raw:
                continue
            piece = Image.open(io.BytesIO(raw)).convert("RGBA")
            w, h = int(layer.width), int(layer.height)
            if w < 1 or h < 1:
                continue
            # Preserve exact garment aspect ratio inside the layer box (never stretch)
            piece = ImageOps.contain(piece, (w, h), Image.Resampling.LANCZOS)
            if layer.flip_h:
                piece = ImageOps.mirror(piece)
            rot = float(layer.rotation or 0)
            if rot:
                piece = piece.rotate(-rot, expand=True, resample=Image.Resampling.BICUBIC)
            cx, cy = int(layer.pos_x), int(layer.pos_y)
            x = cx - piece.width // 2
            y = cy - piece.height // 2
            _composite_with_studio_shadow(canvas, piece, x, y, dark_bg=dark_bg)
        buf = io.BytesIO()
        canvas.convert("RGB").save(buf, format="WEBP", quality=88, method=4)
        return buf.getvalue()

    async def store_outfit_cover_variants(
        self,
        user_id: UUID,
        cover_id: UUID,
        outfit: Outfit,
        items_by_id: dict[UUID, Item],
        images: dict[UUID, bytes],
    ) -> tuple[str, int, dict]:
        """Render and store both dark and light theme backdrop variants for an outfit collage cover."""
        primary_tone = "dark" if is_dark_canvas_background(outfit.canvas_background) else "light"
        other_tone = "light" if primary_tone == "dark" else "dark"
        primary_bg = sync_canvas_background_tone(outfit.canvas_background, primary_tone)
        other_bg = sync_canvas_background_tone(outfit.canvas_background, other_tone)

        primary_bytes = await self.render_outfit_cover(outfit, items_by_id, images, background_key=primary_bg)
        other_bytes = await self.render_outfit_cover(outfit, items_by_id, images, background_key=other_bg)

        storage_key = f"{user_id}/covers/{cover_id}.webp"
        await self.storage.put(storage_key, primary_bytes, "image/webp")

        variants: dict = {}
        await self.generate_variants(user_id, cover_id, primary_bytes, variants=variants)
        for size in self.settings.image_size_list:
            size_key = str(size)
            if size_key in variants:
                variants[f"{size_key}_{primary_tone}"] = dict(variants[size_key])
        await self.generate_variants(user_id, cover_id, other_bytes, variants=variants, key_suffix=other_tone)
        return storage_key, len(primary_bytes), variants

    def composite_white_jpeg(self, png_bytes: bytes, size: int = 600) -> bytes:
        img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
        img.thumbnail((size, size), Image.Resampling.LANCZOS)
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[-1])
        buf = io.BytesIO()
        bg.save(buf, format="JPEG", quality=85)
        return buf.getvalue()


BACKDROPS_DIR = Path(__file__).resolve().parent.parent / "assets" / "backdrops"


def _load_studio_backdrop(bg_key: str | None) -> Image.Image:
    """Load a curated 1080x1440 studio backdrop image, resolving legacy keys with a tone-aware fallback."""
    key = resolve_canvas_background(bg_key)
    path = BACKDROPS_DIR / f"{key}.webp"
    if path.is_file():
        with Image.open(path) as im:
            return ImageOps.fit(im.convert("RGBA"), (1080, 1440), Image.Resampling.LANCZOS)
    # Procedural soft-lit studio vignette fallback
    hex_color = CANVAS_BACKGROUNDS[key][1].lstrip("#")
    r, g, b = int(hex_color[0:2], 16), int(hex_color[2:4], 16), int(hex_color[4:6], 16)
    dark_bg = is_dark_canvas_background(key)
    import numpy as np

    h, w = 1440, 1080
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xx / w) - (0.50 if dark_bg else 0.40)
    ny = (yy / h) - (0.42 if dark_bg else 0.30)
    dist = np.sqrt(nx * nx + ny * ny)
    factor = (
        np.clip(1.32 - dist * 0.55, 0.72, 1.32)
        if dark_bg
        else np.clip(1.04 - dist * 0.12, 0.88, 1.04)
    )
    arr = np.empty((h, w, 4), dtype=np.uint8)
    arr[:, :, 0] = np.clip(r * factor, 0, 255).astype(np.uint8)
    arr[:, :, 1] = np.clip(g * factor, 0, 255).astype(np.uint8)
    arr[:, :, 2] = np.clip(b * factor, 0, 255).astype(np.uint8)
    arr[:, :, 3] = 255
    return Image.fromarray(arr, mode="RGBA")


def _composite_with_studio_shadow(
    canvas: Image.Image,
    piece: Image.Image,
    x: int,
    y: int,
    *,
    dark_bg: bool = False,
) -> None:
    """Composite a cutout RGBA garment onto the RGBA canvas with tone-calibrated studio shadows."""
    margin = 64
    alpha = piece.getchannel("A")
    padded = Image.new("L", (piece.width + margin * 2, piece.height + margin * 2), 0)
    padded.paste(alpha, (margin, margin))

    if dark_bg:
        # Layer 1: deep soft ambient shadow grounded on dark studio floor
        wide_alpha = padded.filter(ImageFilter.GaussianBlur(radius=24)).point(lambda v: int(v * 0.42))
        wide_shadow = Image.new("RGBA", padded.size, (0, 0, 0, 0))
        wide_shadow.putalpha(wide_alpha)
        _alpha_paste(canvas, wide_shadow, x - margin + 6, y - margin + 18)

        # Layer 2: tight contact shadow directly under fabric edge
        tight_alpha = padded.filter(ImageFilter.GaussianBlur(radius=7)).point(lambda v: int(v * 0.48))
        tight_shadow = Image.new("RGBA", padded.size, (0, 0, 0, 0))
        tight_shadow.putalpha(tight_alpha)
        _alpha_paste(canvas, tight_shadow, x - margin + 2, y - margin + 6)

        # Layer 3: whisper-subtle 1.5px cool rim separation so dark fabrics stay legible on obsidian boards
        rim_alpha = padded.filter(ImageFilter.GaussianBlur(radius=2.2)).point(lambda v: int(v * 0.24))
        rim_glow = Image.new("RGBA", padded.size, (226, 236, 255, 0))
        rim_glow.putalpha(rim_alpha)
        _alpha_paste(canvas, rim_glow, x - margin, y - margin)
    else:
        # Layer 1: cool-neutral diffused directional ambient shadow
        wide_alpha = padded.filter(ImageFilter.GaussianBlur(radius=22)).point(lambda v: int(v * 0.17))
        wide_shadow = Image.new("RGBA", padded.size, (15, 18, 24, 0))
        wide_shadow.putalpha(wide_alpha)
        _alpha_paste(canvas, wide_shadow, x - margin + 10, y - margin + 20)

        # Layer 2: tight grounded contact shadow directly beneath fabric edges
        tight_alpha = padded.filter(ImageFilter.GaussianBlur(radius=6)).point(lambda v: int(v * 0.21))
        tight_shadow = Image.new("RGBA", padded.size, (12, 15, 22, 0))
        tight_shadow.putalpha(tight_alpha)
        _alpha_paste(canvas, tight_shadow, x - margin + 3, y - margin + 7)

    # Final layer: crisp garment cutout
    _alpha_paste(canvas, piece, x, y)


def _alpha_paste(dst: Image.Image, src: Image.Image, x: int, y: int) -> None:
    """Safely alpha-composite src onto dst at arbitrary (possibly negative/clipped) (x, y)."""
    dw, dh = dst.size
    sw, sh = src.size
    x0 = max(0, x)
    y0 = max(0, y)
    x1 = min(dw, x + sw)
    y1 = min(dh, y + sh)
    if x1 <= x0 or y1 <= y0:
        return
    sx0 = x0 - x
    sy0 = y0 - y
    crop_src = src.crop((sx0, sy0, sx0 + (x1 - x0), sy0 + (y1 - y0)))
    crop_dst = dst.crop((x0, y0, x1, y1))
    blended = Image.alpha_composite(crop_dst, crop_src)
    dst.paste(blended, (x0, y0))


def _border_connected_mask(candidate):
    import numpy as np

    try:
        from scipy.ndimage import label

        labeled, _ = label(candidate)
        border_ids = np.unique(
            np.concatenate(
                [
                    labeled[0, :],
                    labeled[-1, :],
                    labeled[:, 0],
                    labeled[:, -1],
                ]
            )
        )
        border_ids = border_ids[border_ids > 0]
        if len(border_ids) == 0:
            return np.zeros_like(candidate, dtype=bool)
        return np.isin(labeled, border_ids)
    except ImportError:
        from collections import deque

        h, w = candidate.shape
        visited = np.zeros_like(candidate, dtype=bool)
        q: deque[tuple[int, int]] = deque()
        for x in range(w):
            if candidate[0, x] and not visited[0, x]:
                visited[0, x] = True
                q.append((0, x))
            if candidate[h - 1, x] and not visited[h - 1, x]:
                visited[h - 1, x] = True
                q.append((h - 1, x))
        for y in range(h):
            if candidate[y, 0] and not visited[y, 0]:
                visited[y, 0] = True
                q.append((y, 0))
            if candidate[y, w - 1] and not visited[y, w - 1]:
                visited[y, w - 1] = True
                q.append((y, w - 1))
        while q:
            cy, cx = q.popleft()
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < h and 0 <= nx < w and candidate[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))
        return visited
