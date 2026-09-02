from __future__ import annotations

from app.config import Settings
from app.providers.storage.base import StorageProvider
from app.providers.storage.local_fs import LocalFsProvider


def build_storage_provider(settings: Settings) -> StorageProvider:
    if settings.STORAGE_PROVIDER == "s3":
        from app.providers.storage.s3 import S3Provider

        return S3Provider(settings)
    return LocalFsProvider(settings.STORAGE_LOCAL_ROOT)
