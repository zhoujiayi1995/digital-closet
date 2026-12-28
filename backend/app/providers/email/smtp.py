from __future__ import annotations

import asyncio
import smtplib
from email.message import EmailMessage

from app.providers.email.base import EmailDeliveryError, render_password_reset_email


class SmtpEmailProvider:
    def __init__(
        self,
        *,
        host: str,
        port: int = 587,
        from_email: str,
        username: str = "",
        password: str = "",
        use_tls: bool = True,
        use_ssl: bool = False,
        timeout: int = 15,
    ) -> None:
        self.host = host
        self.port = port
        self.from_email = from_email
        self.username = username
        self.password = password
        self.use_tls = use_tls
        self.use_ssl = use_ssl
        self.timeout = timeout

    def _send_sync(self, msg: EmailMessage) -> None:
        smtp_cls = smtplib.SMTP_SSL if self.use_ssl else smtplib.SMTP
        with smtp_cls(self.host, self.port, timeout=self.timeout) as server:
            server.ehlo()
            if self.use_tls and not self.use_ssl:
                server.starttls()
                server.ehlo()
            if self.username:
                server.login(self.username, self.password)
            server.send_message(msg)

    async def send_password_reset(
        self,
        *,
        to_email: str,
        reset_url: str,
        expires_minutes: int,
    ) -> None:
        subject, text_body, html_body = render_password_reset_email(reset_url, expires_minutes)
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = self.from_email
        msg["To"] = to_email
        msg.set_content(text_body)
        msg.add_alternative(html_body, subtype="html")
        try:
            await asyncio.to_thread(self._send_sync, msg)
        except (OSError, smtplib.SMTPException) as exc:
            raise EmailDeliveryError(f"SMTP send failed: {type(exc).__name__}") from exc
