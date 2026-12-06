from typing import Literal

from pydantic import BaseModel


class GoogleAuthIn(BaseModel):
    id_token: str


class UserOut(BaseModel):
    id: int
    name: str
    email: str
    avatar_url: str | None = None
    is_admin: bool = False
    must_change_password: bool = False
    first_name: str | None = None
    middle_name: str | None = None
    last_name: str | None = None
    employee_id: str | None = None
    department: str | None = None


class MeOut(BaseModel):
    authenticated: bool
    user: UserOut | None = None


class LoginIn(BaseModel):
    email: str
    password: str


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str


class MyProfileUpdateIn(BaseModel):
    # Self-service -- deliberately excludes email (login identifier),
    # employee_id (office/HR-tracking data), and is_admin (a system role,
    # never self-assignable). Those three stay admin-only, via
    # /api/admin/users/{id} (require_admin).
    first_name: str | None = None
    middle_name: str | None = None
    last_name: str | None = None
    department: str | None = None


class AdminUserOut(BaseModel):
    id: int
    name: str
    email: str
    is_admin: bool
    is_active: bool
    has_password: bool
    has_google: bool
    must_change_password: bool
    first_name: str | None = None
    middle_name: str | None = None
    last_name: str | None = None
    employee_id: str | None = None
    department: str | None = None
    created_at: str
    last_login_at: str


class UserStatusIn(BaseModel):
    is_active: bool


class AdminCreateUserOut(AdminUserOut):
    # Always populated (by explicit product decision -- the admin sees and
    # can hand over every generated password, not only when the email
    # failed), but never logged or stored anywhere past this one response.
    temp_password: str
    email_sent: bool
    # Lets the frontend tell "email isn't set up at all" (email_configured
    # False -- expected, no warning needed) apart from "email IS set up but
    # this specific send failed" (True + email_sent False -- a real problem
    # worth a warning toast, not just silently falling back to the modal).
    email_configured: bool


class AdminCreateUserIn(BaseModel):
    first_name: str
    middle_name: str | None = None
    last_name: str
    # Optional: when SystemSettings.auto_generate_employee_id is on, the
    # frontend sends none and routers/admin.py generates one instead; the
    # "required if auto-generate is off" check lives there too, not here,
    # since this schema has no way to see the current setting.
    employee_id: str | None = None
    email: str
    department: str | None = None
    is_admin: bool = False


class SystemSettingsOut(BaseModel):
    auto_generate_employee_id: bool
    employee_id_year_mode: Literal["realtime", "fixed"]
    employee_id_fixed_year: int | None = None
    system_name: str
    agency_name: str
    session_timeout_minutes: int
    enforce_strong_passwords: bool
    logo_url: str | None = None


class SystemSettingsUpdateIn(BaseModel):
    auto_generate_employee_id: bool | None = None
    employee_id_year_mode: Literal["realtime", "fixed"] | None = None
    employee_id_fixed_year: int | None = None
    system_name: str | None = None
    agency_name: str | None = None
    session_timeout_minutes: int | None = None
    enforce_strong_passwords: bool | None = None


class PublicSettingsOut(BaseModel):
    """Unauthenticated subset of SystemSettings -- just the branding text
    and logo, which the login page needs before anyone has signed in.
    Deliberately excludes everything else in SystemSettings (session
    timeout, password policy, employee-id generation) -- those aren't
    meant for a visitor to see at all, let alone before signing in."""

    system_name: str
    agency_name: str
    logo_url: str | None = None


class AdminUpdateUserIn(BaseModel):
    # No email (changing a login identifier after the fact risks locking the
    # account out or colliding with another one) and no password (resetting
    # one is its own dedicated endpoint, POST /users/{id}/reset-password --
    # always system-generated, never admin-typed) -- see routers/admin.py.
    first_name: str | None = None
    middle_name: str | None = None
    last_name: str | None = None
    employee_id: str | None = None
    department: str | None = None
    is_admin: bool | None = None


class AdminResetPasswordOut(BaseModel):
    temp_password: str
    email_sent: bool
    email_configured: bool


class AdminAuditChange(BaseModel):
    field: str
    old: str | None = None
    new: str | None = None


class AdminAuditLogEntryOut(BaseModel):
    id: int
    timestamp: str
    action: Literal["create_user", "update_user", "delete_user", "reset_password", "force_logout_all"]
    actor_user_id: int | None
    actor_name: str | None
    target_user_id: int | None
    target_email: str | None
    changes: list[AdminAuditChange]


class AdminAuditLogPage(BaseModel):
    page: int
    page_size: int
    total_pages: int
    total_records: int
    entries: list[AdminAuditLogEntryOut]


class AdminStatsOut(BaseModel):
    total_users: int
    total_admins: int
    google_users: int
    password_users: int
    total_sections: int
    total_length_km: float
    workspaces_with_data: int
    total_uploads: int


class ShareIn(BaseModel):
    email: str
    role: Literal["viewer", "editor"]


class ShareRoleIn(BaseModel):
    role: Literal["viewer", "editor"]


class ShareOut(BaseModel):
    id: int
    email: str
    role: Literal["viewer", "editor"]
    name: str | None = None
    avatar_url: str | None = None
    pending: bool


class ShareableUserOut(BaseModel):
    """One entry in the Share modal's email-autocomplete list -- every
    OTHER registered account, so an owner can only pick an email
    create_or_update_share will actually accept."""

    id: int
    email: str
    name: str
    avatar_url: str | None = None


class ShareOwnerOut(BaseModel):
    user_id: int
    name: str
    email: str
    avatar_url: str | None = None


class SharesListOut(BaseModel):
    owner: ShareOwnerOut
    people: list[ShareOut]


class WorkspaceSwitchIn(BaseModel):
    # None (or omitted) switches back to the caller's own workspace.
    owner_user_id: int | None = None


class SharedWorkspaceOut(BaseModel):
    share_id: int
    owner_user_id: int
    owner_name: str
    owner_email: str
    owner_avatar_url: str | None = None
    role: Literal["viewer", "editor"]
    # Drives the avatar-dropdown "New" pill / muted role-change line (Part 3)
    # straight off the same list the switcher already renders, no second
    # fetch needed just for that.
    is_new: bool
    last_change: Literal["shared", "role_changed"] | None = None


class WorkspaceContextOut(BaseModel):
    mode: Literal["own", "shared"]
    role: Literal["owner", "editor", "viewer"]
    owner_user_id: int | None = None
    owner_name: str | None = None
    owner_email: str | None = None
    shared_with_me: list[SharedWorkspaceOut]
    # Set (once) when the active_workspace cookie named a workspace that's
    # no longer actually shared with this account -- the request already
    # fell back to "my data" silently; this is just what lets the frontend
    # tell the user why, with one info toast, instead of their view
    # changing with no explanation. Cleared cookie-side the same request
    # it's reported in, so it's never reported twice.
    access_removed_owner_name: str | None = None


class ShareNotificationOut(BaseModel):
    share_id: int
    owner_user_id: int
    owner_name: str
    owner_email: str
    owner_avatar_url: str | None = None
    role: Literal["viewer", "editor"]
    last_change: Literal["shared", "role_changed"] | None = None
    is_new: bool


class NotificationsOut(BaseModel):
    new_count: int
    items: list[ShareNotificationOut]


class MarkNotificationsSeenIn(BaseModel):
    # None (or omitted) marks every unseen share seen; a specific id marks
    # just that one (used when switching into that workspace).
    share_id: int | None = None


class RoadSummary(BaseModel):
    section_id: str
    road_name: str
    classification: str | None = None
    deo: str | None = None
    ld: str | None = None


class SegmentOut(BaseModel):
    id: int
    seq_no: int
    start_station: str
    end_station: str
    start_m: float
    end_m: float
    length_m: float
    irregular_km_post: bool
    num_lanes: int
    surface_type: str
    shoulder_left: str
    shoulder_right: str


class RoadDetail(BaseModel):
    section_id: str
    road_name: str
    classification: str | None = None
    deo: str | None = None
    ld: str | None = None
    total_length_m: float
    segments: list[SegmentOut]


class SegmentRecord(BaseModel):
    id: int
    index: int
    section_id: str
    road_name: str
    classification: str | None = None
    deo: str | None = None
    ld: str | None = None
    start_station: str
    end_station: str
    start_m: float
    end_m: float
    length_m: float
    irregular_km_post: bool
    num_lanes: int
    surface_type: str
    shoulder_left: str
    shoulder_right: str
    status: str


class SegmentsPage(BaseModel):
    page: int
    page_size: int
    total_pages: int
    total_records: int
    records: list[SegmentRecord]


class RowErrorOut(BaseModel):
    row: int
    field: str
    message: str


class RowWarningOut(BaseModel):
    row: int
    field: str
    message: str
    kind: str


class WarningGroupOut(BaseModel):
    kind: str
    label: str
    count: int


class RoadRejectionOut(BaseModel):
    section_id: str
    errors: list[RowErrorOut]


class RoadImportedOut(BaseModel):
    section_id: str
    road_name: str
    segment_count: int
    action: Literal["added", "replaced", "up_to_date"] = "added"
    warnings: list[RowWarningOut] = []
    warning_groups: list[WarningGroupOut] = []


class RoadSkippedOut(BaseModel):
    section_id: str
    road_name: str


class UploadResult(BaseModel):
    imported: list[RoadImportedOut]
    rejected: list[RoadRejectionOut]
    skipped: list[RoadSkippedOut] = []
    total_rows_processed: int
    ignored_columns: list[str]
    log_id: int | None = None
    # Grouped across every imported section, for one summary line in the
    # upload-result toast ("51 irregular km post · 184 gaps/overlaps · 1
    # blank shoulder") instead of one line per row.
    warning_groups: list[WarningGroupOut] = []


class RoadPreviewNew(BaseModel):
    section_id: str
    road_name: str
    segment_count: int
    total_length_m: float


class RoadPreviewDuplicate(BaseModel):
    section_id: str
    existing_road_name: str
    new_road_name: str
    name_changed: bool
    existing_segment_count: int
    existing_total_length_m: float
    existing_updated_at: str
    existing_source_file: str | None
    new_segment_count: int
    new_total_length_m: float


class UploadPreview(BaseModel):
    token: str
    source_file: str
    new_roads: list[RoadPreviewNew]
    duplicates: list[RoadPreviewDuplicate]
    rejected: list[RoadRejectionOut]
    total_rows_processed: int
    ignored_columns: list[str]


class UploadCommitIn(BaseModel):
    token: str
    decisions: dict[str, Literal["replace", "keep"]] = {}


class UploadCancelIn(BaseModel):
    token: str


class LogRoadDetail(BaseModel):
    section_id: str
    road_name: str
    action: Literal["added", "replaced", "kept_existing", "up_to_date", "rejected", "deleted", "edited"]
    segment_count: int | None = None
    change_summary: str | None = None
    rejection_reasons: list[str] = []
    warning_groups: list[WarningGroupOut] = []


class UploadLogOut(BaseModel):
    id: int
    timestamp: str
    kind: Literal["upload", "delete", "restore", "edit", "share"]
    status: Literal["completed", "cancelled", "failed"]
    file_name: str | None
    file_size: int | None
    total_rows: int | None
    error_message: str | None
    added_count: int
    replaced_count: int
    kept_count: int
    up_to_date_count: int
    rejected_count: int
    deleted_count: int
    edited_count: int
    details: list[LogRoadDetail]
    # "Who did it" (Part 5). user_id/actor_* are None for BOTH a guest
    # action and a pre-tracking workspace action -- is_guest_action is what
    # the frontend uses to tell those two "None" cases apart (Guest vs
    # Unknown) without re-deriving owner_type itself.
    is_guest_action: bool
    user_id: int | None = None
    actor_name: str | None = None
    actor_email: str | None = None
    actor_avatar_url: str | None = None


class AdminActivityEntryOut(UploadLogOut):
    # Whose workspace this happened in -- distinct from actor_name/
    # actor_email (UploadLogOut, who performed it), since an Editor's
    # action is logged under the Editor's own name but lands in the
    # OWNER's workspace (see app/scope.py's user_kwargs docstring).
    workspace_owner_name: str | None = None
    workspace_owner_email: str | None = None


class AdminActivityPage(BaseModel):
    page: int
    page_size: int
    total_pages: int
    total_records: int
    entries: list[AdminActivityEntryOut]


class LogUserOut(BaseModel):
    user_id: int
    name: str | None


class SegmentEditIn(BaseModel):
    num_lanes: int | None = None
    surface_type: str | None = None
    shoulder_left: str | None = None
    shoulder_right: str | None = None


class SegmentFieldChange(BaseModel):
    field: str
    old: str
    new: str


class SegmentEditOut(BaseModel):
    segment: SegmentRecord
    changes: list[SegmentFieldChange]


class UploadLogPage(BaseModel):
    page: int
    page_size: int
    total_pages: int
    total_records: int
    entries: list[UploadLogOut]


class RoadSummaryStat(BaseModel):
    section_id: str
    road_name: str
    deo: str | None = None
    total_length_m: float
    asphalt_length_m: float
    pct: int


class NetworkSummary(BaseModel):
    total_length_m: float
    asphalt_length_m: float
    pct: int
    roads: list[RoadSummaryStat]


class FilteredSegmentsSummary(BaseModel):
    total_length_m: float
    asphalt_length_m: float
    pct: int
    # Only set when a surface_type filter was applied -- the same filters'
    # total length WITHOUT that surface_type narrowing, so the frontend can
    # show "<Surface>: X km of Y km" (X = total_length_m here, Y = this).
    baseline_length_m: float | None = None


class LaneCountsOut(BaseModel):
    lanes: list[int]


# ===== Delete all / delete by district =====
# "Delete all data" (optionally scoped to one District) -- distinct from
# single-section DELETE /{section_id}, which is untouched by this.


class DistrictDeleteStat(BaseModel):
    deo: str
    sections: int
    segments: int
    total_length_m: float


class DeletePreviewOut(BaseModel):
    total_sections: int
    total_segments: int
    total_length_m: float
    districts: list[DistrictDeleteStat]


class DeleteAllResult(BaseModel):
    deleted_sections: int
    deleted_segments: int
    total_length_m: float


# ===== Backup / Restore =====
# A backup is a full snapshot of what's in the backend DB -- road data was
# never stored client-side, so this is what actually protects against the
# Render free-tier DB reset on every redeploy (not browser storage limits).

APP_NAME = "road-inventory-surface-diagram-system"
BACKUP_VERSION = 1


class BackupSegment(BaseModel):
    seq_no: int
    start_text: str
    end_text: str
    start_m: float
    end_m: float
    length_m: float
    irregular_km_post: bool
    num_lanes: int
    surface_type: str
    shoulder_left: str
    shoulder_right: str


class BackupRoad(BaseModel):
    section_id: str
    road_name: str
    classification: str | None = None
    deo: str | None = None
    ld: str | None = None
    updated_at: str
    uploaded_at: str | None = None
    source_file: str | None = None
    segment_count: int
    total_length_m: float
    segments: list[BackupSegment]


class BackupCounts(BaseModel):
    roads: int
    segments: int
    logs: int


class BackupDistrict(BaseModel):
    deo: str
    ld: str | None = None


class BackupExport(BaseModel):
    app_name: str = APP_NAME
    backup_version: int = BACKUP_VERSION
    exported_at: str
    # "all" (whole active workspace) or "district" (one DEO only) -- set by
    # GET /api/backup/export's optional ?district= param. Carried through
    # restore preview/commit so a district backup's "Replace this District"
    # mode knows which district to scope its delete to, without re-deriving
    # it from the (freeform) roads list.
    scope: Literal["all", "district"] = "all"
    district: BackupDistrict | None = None
    counts: BackupCounts
    roads: list[BackupRoad]
    upload_log: list[UploadLogOut] = []


class RestorePreviewIn(BaseModel):
    backup: BackupExport


class RestorePreview(BaseModel):
    token: str
    backup_exported_at: str
    backup_counts: BackupCounts
    current_counts: BackupCounts
    new_roads: list[RoadPreviewNew]
    duplicates: list[RoadPreviewDuplicate]


class RestoreCommitIn(BaseModel):
    token: str
    mode: Literal["replace_all", "merge"]
    decisions: dict[str, Literal["replace", "keep"]] = {}


class RestoreResult(BaseModel):
    added: int
    replaced: int
    kept: int
    total_roads: int
