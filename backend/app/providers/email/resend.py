from __future__ import annotations

import httpx

from app.providers.email.base import EmailDeliveryError, render_password_reset_email


class ResendEmailProvider:
    def __init__(
        self,
        *,
        api_key: str,
        from_email: str,
        base_url: str = "https://api.resend.com",
        timeout: int = 15,
    ) -> None:
        self.api_key = api_key
        self.from_email = from_email
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    async def send_password_reset(
        self,
        *,
        to_email: str,
        reset_url: str,
        expires_minutes: int,
    ) -> None:
        subject, text_body, html_body = render_password_reset_email(reset_url, expires_minutes)
        payload = {
            "from": self.from_email,
            "to": [to_email],
            "subject": subject,
            "text": text_body,
            "html": html_body,
        }
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        try:
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                response = await client.post(f"{self.base_url}/emails", json=payload, headers=headers)
        except httpx.HTTPError as exc:
            raise EmailDeliveryError(f"Resend request failed: {type(exc).__name__}") from exc
        if response.status_code >= 300:
            raise EmailDeliveryError(f"Resend rejected email: status={response.status_code}")
