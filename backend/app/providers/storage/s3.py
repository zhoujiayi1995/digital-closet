from __future__ import annotations

from app.config import Settings


class S3Provider:
    name = "s3"

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        raise NotImplementedError("S3 provider is configured but not required for local MVP")
