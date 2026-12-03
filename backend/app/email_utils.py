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


def _send(to_email: str, subject: str, body: str) -> tuple[bool, str | None]:
    """Returns (sent, error) -- never raises. `error` is a human-readable,
    specific-as-possible reason (bad credentials, connection timeout, ...)
    so both the server log line below AND POST /api/admin/settings/test-
    email (which surfaces it straight to the admin) point at the actual
    cause instead of a bare "failed to send". Callers that only care about
    pass/fail (send_welcome_email, send_password_reset_email) just discard
    `error` -- the temp password is always shown to the admin in the UI
    regardless, so a failed email is never a lost password, only a lost
    notification."""
    if not EMAIL_CONFIGURED:
        return False, "SMTP is not configured (SMTP_HOST/SMTP_USERNAME/SMTP_PASSWORD/SMTP_FROM_EMAIL)"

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
        return True, None
    except smtplib.SMTPAuthenticationError as exc:
        error = (
            "SMTP authentication failed -- check SMTP_USERNAME/SMTP_PASSWORD "
            f"(for Gmail this must be an App Password, not your normal account password): {exc}"
        )
    except smtplib.SMTPConnectError as exc:
        error = f"Could not connect to {SMTP_HOST}:{SMTP_PORT}: {exc}"
    except TimeoutError:
        error = f"Connection to {SMTP_HOST}:{SMTP_PORT} timed out after 10s -- check SMTP_HOST/SMTP_PORT and firewall/network access"
    except (smtplib.SMTPException, OSError) as exc:
        error = f"{type(exc).__name__}: {exc}"
    print(f"Email to {to_email} failed to send: {error}")
    return False, error


def send_welcome_email(to_email: str, to_name: str, temp_password: str) -> bool:
    body = f"""Hi {to_name},

An administrator has created an account for you on the Road Inventory & Surface Diagram System.

  Email: {to_email}
  Temporary password: {temp_password}

For security reasons, you must change this password immediately after your first sign-in.

Sign in here: {FRONTEND_URL}

If you weren't expecting this, you can ignore this email.
"""
    sent, _error = _send(to_email, "Your Road Inventory System account", body)
    return sent


def send_password_reset_email(to_email: str, to_name: str, temp_password: str) -> bool:
    body = f"""Hi {to_name},

An administrator has reset the password on your Road Inventory & Surface Diagram System account. Your previous password no longer works.

  Email: {to_email}
  New temporary password: {temp_password}

For security reasons, you must change this password immediately after your next sign-in.

Sign in here: {FRONTEND_URL}

If you weren't expecting this, please contact your administrator.
"""
    sent, _error = _send(to_email, "Your Road Inventory System password was reset", body)
    return sent
