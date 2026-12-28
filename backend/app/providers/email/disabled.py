from __future__ import annotations

from app.providers.email.base import EmailDeliveryError


class DisabledEmailProvider:
    async def send_password_reset(
        self,
        *,
        to_email: str,
        reset_url: str,
        expires_minutes: int,
    ) -> None:
        raise EmailDeliveryError("Email delivery is disabled")
