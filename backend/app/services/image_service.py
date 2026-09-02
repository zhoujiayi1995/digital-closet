from __future__ import annotations

import hashlib
import io
from collections import Counter
from datetime import date
from uuid import UUID

from PIL import Image, ImageOps

from app.config import Settings
from app.core.security import sign_image_url
from app.domain.categories import CATEGORY_BY_ID
from app.domain.colors import COLOR_BY_KEY, color_payload, nearest_color_key
from app.domain.enums import CANVAS_BACKGROUNDS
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

    async def store_original(self, user_id: UUID, image_id: UUID, data: bytes, mime: str, w: int, h: int) -> str:
        year = date.today().strftime("%Y")
        month = date.today().strftime("%m")
        key = f"{user_id}/{year}/{month}/{image_id}_original.jpg"
        await self.storage.put(key, data, mime)
        return key

    async def generate_variants(self, user_id: UUID, image_id: UUID, png_bytes: bytes) -> dict:
        img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
        variants: dict = {}
        year = date.today().strftime("%Y")
        month = date.today().strftime("%m")
        for size in self.settings.image_size_list:
            cloned = img.copy()
            cloned.thumbnail((size, size), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            quality = self.settings.IMAGE_WEBP_QUALITY_LARGE if size >= 1200 else self.settings.IMAGE_WEBP_QUALITY
            cloned.save(buf, format="WEBP", quality=quality, method=4)
            payload = buf.getvalue()
            key = f"{user_id}/{year}/{month}/{image_id}_{size}.webp"
            await self.storage.put(key, payload, "image/webp")
            variants[str(size)] = {"key": key, "w": cloned.width, "h": cloned.height, "size": len(payload)}
        return variants

    def crop_and_pad(self, png_bytes: bytes, pad_ratio: float = 0.04) -> bytes:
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
        return buf.getvalue()

    def extract_colors(self, png_bytes: bytes) -> tuple[str | None, str | None]:
        img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
        img.thumbnail((200, 200))
        pixels = []
        for r, g, b, a in img.getdata():
            if a < 16:
                continue
            pixels.append((r, g, b))
        if len(pixels) < 20:
            return None, None
        try:
            import numpy as np
            from sklearn.cluster import KMeans

            sample = np.array(pixels)
            if len(sample) > 4000:
                idx = np.random.choice(len(sample), 4000, replace=False)
                sample = sample[idx]
            n = 3 if len(sample) > 50 else 2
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
                if primary != secondary:
                    # close hue share → multicolor
                    pass
                else:
                    secondary = None
            return primary, secondary
        except Exception:
            avg = tuple(sum(c[i] for c in pixels) // len(pixels) for i in range(3))
            return nearest_color_key(*avg), None

    def checksum(self, data: bytes) -> str:
        return hashlib.sha256(data).hexdigest()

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

    async def render_outfit_cover(self, outfit: Outfit, items_by_id: dict[UUID, Item], images: dict[UUID, bytes]) -> bytes:
        bg_hex = CANVAS_BACKGROUNDS.get(outfit.canvas_background, CANVAS_BACKGROUNDS["kinari"])[1]
        canvas = Image.new("RGB", (1080, 1440), bg_hex)
        layers = sorted(outfit.layers, key=lambda l: l.z_index)
        for layer in layers:
            raw = images.get(layer.item_id)
            if not raw:
                continue
            piece = Image.open(io.BytesIO(raw)).convert("RGBA")
            w, h = int(layer.width), int(layer.height)
            if w < 1 or h < 1:
                continue
            piece = piece.resize((w, h), Image.Resampling.LANCZOS)
            if layer.flip_h:
                piece = ImageOps.mirror(piece)
            rot = float(layer.rotation or 0)
            if rot:
                piece = piece.rotate(-rot, expand=True, resample=Image.Resampling.BICUBIC)
            cx, cy = int(layer.pos_x), int(layer.pos_y)
            x = cx - piece.width // 2
            y = cy - piece.height // 2
            canvas.paste(piece, (x, y), piece)
        buf = io.BytesIO()
        canvas.save(buf, format="WEBP", quality=85, method=4)
        return buf.getvalue()

    def composite_white_jpeg(self, png_bytes: bytes, size: int = 600) -> bytes:
        img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
        img.thumbnail((size, size), Image.Resampling.LANCZOS)
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[-1])
        buf = io.BytesIO()
        bg.save(buf, format="JPEG", quality=85)
        return buf.getvalue()
