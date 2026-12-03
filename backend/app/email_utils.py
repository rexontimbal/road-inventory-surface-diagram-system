"""Outbound email via stdlib smtplib -- no new dependency (this project
already avoids adding packages where the standard library does the job,
same reasoning as hashlib.pbkdf2_hmac over bcrypt/passlib and openpyxl over
pandas, see README/app/auth.py). Configured entirely via env vars, same
pattern as GOOGLE_CLIENT_ID/SESSION_SECRET in app/main.py -- unset means
this feature is silently unavailable, not a crash."""

import os
import smtplib
from email.message import EmailMessage

from app import config  # noqa: F401 -- loads backend/.env before the os.environ reads below

SMTP_HOST = os.environ.get("SMTP_HOST")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USERNAME = os.environ.get("SMTP_USERNAME")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD")
SMTP_FROM_EMAIL = os.environ.get("SMTP_FROM_EMAIL", SMTP_USERNAME)
SMTP_FROM_NAME = os.environ.get("SMTP_FROM_NAME", "Road Inventory & Surface Diagram System")
FRONTEND_URL = os.environ.get("FRONTEND_URL", "http://localhost:5173")

EMAIL_CONFIGURED = bool(SMTP_HOST and SMTP_USERNAME and SMTP_PASSWORD and SMTP_FROM_EMAIL)


def _send(to_email: str, subject: str, body: str) -> bool:
    """Returns True if the email was actually sent. False (never raises) if
    SMTP isn't configured or the send itself fails -- both callers below
    fall back to showing the admin the temp password directly so it's never
    just lost."""
    if not EMAIL_CONFIGURED:
        return False

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = f"{SMTP_FROM_NAME} <{SMTP_FROM_EMAIL}>"
    message["To"] = to_email
    message.set_content(body)

    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=10) as server:
            server.starttls()
            server.login(SMTP_USERNAME, SMTP_PASSWORD)
            server.send_message(message)
        return True
    except (smtplib.SMTPException, OSError) as exc:
        print(f"Email to {to_email} failed to send: {exc}")
        return False


def send_welcome_email(to_email: str, to_name: str, temp_password: str) -> bool:
    body = f"""Hi {to_name},

An administrator has created an account for you on the Road Inventory & Surface Diagram System.

  Email: {to_email}
  Temporary password: {temp_password}

For security reasons, you must change this password immediately after your first sign-in.

Sign in here: {FRONTEND_URL}

If you weren't expecting this, you can ignore this email.
"""
    return _send(to_email, "Your Road Inventory System account", body)


def send_password_reset_email(to_email: str, to_name: str, temp_password: str) -> bool:
    body = f"""Hi {to_name},

An administrator has reset the password on your Road Inventory & Surface Diagram System account. Your previous password no longer works.

  Email: {to_email}
  New temporary password: {temp_password}

For security reasons, you must change this password immediately after your next sign-in.

Sign in here: {FRONTEND_URL}

If you weren't expecting this, please contact your administrator.
"""
    return _send(to_email, "Your Road Inventory System password was reset", body)
