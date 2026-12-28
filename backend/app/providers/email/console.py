from __future__ import annotations

import structlog

logger = structlog.get_logger(__name__)


class ConsoleEmailProvider:
    async def send_password_reset(
        self,
        *,
        to_email: str,
        reset_url: str,
        expires_minutes: int,
    ) -> None:
        logger.info(
            "password_reset_email_console",
            to_email=to_email,
            reset_url=reset_url,
            expires_minutes=expires_minutes,
        )
