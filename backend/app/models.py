from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from app.db import Base

# Main pavement surface, straight from DPWH's "Surface type" column.
SURFACE_TYPES = ("concrete", "asphalt", "gravel")
# Shoulder surface -- a superset of SURFACE_TYPES: shoulders can additionally
# be unpaved earth or have no shoulder at all ("none", which blank cells and
# the literal text "None" both normalize to).
SHOULDER_TYPES = ("gravel", "concrete", "asphalt", "earth", "none")

# Sentinel used for owner_id on every "workspace" row instead of NULL. SQL
# UNIQUE/PRIMARY KEY constraints treat every NULL as distinct from every
# other NULL, so two workspace rows with the same section_id and owner_id=NULL
# would NOT violate uniqueness -- '' (never a real guest_id, which is always
# a hex token) makes the composite key actually enforce one section_id per
# scope. Scope.owner_id itself stays None at the API/app layer (app/scope.py
# translates between the two at the DB boundary).
WORKSPACE_OWNER_ID = ""


class Road(Base):
    """One DPWH road section (what the source file calls "Section ID")."""

    __tablename__ = "roads"

    # Composite primary key -- section_id is NOT globally unique on its own,
    # only unique within one scope. Without owner_type/owner_id in the key,
    # a guest uploading the same sample file as the shared workspace (an
    # entirely expected, common case) would collide on section_id and corrupt
    # or block each other's data instead of staying isolated.
    section_id = Column(String, primary_key=True)
    owner_type = Column(String, primary_key=True, default="workspace", server_default="workspace")
    owner_id = Column(String, primary_key=True, default=WORKSPACE_OWNER_ID, server_default=WORKSPACE_OWNER_ID)
    road_name = Column(String, nullable=False)
    # DPWH classification/office columns -- one value per section (validated
    # consistent across every row of a section at import time; a section
    # with 2+ distinct DEO or LD values is rejected rather than guessed at).
    classification = Column(String, nullable=True)
    deo = Column(String, nullable=True)
    ld = Column(String, nullable=True)
    updated_at = Column(String, nullable=False)
    uploaded_at = Column(String, nullable=True)
    source_file = Column(String, nullable=True)
    segment_count = Column(Integer, nullable=False, default=0)
    total_length_m = Column(Float, nullable=False, default=0)

    segments = relationship(
        "RoadSegment",
        back_populates="road",
        cascade="all, delete-orphan",
        order_by="RoadSegment.seq_no",
    )


class RoadSegment(Base):
    __tablename__ = "road_segments"

    id = Column(Integer, primary_key=True, autoincrement=True)
    section_id = Column(String, nullable=False)
    owner_type = Column(String, nullable=False, default="workspace", server_default="workspace")
    owner_id = Column(String, nullable=False, default=WORKSPACE_OWNER_ID, server_default=WORKSPACE_OWNER_ID)
    seq_no = Column(Integer, nullable=False)
    # Original station text exactly as it appeared in the source file (e.g.
    # "K1259 + (-166)", "Chainage 105", "254") -- kept for display since the
    # parsed start_m/end_m lose the station's original notation.
    start_text = Column(String, nullable=False)
    end_text = Column(String, nullable=False)
    start_m = Column(Float, nullable=False)
    end_m = Column(Float, nullable=False)
    # end_m - start_m, except when that would be <= 0 (a bad km post in the
    # source data) -- then this is forced to 0 so totals aren't thrown off,
    # and irregular_km_post is set instead of rejecting the row.
    length_m = Column(Float, nullable=False)
    irregular_km_post = Column(Boolean, nullable=False, default=False)
    num_lanes = Column(Integer, nullable=False)
    surface_type = Column(String, nullable=False)
    shoulder_left = Column(String, nullable=False)
    shoulder_right = Column(String, nullable=False)
    source_row_number = Column(Integer, nullable=False)

    road = relationship("Road", back_populates="segments")

    __table_args__ = (
        ForeignKeyConstraint(
            ["section_id", "owner_type", "owner_id"],
            ["roads.section_id", "roads.owner_type", "roads.owner_id"],
            ondelete="CASCADE",
        ),
        UniqueConstraint("section_id", "owner_type", "owner_id", "seq_no", name="uq_section_seq"),
        CheckConstraint(f"surface_type IN {SURFACE_TYPES}", name="ck_surface_type"),
        CheckConstraint(f"shoulder_left IN {SHOULDER_TYPES}", name="ck_shoulder_left"),
        CheckConstraint(f"shoulder_right IN {SHOULDER_TYPES}", name="ck_shoulder_right"),
        Index("idx_segments_section_start", "section_id", "owner_type", "owner_id", "start_m"),
    )


class UploadLogEntry(Base):
    """One row per upload attempt or road deletion -- an audit trail kept in
    the same database as the road data it describes (not browser storage),
    so 'Write the log in the same transaction as the data save' is literally
    true, and the history is shared across whoever uses this office tool
    rather than stuck in one browser."""

    __tablename__ = "upload_log"

    id = Column(Integer, primary_key=True, autoincrement=True)
    timestamp = Column(String, nullable=False)
    kind = Column(String, nullable=False)  # "upload" | "delete" | "restore" | "edit"
    status = Column(String, nullable=False)  # "completed" | "cancelled" | "failed"
    file_name = Column(String, nullable=True)
    file_size = Column(Integer, nullable=True)
    total_rows = Column(Integer, nullable=True)
    error_message = Column(Text, nullable=True)
    added_count = Column(Integer, nullable=False, default=0)
    replaced_count = Column(Integer, nullable=False, default=0)
    kept_count = Column(Integer, nullable=False, default=0)
    up_to_date_count = Column(Integer, nullable=False, default=0)
    rejected_count = Column(Integer, nullable=False, default=0)
    deleted_count = Column(Integer, nullable=False, default=0)
    edited_count = Column(Integer, nullable=False, default=0)
    # JSON-encoded list of per-road detail dicts: section_id, road_name, action,
    # segment_count, change_summary, rejection_reasons. Kept as one blob
    # rather than a child table -- it's always read/written as a whole with
    # its parent entry, never queried independently.
    details_json = Column(Text, nullable=False, default="[]")
    # Same scoping as Road.owner_type/owner_id above -- a guest's own
    # upload-history entries, never visible to the shared workspace or to
    # other guests.
    owner_type = Column(String, nullable=False, default="workspace", server_default="workspace")
    owner_id = Column(String, nullable=False, default=WORKSPACE_OWNER_ID, server_default=WORKSPACE_OWNER_ID)
    # Who performed this action (Part 5). No FK constraint -- SQLite can't
    # add one via ALTER TABLE to an already-existing table, and this is an
    # audit trail, not a relation the app needs to join through. NULL here
    # means one of two things the UI tells apart via owner_type, not via
    # this column alone: owner_type='guest' -> "Guest" (no account to
    # attribute to); owner_type='workspace' -> "Unknown" (a workspace
    # action logged before this tracking existed). actor_name/email/
    # avatar_url are a snapshot of the user's profile AT THE TIME of the
    # action, not a live join to users -- so a later Google profile rename
    # doesn't rewrite history, and reading the log never needs a join.
    user_id = Column(Integer, nullable=True)
    actor_name = Column(String, nullable=True)
    actor_email = Column(String, nullable=True)
    actor_avatar_url = Column(String, nullable=True)


class PendingOperation(Base):
    """Server-side state for a two-step preview -> commit flow (restore from
    backup, Excel upload) -- the token a preview hands back to the client,
    and everything needed to actually perform the commit it was previewing.

    Deliberately a DB table, not an in-process dict: on Render's free tier
    the app can sleep/restart between a user previewing and clicking
    Confirm, and a commit landing while a PREVIOUS commit of the SAME token
    is still running (a double-click, or the user retrying after a
    confusing "expired" error) must never silently start a second,
    duplicate write. See app/pending_ops.py for the claim/replay logic
    built on top of this table -- the `status` transition pending ->
    running -> done is itself the concurrency guard (an atomic
    UPDATE ... WHERE status='pending', enforced by the database's own row
    locking, not by anything held in this process's memory), and `result_json`
    lets a second request for an already-done token replay the exact same
    success instead of erroring.

    payload_json/result_json are plain Text, same convention as
    UploadLogEntry.details_json above -- hand-serialized JSON, not
    SQLAlchemy's JSON column type (unused elsewhere in this codebase)."""

    __tablename__ = "pending_operations"

    token = Column(String, primary_key=True)
    kind = Column(String, nullable=False)  # "restore" | "upload"
    owner_type = Column(String, nullable=False)
    owner_id = Column(String, nullable=False)
    payload_json = Column(Text, nullable=False)
    status = Column(String, nullable=False, default="pending")  # pending | running | done | error
    result_json = Column(Text, nullable=True)
    error_detail = Column(Text, nullable=True)
    created_at = Column(String, nullable=False)
    expires_at = Column(String, nullable=False)
    completed_at = Column(String, nullable=True)

    __table_args__ = (Index("idx_pending_operations_expires", "expires_at"),)


class User(Base):
    """A signed-in account -- either a Google account (google_id set,
    password_hash None) or an admin-created email/password account
    (password_hash set, google_id None). A unique constraint on google_id
    still holds with it nullable: both SQLite and Postgres allow any number
    of NULLs in a unique column."""

    __tablename__ = "users"

    id = Column(Integer, primary_key=True, autoincrement=True)
    google_id = Column(String, nullable=True, unique=True)
    password_hash = Column(String, nullable=True)
    # System-wide role (can manage every account) -- unrelated to
    # Scope.role (owner/editor/viewer), which is a per-workspace sharing
    # permission; deliberately not named `role` to avoid confusing the two.
    is_admin = Column(Boolean, nullable=False, default=False)
    email = Column(String, nullable=False)
    name = Column(String, nullable=False)
    avatar_url = Column(String, nullable=True)
    created_at = Column(String, nullable=False)
    last_login_at = Column(String, nullable=False)
    # Set when an admin creates this account (a system-generated temporary
    # password was emailed to them) -- forces the change-password screen
    # (see app/auth.py's require_password_changed) before anything else in
    # the app is reachable. Never set for Google accounts.
    must_change_password = Column(Boolean, nullable=False, default=False)
    # Structured name parts, for admin tracking/filtering -- `name` above
    # stays the authoritative always-populated display string (composed
    # from these at create/edit time) so every existing place that already
    # reads user.name keeps working unchanged. Nullable even though the
    # admin-create form requires first/last: a Google sign-in only ever
    # gives a single `name` string (no structured parts to split reliably
    # across naming conventions), so these three are None for most Google
    # accounts and that's expected, not a data-quality bug.
    first_name = Column(String, nullable=True)
    middle_name = Column(String, nullable=True)
    last_name = Column(String, nullable=True)
    # Office/employee ID -- optional at the DB level for the same reason
    # (Google accounts have none), unique when present. Multiple NULLs are
    # allowed under a UNIQUE constraint by both SQLite and Postgres, same
    # as google_id above.
    employee_id = Column(String, nullable=True, unique=True)
    # Admin-controlled kill switch -- checked at both login (routers/
    # auth.py's auth_login/auth_google) and on every subsequent request
    # (app/auth.py's get_current_user), so deactivating someone ends an
    # already-open session immediately rather than only blocking their
    # NEXT sign-in attempt.
    is_active = Column(Boolean, nullable=False, default=True)
    department = Column(String, nullable=True)


class AdminAuditLogEntry(Base):
    """One row per admin-management action (create/update/delete a user
    account) -- distinct from UploadLogEntry, which tracks road-data
    actions. No FK on actor/target user ids (same reasoning as
    UploadLogEntry.user_id): a deleted account must not make its own audit
    trail disappear or fail to write."""

    __tablename__ = "admin_audit_log"

    id = Column(Integer, primary_key=True, autoincrement=True)
    timestamp = Column(String, nullable=False)
    action = Column(String, nullable=False)  # "create_user" | "update_user" | "delete_user"
    actor_user_id = Column(Integer, nullable=True)
    actor_name = Column(String, nullable=True)
    target_user_id = Column(Integer, nullable=True)
    target_email = Column(String, nullable=True)
    # JSON-encoded list of {"field": ..., "old": ..., "new": ...} dicts --
    # same shape/reasoning as UploadLogEntry.details_json (always read/
    # written as a whole with its parent row).
    changes_json = Column(Text, nullable=False, default="[]")


class SystemSettings(Base):
    """Single-row table (id is always 1) for admin-configurable system
    behavior -- currently just the Employee ID auto-generation policy. A
    dedicated table rather than a generic key-value/JSON blob because
    there's exactly one small, fixed set of fields right now; that would
    just add a serialize/validate step with no real flexibility benefit at
    this size. Row is created lazily on first read/write (see
    routers/admin.py's _get_or_create_settings), not at startup, so a
    fresh deploy doesn't need its own bootstrap step alongside the admin
    account's."""

    __tablename__ = "system_settings"

    id = Column(Integer, primary_key=True, default=1)
    auto_generate_employee_id = Column(Boolean, nullable=False, default=False)
    # "realtime" -> use the server's current year at generation time;
    # "fixed" -> always use employee_id_fixed_year.
    employee_id_year_mode = Column(String, nullable=False, default="realtime")
    employee_id_fixed_year = Column(Integer, nullable=True)
    # Branding shown on the login page, header, and admin sidebar -- exposed
    # pre-auth via GET /api/settings/public (unlike the rest of this table,
    # which is admin-only), since the login page needs it before anyone has
    # signed in.
    system_name = Column(String, nullable=False, default="Road Inventory & Surface Diagram System")
    agency_name = Column(String, nullable=False, default="Road Inventory Management")
    # Minutes until a new session cookie/JWT expires -- read by
    # routers/auth.py's login endpoints when ISSUING a token; changing this
    # only affects sessions created AFTER the change, never retroactively
    # shortens one already issued (its `exp` is already baked into the JWT).
    session_timeout_minutes = Column(Integer, nullable=False, default=120)
    # When on, POST /api/auth/change-password additionally requires an
    # uppercase letter, a number, and a special character (the same
    # criteria the frontend's checklist already shows as "recommended" --
    # this just makes them mandatory). Admin-created/reset accounts are
    # unaffected: their temp password is always system-generated and
    # already satisfies all of this regardless of the setting.
    enforce_strong_passwords = Column(Boolean, nullable=False, default=False)
    # ISO timestamp set by POST /api/admin/settings/force-logout-all.
    # get_current_user treats any token whose `iat` predates this as
    # invalid -- the only way to invalidate every outstanding session at
    # once without a per-session revocation list, since sessions are
    # otherwise stateless signed JWTs.
    force_logout_epoch = Column(String, nullable=True)
    # Admin-uploaded custom logo, stored as a `data:image/...;base64,...`
    # URI directly in this column rather than as a file under
    # backend/public/uploads -- Render's free-tier (and even paid,
    # disk-less) web services have an EPHEMERAL filesystem, so anything
    # written to local disk disappears on the next deploy/restart. This
    # app already keeps everything else in Postgres/Neon, so storing the
    # (small, resized-to-512x512) logo as base64 here means it survives
    # redeploys with no extra infrastructure. See routers/admin.py's
    # upload_logo for the resize/encode step.
    logo_url = Column(Text, nullable=True)


class WorkspaceShare(Base):
    """Grants one other Google account Viewer/Editor access to a workspace
    owner's data (Google-Sheets-style sharing) -- the owner themselves needs
    no row here, they always have full access to their own owner_id.

    user_id starts NULL when the owner shares with an email that hasn't
    signed in yet (a "pending invite"): the row still exists and already
    carries the role, it just can't be matched to anyone's session until
    that email actually signs in, at which point app/routers/auth.py
    resolves every pending row for that email to the new user_id. Kept
    NULL rather than deleting-and-recreating the row on activation so the
    original invited_email/role/created_at survive unchanged.

    invited_email is stored lowercased (see app/scope.py's
    normalize_email) so matching a freshly-signed-in Google account's email
    is a plain equality check, not a per-query LOWER() call."""

    __tablename__ = "workspace_shares"

    id = Column(Integer, primary_key=True, autoincrement=True)
    owner_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    invited_email = Column(String, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    role = Column(String, nullable=False)  # "viewer" | "editor"
    invited_by_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(String, nullable=False)
    updated_at = Column(String, nullable=False)
    # NULL = "new"/unseen by the recipient -- set the moment they switch into
    # this workspace, or explicitly mark the whole notification list seen
    # (closing the avatar dropdown). Reset to NULL (re-flagged as new) on a
    # role change, not just on first share -- last_change says which kind of
    # "new" it is, since the badge/dropdown/toast all read differently for
    # a brand-new share vs. an existing one's role changing.
    seen_at = Column(String, nullable=True)
    last_change = Column(String, nullable=True)  # "shared" | "role_changed" | NULL

    __table_args__ = (
        # One share row per (owner, invited email) -- re-sharing with the
        # same email updates this row's role instead of creating a second,
        # conflicting grant.
        UniqueConstraint("owner_user_id", "invited_email", name="uq_workspace_share_owner_email"),
        CheckConstraint("role IN ('viewer', 'editor')", name="ck_workspace_share_role"),
        CheckConstraint(
            "last_change IS NULL OR last_change IN ('shared', 'role_changed')", name="ck_workspace_share_last_change"
        ),
        Index("idx_workspace_shares_user_id", "user_id"),
        Index("idx_workspace_shares_owner", "owner_user_id"),
    )
