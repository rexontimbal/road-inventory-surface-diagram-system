import base64
import csv
import io
import json
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from PIL import Image
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import generate_temp_password, hash_password, require_admin
from app.db import get_db
from app.email_utils import EMAIL_CONFIGURED, send_password_reset_email, send_welcome_email
from app.models import AdminAuditLogEntry, Road, SystemSettings, UploadLogEntry, User
from app.schemas import (
    AdminActivityEntryOut,
    AdminActivityPage,
    AdminAuditLogEntryOut,
    AdminAuditLogPage,
    AdminCreateUserIn,
    AdminCreateUserOut,
    AdminResetPasswordOut,
    AdminStatsOut,
    AdminUpdateUserIn,
    AdminUserOut,
    SystemSettingsOut,
    SystemSettingsUpdateIn,
    UserStatusIn,
)
from app.scope import normalize_email
from app.upload_log import entry_to_out

router = APIRouter(prefix="/api/admin", tags=["admin"])

_DATE_RANGE_DAYS = {"today": 1, "7d": 7, "30d": 30}


def _user_out(user: User) -> AdminUserOut:
    return AdminUserOut(
        id=user.id,
        name=user.name,
        email=user.email,
        is_admin=user.is_admin,
        is_active=user.is_active,
        has_password=bool(user.password_hash),
        has_google=bool(user.google_id),
        must_change_password=user.must_change_password,
        first_name=user.first_name,
        middle_name=user.middle_name,
        last_name=user.last_name,
        employee_id=user.employee_id,
        department=user.department,
        created_at=user.created_at,
        last_login_at=user.last_login_at,
    )


def _compose_name(first_name: str, middle_name: str | None, last_name: str) -> str:
    """The authoritative display string (every existing `user.name` reader
    in the app stays unchanged) -- composed from structured parts rather
    than asking the admin to type both, which would just invite the two to
    drift out of sync."""
    return " ".join(part for part in (first_name, middle_name, last_name) if part)


def _admin_count(db: Session) -> int:
    """Only ACTIVE admins count toward "at least one must remain" -- a
    deactivated admin can't sign in to do anything anyway, so it would be
    wrong to let it hold a demote/delete/deactivate guard open as if it
    were still a usable admin account."""
    return db.query(User).filter(User.is_admin.is_(True), User.is_active.is_(True)).count()


def _get_or_create_settings(db: Session) -> SystemSettings:
    """Lazily creates the single settings row (id=1) on first access --
    every fresh deploy/test DB starts with auto-generate off and realtime
    year, matching SystemSettings' column defaults, without needing its own
    startup bootstrap step."""
    settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
    if settings is None:
        settings = SystemSettings(id=1)
        db.add(settings)
        db.commit()
        db.refresh(settings)
    return settings


def _settings_out(settings: SystemSettings) -> SystemSettingsOut:
    return SystemSettingsOut(
        auto_generate_employee_id=settings.auto_generate_employee_id,
        employee_id_year_mode=settings.employee_id_year_mode,
        employee_id_fixed_year=settings.employee_id_fixed_year,
        system_name=settings.system_name,
        agency_name=settings.agency_name,
        session_timeout_minutes=settings.session_timeout_minutes,
        enforce_strong_passwords=settings.enforce_strong_passwords,
        logo_url=settings.logo_url,
    )


def _generate_employee_id(db: Session, settings: SystemSettings) -> str:
    """`[Year]-[random 4 digits]`, retried against the DB's own uniqueness
    constraint (User.employee_id) rather than trusting this check alone --
    the loop just makes a collision with an existing id vanishingly rare in
    practice, so create_user's single pre-commit query stays correct."""
    year = (
        datetime.now(timezone.utc).year
        if settings.employee_id_year_mode == "realtime"
        else (settings.employee_id_fixed_year or datetime.now(timezone.utc).year)
    )
    for _ in range(50):
        candidate = f"{year}-{secrets.randbelow(10000):04d}"
        if db.query(User).filter(User.employee_id == candidate).first() is None:
            return candidate
    raise HTTPException(status_code=500, detail="Could not generate a unique Employee ID -- try again")


def _write_audit(db: Session, admin: User, action: str, target: User | None, target_email: str, changes: list[dict]):
    """Appends one admin-audit row to the SAME session/transaction the
    caller is about to commit -- not committed here, so a failure later in
    the caller's own commit can't leave an audit row for an action that
    didn't actually happen."""
    db.add(
        AdminAuditLogEntry(
            timestamp=datetime.now(timezone.utc).isoformat(),
            action=action,
            actor_user_id=admin.id,
            actor_name=admin.name,
            target_user_id=target.id if target else None,
            target_email=target_email,
            changes_json=json.dumps(changes),
        )
    )


@router.get("/users", response_model=list[AdminUserOut])
def list_users(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    users = db.query(User).order_by(User.created_at).all()
    return [_user_out(u) for u in users]


def _csv_response(rows: list[list[str]], header: list[str], filename: str) -> StreamingResponse:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(header)
    writer.writerows(rows)
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@router.get("/users/export")
def export_users_csv(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    users = db.query(User).order_by(User.created_at).all()
    rows = [
        [
            u.name,
            u.email,
            u.employee_id or "",
            "Admin" if u.is_admin else "User",
            "Google" if u.google_id else "Password",
            u.department or "",
            u.created_at,
            u.last_login_at,
        ]
        for u in users
    ]
    return _csv_response(
        rows, ["Name", "Email", "Employee ID", "Role", "Method", "Department", "Created At", "Last Login"], "users.csv"
    )


@router.get("/audit/export")
def export_audit_log_csv(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """Every row, unpaginated -- unlike GET /audit (which pages for the UI
    table), a CSV export is expected to be the complete record."""
    entries = db.query(AdminAuditLogEntry).order_by(AdminAuditLogEntry.timestamp.desc()).all()
    rows = []
    for e in entries:
        changes = json.loads(e.changes_json or "[]")
        changes_str = "; ".join(
            f"{c['field']}: {c.get('old')} -> {c['new']}" if c.get("old") is not None else f"{c['field']}: {c['new']}"
            for c in changes
        )
        rows.append([e.timestamp, e.action, e.actor_name or "", e.target_email or "", changes_str])
    return _csv_response(rows, ["Timestamp", "Action", "Changed By", "Target Account", "Changes"], "audit_log.csv")


@router.get("/stats", response_model=AdminStatsOut)
def get_stats(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """System-wide counts across every workspace -- admin-only, deliberately
    unscoped (unlike every /api/roads/* route, which filters through
    apply_scope)."""
    total_sections, total_length_m = db.query(func.count(Road.section_id), func.coalesce(func.sum(Road.total_length_m), 0)).one()
    workspaces_with_data = (
        db.query(Road.owner_type, Road.owner_id).filter(Road.owner_type == "user").distinct().count()
    )
    return AdminStatsOut(
        total_users=db.query(User).count(),
        total_admins=_admin_count(db),
        google_users=db.query(User).filter(User.google_id.isnot(None)).count(),
        password_users=db.query(User).filter(User.password_hash.isnot(None)).count(),
        total_sections=total_sections,
        total_length_km=round(total_length_m / 1000, 1),
        workspaces_with_data=workspaces_with_data,
        total_uploads=db.query(UploadLogEntry).filter(UploadLogEntry.kind == "upload").count(),
    )


@router.get("/stats/trends")
def get_stat_trends(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """Daily counts for the last 30 days -- user signups (User.created_at)
    and upload activity (UploadLogEntry.timestamp, kind='upload') -- for the
    Overview page's two charts. Real data only: a day with nothing that
    happened simply isn't in the returned list; the frontend fills gaps
    with 0 rather than this endpoint fabricating zero-rows."""
    cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()

    def _daily_counts(timestamps: list[str]) -> dict[str, int]:
        counts: dict[str, int] = {}
        for ts in timestamps:
            day = ts[:10]  # ISO-8601 text -- first 10 chars are YYYY-MM-DD
            counts[day] = counts.get(day, 0) + 1
        return counts

    signups = [
        row[0] for row in db.query(User.created_at).filter(User.created_at >= cutoff).all()
    ]
    uploads = [
        row[0]
        for row in db.query(UploadLogEntry.timestamp)
        .filter(UploadLogEntry.timestamp >= cutoff, UploadLogEntry.kind == "upload")
        .all()
    ]
    return {"signups_by_day": _daily_counts(signups), "uploads_by_day": _daily_counts(uploads)}


@router.get("/activity", response_model=AdminActivityPage)
def get_activity(
    page: int = 1,
    page_size: int = 20,
    search: str | None = None,
    kind: str | None = None,
    date_range: str | None = None,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    """Upload-log entries across every workspace -- same shape as the
    per-workspace upload-log (entry_to_out), plus which workspace (owner)
    each one happened in. Owner lookups are batched into one query rather
    than N+1, then matched back in Python."""
    query = db.query(UploadLogEntry).order_by(UploadLogEntry.timestamp.desc(), UploadLogEntry.id.desc())
    days = _DATE_RANGE_DAYS.get(date_range) if date_range else None
    if days:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        query = query.filter(UploadLogEntry.timestamp >= cutoff)
    if kind and kind != "all":
        query = query.filter(UploadLogEntry.kind == kind)
    entries = query.all()

    owner_ids = {int(e.owner_id) for e in entries if e.owner_type == "user" and e.owner_id.isdigit()}
    owners = {u.id: u for u in db.query(User).filter(User.id.in_(owner_ids)).all()} if owner_ids else {}

    def _to_admin_out(entry: UploadLogEntry) -> AdminActivityEntryOut:
        owner = owners.get(int(entry.owner_id)) if entry.owner_type == "user" and entry.owner_id.isdigit() else None
        return AdminActivityEntryOut(
            **entry_to_out(entry).model_dump(),
            workspace_owner_name=owner.name if owner else None,
            workspace_owner_email=owner.email if owner else None,
        )

    out = [_to_admin_out(e) for e in entries]
    if search and search.strip():
        s = search.strip().lower()
        out = [
            e
            for e in out
            if s in (e.file_name or "").lower()
            or s in (e.workspace_owner_name or "").lower()
            or s in (e.workspace_owner_email or "").lower()
            or s in (e.actor_name or "").lower()
        ]

    total_records = len(out)
    total_pages = max(1, (total_records + page_size - 1) // page_size)
    start = (page - 1) * page_size
    return AdminActivityPage(
        page=page, page_size=page_size, total_pages=total_pages, total_records=total_records,
        entries=out[start : start + page_size],
    )


@router.get("/audit", response_model=AdminAuditLogPage)
def get_audit_log(
    page: int = 1, page_size: int = 20, db: Session = Depends(get_db), _admin: User = Depends(require_admin)
):
    """Admin-management actions themselves (create/update/delete a user
    account) -- distinct from the Activity log above, which tracks
    road-data actions. See AdminAuditLogEntry."""
    query = db.query(AdminAuditLogEntry).order_by(
        AdminAuditLogEntry.timestamp.desc(), AdminAuditLogEntry.id.desc()
    )
    total_records = query.count()
    total_pages = max(1, (total_records + page_size - 1) // page_size)
    start = (page - 1) * page_size
    rows = query.offset(start).limit(page_size).all()
    entries = [
        AdminAuditLogEntryOut(
            id=r.id,
            timestamp=r.timestamp,
            action=r.action,
            actor_user_id=r.actor_user_id,
            actor_name=r.actor_name,
            target_user_id=r.target_user_id,
            target_email=r.target_email,
            changes=json.loads(r.changes_json or "[]"),
        )
        for r in rows
    ]
    return AdminAuditLogPage(page=page, page_size=page_size, total_pages=total_pages, total_records=total_records, entries=entries)


@router.get("/settings", response_model=SystemSettingsOut)
def get_settings(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return _settings_out(_get_or_create_settings(db))


@router.patch("/settings", response_model=SystemSettingsOut)
def update_settings(
    body: SystemSettingsUpdateIn, db: Session = Depends(get_db), _admin: User = Depends(require_admin)
):
    settings = _get_or_create_settings(db)
    if body.auto_generate_employee_id is not None:
        settings.auto_generate_employee_id = body.auto_generate_employee_id
    if body.employee_id_year_mode is not None:
        settings.employee_id_year_mode = body.employee_id_year_mode
    if body.employee_id_fixed_year is not None:
        settings.employee_id_fixed_year = body.employee_id_fixed_year
    if body.system_name is not None:
        name = body.system_name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="System name can't be empty")
        settings.system_name = name
    if body.agency_name is not None:
        agency = body.agency_name.strip()
        if not agency:
            raise HTTPException(status_code=400, detail="Agency name can't be empty")
        settings.agency_name = agency
    if body.session_timeout_minutes is not None:
        if body.session_timeout_minutes <= 0:
            raise HTTPException(status_code=400, detail="Session timeout must be a positive number of minutes")
        settings.session_timeout_minutes = body.session_timeout_minutes
    if body.enforce_strong_passwords is not None:
        settings.enforce_strong_passwords = body.enforce_strong_passwords
    db.commit()
    db.refresh(settings)
    return _settings_out(settings)


LOGO_MAX_BYTES = 2 * 1024 * 1024  # 2MB
LOGO_OUTPUT_SIZE = 512  # square, matches the app's existing rounded-square logo chip
LOGO_ALLOWED_EXTENSIONS = {"png", "jpg", "jpeg", "svg"}


@router.post("/settings/logo", response_model=SystemSettingsOut)
async def upload_logo(
    file: UploadFile = File(...), db: Session = Depends(get_db), admin: User = Depends(require_admin)
):
    """Stores the logo as a base64 data URI directly in SystemSettings.logo_url
    -- see the column's comment in models.py for why (Render's filesystem is
    ephemeral, so a `public/uploads` file wouldn't survive the next deploy).
    Raster images (png/jpg) are center-cropped to a square and resized to
    LOGO_OUTPUT_SIZE so they fit the app's existing rounded-square logo chip
    without distortion; SVGs are vector and stored as-is."""
    extension = (file.filename or "").rsplit(".", 1)[-1].lower() if "." in (file.filename or "") else ""
    if extension not in LOGO_ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Logo must be a PNG, JPG, or SVG file")

    raw = await file.read()
    if len(raw) > LOGO_MAX_BYTES:
        raise HTTPException(status_code=400, detail="Logo must be 2MB or smaller")

    if extension == "svg":
        if b"<svg" not in raw.lower():
            raise HTTPException(status_code=400, detail="That doesn't look like a valid SVG file")
        data_url = f"data:image/svg+xml;base64,{base64.b64encode(raw).decode('ascii')}"
    else:
        try:
            image = Image.open(io.BytesIO(raw))
            image.load()
        except Exception:
            raise HTTPException(status_code=400, detail="Could not read that image file")
        image = image.convert("RGBA")
        width, height = image.size
        side = min(width, height)
        left = (width - side) // 2
        top = (height - side) // 2
        image = image.crop((left, top, left + side, top + side)).resize(
            (LOGO_OUTPUT_SIZE, LOGO_OUTPUT_SIZE), Image.LANCZOS
        )
        buf = io.BytesIO()
        image.save(buf, format="PNG")
        data_url = f"data:image/png;base64,{base64.b64encode(buf.getvalue()).decode('ascii')}"

    settings = _get_or_create_settings(db)
    settings.logo_url = data_url
    db.commit()
    db.refresh(settings)
    return _settings_out(settings)


@router.delete("/settings/logo", response_model=SystemSettingsOut)
def remove_logo(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    settings = _get_or_create_settings(db)
    settings.logo_url = None
    db.commit()
    db.refresh(settings)
    return _settings_out(settings)


@router.post("/settings/force-logout-all")
def force_logout_all(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Invalidates every outstanding session at once -- including the
    calling admin's own, since sessions are stateless signed JWTs with no
    per-session revocation list; bumping this shared epoch (checked by
    app/auth.py's get_current_user) is the only way to invalidate all of
    them together. Logged to the audit trail since it's a disruptive,
    system-wide action."""
    settings = _get_or_create_settings(db)
    settings.force_logout_epoch = datetime.now(timezone.utc).isoformat()
    _write_audit(db, admin, "force_logout_all", None, admin.email, [{"field": "sessions", "old": None, "new": "all revoked"}])
    db.commit()
    return {"ok": True}


@router.get("/settings/preview-employee-id")
def preview_employee_id(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """A likely-unique Employee ID for the Add Account form to display
    while auto-generate is on, before the account actually exists -- purely
    a preview. create_user below always generates (and re-checks
    uniqueness for) its own id at submit time regardless of what was
    previewed here, so the rare case of two admins previewing the same
    candidate seconds apart is harmless: whichever submits first wins it,
    the second's create_user call transparently generates a different one
    instead of failing."""
    settings = _get_or_create_settings(db)
    if not settings.auto_generate_employee_id:
        raise HTTPException(status_code=400, detail="Auto-generate is not enabled")
    return {"employee_id": _generate_employee_id(db, settings)}


@router.post("/users", response_model=AdminCreateUserOut)
def create_user(body: AdminCreateUserIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Admin never sets a password directly -- a strong temporary one is
    generated here and emailed to the new user (see app/email_utils.py),
    with must_change_password forcing them to set their own on first
    sign-in. The temp password is always returned to the admin too (by
    product decision, not just on email failure) so they can hand it over
    directly if needed -- never logged or stored anywhere past this
    response."""
    first_name = body.first_name.strip()
    last_name = body.last_name.strip()
    middle_name = body.middle_name.strip() if body.middle_name else None
    department = body.department.strip() if body.department else None
    email = normalize_email(body.email)
    if not first_name or not last_name:
        raise HTTPException(status_code=400, detail="First and last name are required")
    if "@" not in email:
        raise HTTPException(status_code=400, detail="A valid email is required")
    if db.query(User).filter(User.email == email).first() is not None:
        raise HTTPException(status_code=400, detail="An account with this email already exists")

    settings = _get_or_create_settings(db)
    if settings.auto_generate_employee_id:
        employee_id = _generate_employee_id(db, settings)
    else:
        employee_id = (body.employee_id or "").strip()
        if not employee_id:
            raise HTTPException(status_code=400, detail="Employee ID is required")
        if db.query(User).filter(User.employee_id == employee_id).first() is not None:
            raise HTTPException(status_code=400, detail="An account with this Employee ID already exists")

    name = _compose_name(first_name, middle_name, last_name)
    temp_password = generate_temp_password()
    now = datetime.now(timezone.utc).isoformat()
    user = User(
        google_id=None,
        password_hash=hash_password(temp_password),
        is_admin=body.is_admin,
        must_change_password=True,
        email=email,
        name=name,
        first_name=first_name,
        middle_name=middle_name,
        last_name=last_name,
        employee_id=employee_id,
        department=department,
        avatar_url=None,
        created_at=now,
        last_login_at=now,
    )
    db.add(user)
    db.flush()  # assigns user.id before the audit row references it
    _write_audit(
        db,
        admin,
        "create_user",
        user,
        email,
        [
            {"field": "name", "old": None, "new": name},
            {"field": "email", "old": None, "new": email},
            {"field": "employee_id", "old": None, "new": employee_id},
            {"field": "is_admin", "old": None, "new": str(body.is_admin)},
        ],
    )
    db.commit()
    db.refresh(user)

    email_sent = send_welcome_email(email, name, temp_password)
    out = _user_out(user)
    return AdminCreateUserOut(
        **out.model_dump(), temp_password=temp_password, email_sent=email_sent, email_configured=EMAIL_CONFIGURED
    )


@router.patch("/users/{user_id}", response_model=AdminUserOut)
def update_user(
    user_id: int, body: AdminUpdateUserIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)
):
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found")

    # Lockout guards: a demote/removal that would leave zero admins, or that
    # targets the caller's own account, is rejected outright rather than
    # trusting the admin UI alone to prevent it.
    if body.is_admin is False and user.id == admin.id:
        raise HTTPException(status_code=400, detail="You can't remove your own admin access")
    if body.is_admin is False and user.is_admin and _admin_count(db) <= 1:
        raise HTTPException(status_code=400, detail="Can't remove the last remaining admin")

    # Name parts: any of first/middle/last present in the request re-derives
    # the whole trio (falling back to the account's current value for
    # whichever part wasn't sent) so `name` is always recomposed from a
    # complete, consistent set rather than drifting if only one part changes.
    changes = []
    if body.first_name is not None or body.middle_name is not None or body.last_name is not None:
        first_name = (body.first_name if body.first_name is not None else user.first_name or "").strip()
        middle_name = (body.middle_name if body.middle_name is not None else user.middle_name or "").strip() or None
        last_name = (body.last_name if body.last_name is not None else user.last_name or "").strip()
        if not first_name or not last_name:
            raise HTTPException(status_code=400, detail="First and last name are required")
        name = _compose_name(first_name, middle_name, last_name)
        if name != user.name:
            changes.append({"field": "name", "old": user.name, "new": name})
        user.first_name = first_name
        user.middle_name = middle_name
        user.last_name = last_name
        user.name = name
    if body.employee_id is not None:
        employee_id = body.employee_id.strip()
        if not employee_id:
            raise HTTPException(status_code=400, detail="Employee ID is required")
        existing = db.query(User).filter(User.employee_id == employee_id, User.id != user.id).first()
        if existing is not None:
            raise HTTPException(status_code=400, detail="An account with this Employee ID already exists")
        if employee_id != user.employee_id:
            changes.append({"field": "employee_id", "old": user.employee_id, "new": employee_id})
        user.employee_id = employee_id
    if body.department is not None:
        department = body.department.strip() or None
        if department != user.department:
            changes.append({"field": "department", "old": user.department, "new": department})
        user.department = department
    if body.is_admin is not None and body.is_admin != user.is_admin:
        changes.append({"field": "is_admin", "old": str(user.is_admin), "new": str(body.is_admin)})
        user.is_admin = body.is_admin

    if changes:
        _write_audit(db, admin, "update_user", user, user.email, changes)
    db.commit()
    db.refresh(user)
    return _user_out(user)


@router.post("/users/{user_id}/reset-password", response_model=AdminResetPasswordOut)
def reset_password(user_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Same shape as account creation -- always a system-generated temp
    password (never admin-typed), emailed to the user, with
    must_change_password forcing them to set their own on next sign-in.
    Their previous password stops working immediately (overwritten, not
    kept as a fallback)."""
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if user.id == admin.id:
        raise HTTPException(
            status_code=400, detail="You can't reset your own password this way -- use Change Password in My Profile"
        )
    if not user.password_hash:
        raise HTTPException(status_code=400, detail="This account signs in with Google and has no password to reset")

    temp_password = generate_temp_password()
    user.password_hash = hash_password(temp_password)
    user.must_change_password = True
    _write_audit(
        db, admin, "reset_password", user, user.email, [{"field": "password", "old": None, "new": "(reset)"}]
    )
    db.commit()
    db.refresh(user)

    email_sent = send_password_reset_email(user.email, user.name, temp_password)
    return AdminResetPasswordOut(temp_password=temp_password, email_sent=email_sent, email_configured=EMAIL_CONFIGURED)


@router.patch("/users/{user_id}/status", response_model=AdminUserOut)
def update_user_status(
    user_id: int, body: UserStatusIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)
):
    """Deactivating blocks sign-in immediately -- both at the login
    endpoints (routers/auth.py) and for any session already open (see
    app/auth.py's get_current_user, which re-checks is_active on every
    request, not just at login time)."""
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="You can't deactivate your own account")
    if not body.is_active and user.is_admin and _admin_count(db) <= 1:
        raise HTTPException(status_code=400, detail="Can't deactivate the last remaining admin")

    if body.is_active != user.is_active:
        _write_audit(
            db,
            admin,
            "update_user",
            user,
            user.email,
            [{"field": "is_active", "old": str(user.is_active), "new": str(body.is_active)}],
        )
        user.is_active = body.is_active
    db.commit()
    db.refresh(user)
    return _user_out(user)


@router.delete("/users/{user_id}")
def delete_user(user_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="You can't delete your own account")
    if user.is_admin and _admin_count(db) <= 1:
        raise HTTPException(status_code=400, detail="Can't delete the last remaining admin")

    deleted_email = user.email
    # target_user_id left unset (not `user`) -- the row is about to be
    # deleted, and AdminAuditLogEntry has no FK to enforce, but recording
    # an id that will never resolve to a real account again is misleading;
    # target_email (captured above) is what makes this entry identifiable.
    _write_audit(db, admin, "delete_user", None, deleted_email, [{"field": "account", "old": "active", "new": "deleted"}])
    db.delete(user)
    try:
        db.commit()
    except IntegrityError:
        # WorkspaceShare rows reference this user (as owner, as the person
        # shared with, or as whoever sent the invite) with no ON DELETE
        # CASCADE -- a friendly 400 instead of letting the FK violation
        # surface as a raw 500.
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail="Can't delete this account: it has active workspace sharing. Remove sharing first.",
        )
    return {"ok": True}
