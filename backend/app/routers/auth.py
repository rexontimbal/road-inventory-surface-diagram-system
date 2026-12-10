import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from sqlalchemy.orm import Session

from app.auth import (
    SESSION_COOKIE_NAME,
    cookie_kwargs,
    create_session_token,
    get_current_user,
    get_session_timeout_seconds,
    hash_password,
    verify_google_id_token,
    verify_password,
)
from app.db import get_db
from app.image_utils import process_square_image_to_data_url
from app.models import SystemSettings, User, WorkspaceShare
from app.schemas import ChangePasswordIn, GoogleAuthIn, LoginIn, MeOut, MyProfileUpdateIn, UserOut
from app.scope import ACTIVE_WORKSPACE_COOKIE_NAME, normalize_email

router = APIRouter(prefix="/api/auth", tags=["auth"])

MIN_PASSWORD_LENGTH = 8


def _user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        name=user.name,
        email=user.email,
        avatar_url=user.avatar_url,
        is_admin=user.is_admin,
        must_change_password=user.must_change_password,
        first_name=user.first_name,
        middle_name=user.middle_name,
        last_name=user.last_name,
        employee_id=user.employee_id,
        department=user.department,
    )


def _compose_name(first_name: str, middle_name: str | None, last_name: str) -> str:
    return " ".join(part for part in (first_name, middle_name, last_name) if part)


def _activate_pending_invites(db: Session, user: User) -> None:
    """Activates every pending invite (shared with this email before the
    invitee had an account to be matched to) -- matched case-insensitively
    since whoever shared can't be expected to type the exact case this
    account's email happens to be stored in. A share already activated
    (user_id set) or belonging to a different email is untouched. Called on
    EVERY successful sign-in, Google or password -- a pending share is only
    ever resolved by whichever one the invitee actually uses first."""
    db.query(WorkspaceShare).filter(
        WorkspaceShare.invited_email == normalize_email(user.email), WorkspaceShare.user_id.is_(None)
    ).update({"user_id": user.id}, synchronize_session=False)
    db.commit()


@router.post("/google")
def auth_google(body: GoogleAuthIn, request: Request, response: Response, db: Session = Depends(get_db)):
    """Google sign-in is link-only, not sign-up: every account is admin-
    created (see routers/admin.py's temp-password onboarding) -- Google is
    just a second way to AUTHENTICATE an account that already exists, not a
    way to mint a new one. An email with no matching row is rejected
    outright, matching the admin-only account-creation policy everywhere
    else in this app."""
    try:
        claims = verify_google_id_token(body.id_token)
    except Exception as exc:
        raise HTTPException(status_code=401, detail=f"Could not verify Google sign-in: {exc}")

    google_id = claims["sub"]
    email = claims.get("email", "")
    # Google only sets this False for an email it hasn't itself confirmed
    # the account owns -- without this check, account-linking-by-email
    # below would trust an attacker-supplied address instead of a verified
    # one. Essentially never false in practice (Google requires a verified
    # email to even complete OAuth for most account types), but this is the
    # one thing standing between "linking by email is safe" and not.
    if not claims.get("email_verified", False):
        raise HTTPException(status_code=401, detail="Your Google account's email isn't verified")
    name = claims.get("name") or email or "Google user"
    avatar_url = claims.get("picture")
    now = datetime.now(timezone.utc).isoformat()

    def _apply_google_avatar(target: User) -> None:
        # Don't clobber a self-uploaded avatar (see upload_my_avatar below)
        # with Google's own profile photo on every subsequent sign-in --
        # "data:" is the one marker only a custom upload ever produces, a
        # Google `picture` claim is always a real https:// URL.
        if target.avatar_url is None or not target.avatar_url.startswith("data:"):
            target.avatar_url = avatar_url

    user = db.query(User).filter(User.google_id == google_id).first()
    if user is not None:
        user.email = email
        user.name = name
        _apply_google_avatar(user)
        user.last_login_at = now
    else:
        # Not yet linked by google_id -- the one remaining legitimate case
        # is an admin-created account signing in with Google for the first
        # time, matched by its (Google-verified) email. Anything else is a
        # rejection, not a new account.
        user = db.query(User).filter(User.email == normalize_email(email)).first()
        if user is None:
            raise HTTPException(
                status_code=401, detail="No account found for this email. Please contact your administrator."
            )
        user.google_id = google_id
        user.name = name
        _apply_google_avatar(user)
        user.last_login_at = now
        # Signing in with Google proves control of the email a temporary
        # password would otherwise have been sent to -- no longer any
        # reason to force the change-password screen for it.
        user.must_change_password = False

    if not user.is_active:
        raise HTTPException(
            status_code=401, detail="Your account has been deactivated. Please contact the Administrator."
        )

    db.commit()
    db.refresh(user)
    _activate_pending_invites(db, user)

    ttl_seconds = get_session_timeout_seconds(db)
    token = create_session_token(user.id, ttl_seconds=ttl_seconds)
    response.set_cookie(SESSION_COOKIE_NAME, token, **cookie_kwargs(request, max_age=ttl_seconds))
    # Defensive, not just belt-and-suspenders: a browser that signs in as a
    # DIFFERENT Google account without ever clicking this app's own "Sign
    # out" (picking a different account from Google's own chooser instead)
    # would otherwise keep whatever active_workspace cookie the previous
    # account left behind -- which this new account could coincidentally
    # also have a real share for, silently landing them in someone else's
    # workspace on their very first sign-in. Every sign-in starts clean;
    # the frontend's own mount-time restore (scoped to this user's own
    # localStorage key) is what re-establishes a real prior choice, not
    # whatever cookie happened to already be sitting there.
    response.delete_cookie(ACTIVE_WORKSPACE_COOKIE_NAME, path="/")

    return {"user": _user_out(user)}


@router.post("/login")
def auth_login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    """Admin-created email/password accounts -- the only other way in besides
    Google. Wrong email, wrong password, and a Google-only account (no
    password_hash) all return the exact same generic error: never reveal
    which case it was."""
    generic_error = HTTPException(status_code=401, detail="Invalid email or password")
    user = db.query(User).filter(User.email == normalize_email(body.email)).first()
    if user is None or not user.password_hash or not verify_password(body.password, user.password_hash):
        raise generic_error
    if not user.is_active:
        raise HTTPException(
            status_code=401, detail="Your account has been deactivated. Please contact the Administrator."
        )

    user.last_login_at = datetime.now(timezone.utc).isoformat()
    db.commit()
    db.refresh(user)
    _activate_pending_invites(db, user)

    ttl_seconds = get_session_timeout_seconds(db)
    token = create_session_token(user.id, ttl_seconds=ttl_seconds)
    response.set_cookie(SESSION_COOKIE_NAME, token, **cookie_kwargs(request, max_age=ttl_seconds))
    # Same reasoning as the Google sign-in path above.
    response.delete_cookie(ACTIVE_WORKSPACE_COOKIE_NAME, path="/")
    return {"user": _user_out(user)}


@router.get("/me", response_model=MeOut)
def auth_me(user: User | None = Depends(get_current_user)):
    if user is None:
        return MeOut(authenticated=False, user=None)
    return MeOut(authenticated=True, user=_user_out(user))


@router.patch("/me", response_model=UserOut)
def update_my_profile(
    body: MyProfileUpdateIn, user: User | None = Depends(get_current_user), db: Session = Depends(get_db)
):
    """Self-service profile edit -- any signed-in user, not admin-gated.
    Deliberately narrower than /api/admin/users/{id} (MyProfileUpdateIn has
    no email/employee_id/is_admin): those stay admin-controlled identity/HR
    fields, this is just "how my name/department display"."""
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in required")

    if body.first_name is not None or body.middle_name is not None or body.last_name is not None:
        first_name = (body.first_name if body.first_name is not None else user.first_name or "").strip()
        middle_name = (body.middle_name if body.middle_name is not None else user.middle_name or "").strip() or None
        last_name = (body.last_name if body.last_name is not None else user.last_name or "").strip()
        if not first_name or not last_name:
            raise HTTPException(status_code=400, detail="First and last name are required")
        user.first_name = first_name
        user.middle_name = middle_name
        user.last_name = last_name
        user.name = _compose_name(first_name, middle_name, last_name)
    if body.department is not None:
        user.department = body.department.strip() or None

    db.commit()
    db.refresh(user)
    return _user_out(user)


AVATAR_MAX_BYTES = 2 * 1024 * 1024  # 2MB
AVATAR_OUTPUT_SIZE = 256
AVATAR_ALLOWED_EXTENSIONS = {"png", "jpg", "jpeg"}


@router.post("/me/avatar", response_model=UserOut)
async def upload_my_avatar(
    file: UploadFile = File(...), user: User | None = Depends(get_current_user), db: Session = Depends(get_db)
):
    """Self-service -- any signed-in user, not admin-gated (mirrors /me
    above). The frontend already center-crops/frames the image client-side
    (see ImageCropModal); this re-crop/resize is a safety net for whatever
    it's actually sent, same pattern as routers/admin.py's upload_logo.
    Stored as a base64 data URI directly on User.avatar_url, not a file --
    Render's filesystem is ephemeral (see SystemSettings.logo_url's
    comment in models.py)."""
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in required")

    extension = (file.filename or "").rsplit(".", 1)[-1].lower() if "." in (file.filename or "") else ""
    if extension not in AVATAR_ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Profile picture must be a PNG or JPG file")

    raw = await file.read()
    if len(raw) > AVATAR_MAX_BYTES:
        raise HTTPException(status_code=400, detail="Profile picture must be 2MB or smaller")

    user.avatar_url = process_square_image_to_data_url(raw, AVATAR_OUTPUT_SIZE)
    db.commit()
    db.refresh(user)
    return _user_out(user)


@router.delete("/me/avatar", response_model=UserOut)
def remove_my_avatar(user: User | None = Depends(get_current_user), db: Session = Depends(get_db)):
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in required")
    user.avatar_url = None
    db.commit()
    db.refresh(user)
    return _user_out(user)


@router.post("/change-password")
def change_password(body: ChangePasswordIn, user: User | None = Depends(get_current_user), db: Session = Depends(get_db)):
    """Self-service password change -- the required step after a temp-
    password sign-in (must_change_password), but usable any time by any
    password-account user, not just that one flow. Deliberately NOT gated
    by require_password_changed (that would make it impossible to ever
    satisfy the gate it enforces everywhere else)."""
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in required")
    if not user.password_hash:
        raise HTTPException(status_code=400, detail="This account signs in with Google and has no password to change")
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status_code=401, detail="Current password is incorrect")
    if len(body.new_password) < MIN_PASSWORD_LENGTH:
        raise HTTPException(status_code=400, detail=f"New password must be at least {MIN_PASSWORD_LENGTH} characters")
    settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
    if settings and settings.enforce_strong_passwords:
        # Same three criteria the frontend's checklist already shows as
        # "recommended" (MyChangePasswordModal/ChangePasswordPage) --
        # Settings.enforce_strong_passwords just makes them mandatory here
        # too, server-side, instead of only advisory.
        missing = []
        if not re.search(r"[A-Z]", body.new_password):
            missing.append("an uppercase letter")
        if not re.search(r"[0-9]", body.new_password):
            missing.append("a number")
        if not re.search(r"[^A-Za-z0-9]", body.new_password):
            missing.append("a special character")
        if missing:
            raise HTTPException(status_code=400, detail=f"Password must include {', '.join(missing)}")

    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    db.commit()
    db.refresh(user)
    return {"user": _user_out(user)}


@router.post("/logout")
def auth_logout(request: Request, response: Response):
    response.delete_cookie(SESSION_COOKIE_NAME, path="/", samesite="lax")
    # Same reasoning as the sign-in path above -- whoever signs in next in
    # this browser must start from "my data", not whatever workspace this
    # account happened to be viewing.
    response.delete_cookie(ACTIVE_WORKSPACE_COOKIE_NAME, path="/")
    return {"ok": True}
