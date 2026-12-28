from __future__ import annotations

from app.config import Settings
from app.providers.email.base import EmailProvider
from app.providers.email.console import ConsoleEmailProvider
from app.providers.email.disabled import DisabledEmailProvider
from app.providers.email.resend import ResendEmailProvider
from app.providers.email.smtp import SmtpEmailProvider


def build_email_provider(settings: Settings) -> EmailProvider:
    kind = settings.effective_email_provider
    if kind == "console":
        return ConsoleEmailProvider()
    if kind == "resend":
        return ResendEmailProvider(
            api_key=settings.RESEND_API_KEY.strip(),
            from_email=settings.EMAIL_FROM.strip(),
            base_url=settings.RESEND_API_BASE_URL.strip() or "https://api.resend.com",
            timeout=settings.EMAIL_TIMEOUT,
        )
    if kind == "smtp":
        return SmtpEmailProvider(
            host=settings.SMTP_HOST.strip(),
            port=settings.SMTP_PORT,
            from_email=settings.EMAIL_FROM.strip(),
            username=settings.SMTP_USERNAME.strip(),
            password=settings.SMTP_PASSWORD,
            use_tls=settings.SMTP_USE_TLS,
            use_ssl=settings.SMTP_USE_SSL,
            timeout=settings.EMAIL_TIMEOUT,
        )
    return DisabledEmailProvider()
