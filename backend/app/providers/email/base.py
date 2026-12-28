from __future__ import annotations

import html
from typing import Protocol


class EmailDeliveryError(RuntimeError):
    """Raised when an email provider fails to deliver a message."""


class EmailProvider(Protocol):
    async def send_password_reset(
        self,
        *,
        to_email: str,
        reset_url: str,
        expires_minutes: int,
    ) -> None: ...


def render_password_reset_email(reset_url: str, expires_minutes: int) -> tuple[str, str, str]:
    """Return (subject, text_body, html_body) for a password reset email."""
    safe_url = html.escape(reset_url, quote=True)
    subject = "重置你的 OOTD Studio 登录密码"
    text_body = (
        "你好，\n\n"
        "我们收到了你重置 OOTD Studio 登录密码的请求。\n"
        f"请点击或复制以下链接到浏览器完成重置（链接 {expires_minutes} 分钟内有效，仅可使用一次）：\n\n"
        f"{reset_url}\n\n"
        "如果这不是你本人操作，请直接忽略此邮件，你的密码不会被修改。\n"
    )
    html_body = f"""<!doctype html>
<html lang="zh-CN">
  <body style="margin:0;padding:24px;background:#f6f5f0;color:#111216;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;">
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:480px;margin:0 auto;background:#ffffff;border:2px solid #111216;border-radius:14px;">
      <tr>
        <td style="padding:24px;">
          <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;color:#4a4e5a;">OOTD STUDIO</p>
          <h1 style="margin:0 0 12px;font-size:20px;line-height:1.35;color:#111216;">重置登录密码</h1>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#4a4e5a;">
            我们收到了你重置登录密码的请求。点击下方按钮设置新密码，链接 <strong>{int(expires_minutes)} 分钟内有效</strong>且仅可使用一次。
          </p>
          <p style="margin:0 0 20px;">
            <a href="{safe_url}" style="display:inline-block;padding:12px 22px;background:#c8ff2e;color:#0b0c0f;text-decoration:none;font-size:14px;font-weight:800;border:2px solid #0b0c0f;border-radius:10px;">
              设置新密码
            </a>
          </p>
          <p style="margin:0 0 8px;font-size:12px;line-height:1.5;color:#676c7a;">
            如果按钮无法点击，请复制以下链接到浏览器打开：
          </p>
          <p style="margin:0 0 20px;font-size:12px;line-height:1.5;word-break:break-all;color:#111216;">
            {safe_url}
          </p>
          <p style="margin:0;padding-top:16px;border-top:1px solid #d4d1c8;font-size:12px;line-height:1.5;color:#676c7a;">
            如果这不是你本人操作，请直接忽略此邮件，你的密码不会被修改。
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>"""
    return subject, text_body, html_body
