import hashlib
import hmac
import os
import secrets
import time
import uuid

import jwt
from fastapi import Depends, HTTPException, Request
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
from sqlalchemy.orm import Session

from app import config  # noqa: F401 -- loads backend/.env before the os.environ reads below
from app.db import get_db
from app.models import SystemSettings, User

# PBKDF2-HMAC-SHA256, not bcrypt/passlib -- this project already avoided a
# native-DLL dependency once (openpyxl over pandas, see README) because this
# machine's Application Control policy blocks unapproved compiled binaries;
# bcrypt ships a C extension and risks the same problem, while
# hashlib.pbkdf2_hmac is pure stdlib. Iteration count matches Django's
# current default (a well-reviewed, actively-maintained reference point).
_PBKDF2_ITERATIONS = 260_000
_PBKDF2_ALGORITHM = "pbkdf2_sha256"


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), _PBKDF2_ITERATIONS)
    return f"{_PBKDF2_ALGORITHM}${_PBKDF2_ITERATIONS}${salt}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    """Constant-time compare via hmac.compare_digest -- a naive `==` on the
    computed vs. stored hex digest would leak timing information about how
    many leading bytes matched."""
    try:
        algorithm, iterations_str, salt, hash_hex = stored.split("$")
    except ValueError:
        return False
    if algorithm != _PBKDF2_ALGORITHM:
        return False
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), int(iterations_str))
    return hmac.compare_digest(digest.hex(), hash_hex)


_TEMP_PASSWORD_CATEGORIES = [
    "ABCDEFGHJKLMNPQRSTUVWXYZ",  # uppercase, no I/O (easy to misread when relayed by hand)
    "abcdefghijkmnpqrstuvwxyz",  # lowercase, no l
    "23456789",  # digits, no 0/1
    "!@#$%^&*",
]


def generate_temp_password(length: int = 12) -> str:
    """Random temporary password for an admin-created account -- always
    includes at least one character from each category above (never left to
    chance the way a single `secrets.choice` over one big alphabet would),
    shuffled so the fixed categories aren't predictably positioned."""
    chars = [secrets.choice(cat) for cat in _TEMP_PASSWORD_CATEGORIES]
    all_chars = "".join(_TEMP_PASSWORD_CATEGORIES)
    chars += [secrets.choice(all_chars) for _ in range(length - len(chars))]
    # Fisher-Yates using secrets.randbelow -- random.shuffle is not
    # cryptographically strong, and this password is the one credential a
    # brand-new account has until its first sign-in.
    for i in range(len(chars) - 1, 0, -1):
        j = secrets.randbelow(i + 1)
        chars[i], chars[j] = chars[j], chars[i]
    return "".join(chars)

SESSION_COOKIE_NAME = "session"
SESSION_TTL_SECONDS = 7 * 24 * 60 * 60  # 7 days
JWT_ALGORITHM = "HS256"
# Hostnames the browser reaches the backend as during local dev (directly, or
# via the Vite proxy) -- cookies for these MUST NOT set Secure, since the
# browser silently refuses to store a Secure cookie over plain http.
LOCAL_HOSTNAMES = {"localhost", "127.0.0.1"}

GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID")

_SESSION_SECRET = os.environ.get("SESSION_SECRET")
if not _SESSION_SECRET:
    # Dev-only fallback so sign-in is testable without configuring a secret
    # first -- sessions just won't survive a backend restart. Render (and any
    # real deployment) MUST set SESSION_SECRET explicitly, or every restart
    # would silently log everyone out.
    _SESSION_SECRET = uuid.uuid4().hex
    print(
        "WARNING: SESSION_SECRET is not set -- using a random per-process secret. "
        "Sessions will be invalidated on every backend restart. Set SESSION_SECRET "
        "in production."
    )


def verify_google_id_token(token: str) -> dict:
    """Verifies a Google ID token's signature, audience, issuer, and expiry
    via Google's own library -- the frontend's claimed name/email/picture are
    never trusted without this. Returns the verified claims (sub, email,
    name, picture, ...). Raises if GOOGLE_CLIENT_ID isn't configured or the
    token fails verification."""
    if not GOOGLE_CLIENT_ID:
        raise RuntimeError("GOOGLE_CLIENT_ID is not configured on the server")
    return google_id_token.verify_oauth2_token(token, google_requests.Request(), audience=GOOGLE_CLIENT_ID)


def get_session_timeout_seconds(db: Session) -> int:
    """Read-only lookup (never creates the settings row, unlike
    routers/admin.py's _get_or_create_settings -- a login shouldn't have
    the side effect of initializing admin settings) -- falls back to the
    column default if the row doesn't exist yet."""
    settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
    minutes = settings.session_timeout_minutes if settings else 120
    return minutes * 60


def create_session_token(user_id: int, ttl_seconds: int = SESSION_TTL_SECONDS) -> str:
    now = int(time.time())
    payload = {"sub": str(user_id), "iat": now, "exp": now + ttl_seconds}
    return jwt.encode(payload, _SESSION_SECRET, algorithm=JWT_ALGORITHM)


def decode_session_token(token: str) -> tuple[int, int] | None:
    """Returns (user_id, issued_at) for a valid, unexpired, unforged
    session token, or None if it's missing, malformed, expired, or forged.
    issued_at is returned (not just user_id) so get_current_user can also
    reject a token issued before an admin's "force logout all users"
    action, even though the token's own signature/expiry are still
    otherwise valid on their own."""
    try:
        payload = jwt.decode(token, _SESSION_SECRET, algorithms=[JWT_ALGORITHM])
        return int(payload["sub"]), int(payload["iat"])
    except (jwt.PyJWTError, KeyError, ValueError, TypeError):
        return None


def cookie_kwargs(request: Request, max_age: int | None = SESSION_TTL_SECONDS) -> dict:
    secure = request.url.hostname not in LOCAL_HOSTNAMES
    kwargs = {"httponly": True, "secure": secure, "samesite": "lax", "path": "/"}
    if max_age is not None:
        kwargs["max_age"] = max_age
    return kwargs


def get_current_user(request: Request, db: Session = Depends(get_db)):
    """FastAPI dependency: the signed-in user for this request, or None for
    a guest/anonymous visitor -- callers decide whether that's allowed, this
    never raises on its own. Lives here (not in routers/auth.py) so
    app/scope.py can depend on it without importing a router module."""
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token:
        return None
    decoded = decode_session_token(token)
    if decoded is None:
        return None
    user_id, issued_at = decoded

    settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
    if settings and settings.force_logout_epoch:
        from datetime import datetime  # local import -- only needed on this rare path

        # int(...), matching `issued_at`'s own whole-second truncation
        # (iat = int(time.time())) -- comparing a truncated int against a
        # sub-second-precision float would incorrectly invalidate a token
        # issued in the SAME second as the epoch but after it.
        epoch_ts = int(datetime.fromisoformat(settings.force_logout_epoch).timestamp())
        if issued_at < epoch_ts:
            return None

    user = db.query(User).filter(User.id == user_id).first()
    # A deactivated account's existing session dies immediately, not just
    # its NEXT sign-in attempt -- without this, the login-time checks in
    # routers/auth.py would only block someone who isn't logged in yet.
    if user is not None and not user.is_active:
        return None
    return user


def require_password_changed(user: User) -> None:
    """Blocks every protected route (get_scope, require_admin,
    workspace.py's _require_signed_in_user) for an account still on its
    system-generated temporary password -- the frontend gates on
    MeOut.user.must_change_password and routes straight to the change-
    password screen, but that's advisory; this is what actually enforces it
    server-side, same "never trust the frontend alone" reasoning as every
    other authorization check in this app."""
    if user.must_change_password:
        raise HTTPException(status_code=403, detail="You must change your password before continuing")


def require_admin(user: User | None = Depends(get_current_user)) -> User:
    """FastAPI dependency for admin-only routes (routers/admin.py): 401 if
    signed out, 403 if signed in but not an admin -- is_admin is a system-
    wide role, unrelated to Scope.role (owner/editor/viewer), which is a
    per-workspace sharing permission."""
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in required")
    if not user.is_admin:
        raise HTTPException(status_code=403, detail="Admin access required")
    require_password_changed(user)
    return user
