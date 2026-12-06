import logging
import os
from datetime import datetime, timezone
from pathlib import Path

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session
from starlette.responses import FileResponse, JSONResponse

from app import config  # noqa: F401 -- loads backend/.env before the os.environ reads below (this app, db, auth)
from app.auth import hash_password
from app.db import IS_SQLITE, Base, SessionLocal, engine, ensure_schema, get_db
from app.email_utils import EMAIL_CONFIGURED
from app.models import SystemSettings, User
from app.routers import admin, auth, backup, roads, workspace
from app.schemas import PublicSettingsOut

Base.metadata.create_all(bind=engine)
ensure_schema()

GOOGLE_CLIENT_ID_CONFIGURED = bool(os.environ.get("GOOGLE_CLIENT_ID"))
SESSION_SECRET_CONFIGURED = bool(os.environ.get("SESSION_SECRET"))
# Values are never logged -- only whether each var is present, so this is
# safe to leave in production logs.
print(f"GOOGLE_CLIENT_ID configured: {'yes' if GOOGLE_CLIENT_ID_CONFIGURED else 'no'}")
print(f"SESSION_SECRET configured: {'yes' if SESSION_SECRET_CONFIGURED else 'no'}")
print(f"SMTP (welcome emails) configured: {'yes' if EMAIL_CONFIGURED else 'no'}")


def _ensure_bootstrap_admin():
    """Creates the first admin account from ADMIN_EMAIL/ADMIN_PASSWORD, only
    if no account with that email exists yet -- solves the chicken-and-egg
    problem of needing an admin to create the first admin. Idempotent and
    silent on every later startup (never overwrites an already-existing
    admin's password, so it's safe to leave these env vars set permanently),
    same philosophy as GOOGLE_CLIENT_ID/SESSION_SECRET above."""
    email = os.environ.get("ADMIN_EMAIL")
    password = os.environ.get("ADMIN_PASSWORD")
    if not email or not password:
        return
    from app.scope import normalize_email  # local import -- avoids a load-order cycle

    db = SessionLocal()
    try:
        email = normalize_email(email)
        if db.query(User).filter(User.email == email).first() is not None:
            return
        now = datetime.now(timezone.utc).isoformat()
        db.add(
            User(
                google_id=None,
                password_hash=hash_password(password),
                is_admin=True,
                email=email,
                name="Admin",
                avatar_url=None,
                created_at=now,
                last_login_at=now,
            )
        )
        db.commit()
        print(f"Bootstrap admin created: {email}")
    finally:
        db.close()


_ensure_bootstrap_admin()

app = FastAPI(title="Road Inventory & Surface Diagram System")

app.add_middleware(
    CORSMiddleware,
    # Only matters for local dev, where the Vite dev server (5173) and the
    # backend (8000) are different origins -- in production the built
    # frontend is served by this same app (see FRONTEND_DIST below), so
    # there's no cross-origin request to allow. allow_credentials requires
    # an explicit origin list (no "*"), since auth now relies on cookies.
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(roads.router)
app.include_router(backup.router)
app.include_router(auth.router)
app.include_router(workspace.router)
app.include_router(admin.router)

_logger = logging.getLogger("app")


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    """FastAPI's own default for an exception that escapes a route handler
    (anything that isn't an HTTPException, which it already turns into a
    proper JSON response on its own) is a bare "Internal Server Error" text
    body -- unhelpful to the user and, worse, a dead end for debugging since
    nothing about the failure is written anywhere. This logs the full
    traceback server-side (exc_info=exc, so it prints the real stack, not
    just the exception's str()) and returns one generic, friendly message
    instead -- the real detail belongs in the server log, not the response
    body, so a bug's internals are never exposed to whoever hit it."""
    _logger.error("Unhandled exception on %s %s", request.method, request.url.path, exc_info=exc)
    return JSONResponse(status_code=500, content={"detail": "Something went wrong on our end. Please try again."})


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "auth_configured": GOOGLE_CLIENT_ID_CONFIGURED,
        "email_configured": EMAIL_CONFIGURED,
        # Lets a deploy be confirmed as actually using the configured
        # DATABASE_URL (Postgres) rather than silently falling back to the
        # local SQLite file -- no secret in this, just which engine.
        "database": "sqlite" if IS_SQLITE else "postgres",
    }


@app.get("/api/settings/public", response_model=PublicSettingsOut)
def public_settings(db: Session = Depends(get_db)):
    """Unauthenticated -- the login page needs the system/agency name and
    logo BEFORE anyone has signed in, so it can't go through the
    admin-gated /api/admin/settings. Returns the column defaults if no
    settings row exists yet (a fresh deploy where no admin has ever opened
    Settings)."""
    settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
    if settings is None:
        # Matches SystemSettings.system_name/agency_name's own column
        # defaults -- duplicated as plain strings here rather than
        # introspecting the Column object, which is needlessly fragile for
        # two literals that essentially never change.
        return {
            "system_name": "Road Inventory & Surface Diagram System",
            "agency_name": "Road Inventory Management",
            "logo_url": None,
        }
    return {
        "system_name": settings.system_name,
        "agency_name": settings.agency_name,
        "logo_url": settings.logo_url,
    }


# Serve the built React app (frontend/dist) when present, so the whole
# system runs as a single process/URL in production/hosted deployments.
# In local dev, the frontend runs separately via its own Vite dev server
# instead, so `dist` won't exist and this block is skipped.
FRONTEND_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{full_path:path}")
    def serve_frontend(full_path: str):
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
