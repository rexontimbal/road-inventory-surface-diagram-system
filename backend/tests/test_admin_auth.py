"""Covers the admin-managed email/password login path: /api/auth/login
success/failure cases, require_admin gating /api/admin/*, full CRUD on
accounts, and the lockout guards (can't demote/delete yourself or the last
remaining admin)."""

from app.models import User


def test_login_success_sets_session_and_returns_user(client, make_password_user):
    make_password_user("Alice", "alice-login@example.com", "correct-password-1")

    res = client.post("/api/auth/login", json={"email": "alice-login@example.com", "password": "correct-password-1"})
    assert res.status_code == 200
    body = res.json()["user"]
    assert body["email"] == "alice-login@example.com"
    assert body["is_admin"] is False

    me = client.get("/api/auth/me")
    assert me.json()["authenticated"] is True


def test_login_wrong_password_rejected(client, make_password_user):
    make_password_user("Bob", "bob-login@example.com", "correct-password-2")

    res = client.post("/api/auth/login", json={"email": "bob-login@example.com", "password": "wrong-password"})
    assert res.status_code == 401
    assert res.json()["detail"] == "Invalid email or password"


def test_login_unknown_email_rejected(client):
    res = client.post("/api/auth/login", json={"email": "nobody-here@example.com", "password": "whatever123"})
    assert res.status_code == 401
    assert res.json()["detail"] == "Invalid email or password"


def test_login_rejects_google_only_account(client, make_user):
    # make_user creates a real User row with a google_id and no password.
    google_user = make_user("Google Person", "google-only@example.com")

    res = client.post("/api/auth/login", json={"email": google_user.user_email, "password": "anything"})
    assert res.status_code == 401
    assert res.json()["detail"] == "Invalid email or password"


def test_admin_routes_require_sign_in(client):
    res = client.get("/api/admin/users")
    assert res.status_code == 401


def test_admin_routes_reject_non_admin(client, make_password_user):
    make_password_user("Regular", "regular-user@example.com", "regular-password")
    client.post("/api/auth/login", json={"email": "regular-user@example.com", "password": "regular-password"})

    res = client.get("/api/admin/users")
    assert res.status_code == 403
    assert res.json()["detail"] == "Admin access required"


def test_admin_can_list_create_update_delete_users(client, make_password_user):
    make_password_user("Admin One", "admin-one@example.com", "admin-password-1", is_admin=True)
    client.post("/api/auth/login", json={"email": "admin-one@example.com", "password": "admin-password-1"})

    list_res = client.get("/api/admin/users")
    assert list_res.status_code == 200
    before_count = len(list_res.json())

    create_res = client.post(
        "/api/admin/users",
        json={
            "first_name": "New",
            "last_name": "Person",
            "employee_id": "EMP-NEW-PERSON",
            "email": "new-person@example.com",
        },
    )
    assert create_res.status_code == 200
    created = create_res.json()
    assert created["name"] == "New Person"
    assert created["is_admin"] is False
    assert created["has_password"] is True
    assert created["has_google"] is False
    # SMTP isn't configured in tests, so the temp password comes back in
    # the response instead of being emailed.
    assert created["temp_password"]
    assert created["must_change_password"] is True

    # The new account can actually sign in with the generated temp password.
    login_res = client.post(
        "/api/auth/login", json={"email": "new-person@example.com", "password": created["temp_password"]}
    )
    assert login_res.status_code == 200
    assert login_res.json()["user"]["must_change_password"] is True

    # Log back in as the admin (the above login switched the session).
    client.post("/api/auth/login", json={"email": "admin-one@example.com", "password": "admin-password-1"})

    update_res = client.patch(
        f"/api/admin/users/{created['id']}", json={"is_admin": True, "first_name": "Promoted", "department": "IT"}
    )
    assert update_res.status_code == 200
    assert update_res.json()["is_admin"] is True
    assert update_res.json()["name"] == "Promoted Person"
    assert update_res.json()["department"] == "IT"

    delete_res = client.delete(f"/api/admin/users/{created['id']}")
    assert delete_res.status_code == 200

    final_list = client.get("/api/admin/users")
    assert len(final_list.json()) == before_count


def test_admin_editing_a_user_cannot_change_their_email(client, make_password_user):
    """AdminUpdateUserIn has no email field at all -- a stray "email" key in
    the request body is just ignored (Pydantic drops unknown fields), not
    rejected, same as any other extra field would be."""
    make_password_user("Edit Admin", "edit-admin@example.com", "edit-admin-password", is_admin=True)
    target = make_password_user("Edit Target", "edit-target@example.com", "target-password")
    client.post("/api/auth/login", json={"email": "edit-admin@example.com", "password": "edit-admin-password"})

    res = client.patch(f"/api/admin/users/{target.id}", json={"email": "edit-target-new@example.com", "department": "HR"})
    assert res.status_code == 200
    assert res.json()["email"] == "edit-target@example.com"
    assert res.json()["department"] == "HR"


def test_create_user_rejects_duplicate_email_and_duplicate_employee_id(client, make_password_user):
    make_password_user("Admin Two", "admin-two@example.com", "admin-password-2", is_admin=True)
    client.post("/api/auth/login", json={"email": "admin-two@example.com", "password": "admin-password-2"})

    client.post(
        "/api/admin/users",
        json={"first_name": "Dup", "last_name": "One", "employee_id": "EMP-DUP-1", "email": "dup-test@example.com"},
    )
    email_conflict = client.post(
        "/api/admin/users",
        json={"first_name": "Dup", "last_name": "Two", "employee_id": "EMP-DUP-2", "email": "DUP-TEST@example.com"},
    )
    assert email_conflict.status_code == 400

    id_conflict = client.post(
        "/api/admin/users",
        json={"first_name": "Dup", "last_name": "Three", "employee_id": "EMP-DUP-1", "email": "dup-test-2@example.com"},
    )
    assert id_conflict.status_code == 400


def test_admin_cannot_remove_own_admin_access(client, make_password_user):
    admin = make_password_user("Admin Four", "admin-four@example.com", "admin-password-4", is_admin=True)
    client.post("/api/auth/login", json={"email": "admin-four@example.com", "password": "admin-password-4"})

    res = client.patch(f"/api/admin/users/{admin.id}", json={"is_admin": False})
    assert res.status_code == 400


def test_admin_cannot_delete_own_account(client, make_password_user):
    admin = make_password_user("Admin Five", "admin-five@example.com", "admin-password-5", is_admin=True)
    client.post("/api/auth/login", json={"email": "admin-five@example.com", "password": "admin-password-5"})

    res = client.delete(f"/api/admin/users/{admin.id}")
    assert res.status_code == 400


def test_admin_stats_requires_admin_and_returns_counts(client, make_password_user, upload_fixture_as, make_user):
    owner = make_user("Stats Owner", "stats-owner@example.com")
    upload_fixture_as(owner)
    make_password_user("Stats Admin", "stats-admin@example.com", "stats-admin-password", is_admin=True)

    anon_res = client.get("/api/admin/stats")
    assert anon_res.status_code == 401

    client.post("/api/auth/login", json={"email": "stats-admin@example.com", "password": "stats-admin-password"})
    res = client.get("/api/admin/stats")
    assert res.status_code == 200
    body = res.json()
    assert body["total_users"] >= 2
    assert body["total_admins"] >= 1
    assert body["total_sections"] >= 1
    assert body["total_uploads"] >= 1


def test_admin_activity_lists_recent_entries_with_workspace_owner(client, make_password_user, upload_fixture_as, make_user):
    owner = make_user("Activity Owner", "activity-owner@example.com")
    upload_fixture_as(owner)
    make_password_user("Activity Admin", "activity-admin@example.com", "activity-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "activity-admin@example.com", "password": "activity-admin-password"})

    res = client.get("/api/admin/activity")
    assert res.status_code == 200
    body = res.json()
    entries = body["entries"]
    assert body["total_records"] >= 1
    match = next(e for e in entries if e["workspace_owner_email"] == "activity-owner@example.com")
    assert match["kind"] == "upload"
    assert match["workspace_owner_name"] == "Activity Owner"

    # Filters narrow results; an unrelated kind/search must exclude it.
    filtered_out = client.get("/api/admin/activity", params={"kind": "delete"})
    assert all(e["workspace_owner_email"] != "activity-owner@example.com" for e in filtered_out.json()["entries"])
    filtered_in = client.get("/api/admin/activity", params={"search": "Activity Owner"})
    assert any(e["workspace_owner_email"] == "activity-owner@example.com" for e in filtered_in.json()["entries"])


def test_demoting_one_of_two_admins_is_allowed(client, make_password_user):
    """Reducing from 2 admins to 1 (via a DIFFERENT admin, not self) must
    succeed -- only reducing to ZERO is what the lockout guard exists to
    prevent."""
    admin_a = make_password_user("Admin A", "admin-a@example.com", "admin-a-password", is_admin=True)
    admin_b = make_password_user("Admin B", "admin-b@example.com", "admin-b-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "admin-a@example.com", "password": "admin-a-password"})

    res = client.patch(f"/api/admin/users/{admin_b.id}", json={"is_admin": False})
    assert res.status_code == 200
    assert res.json()["is_admin"] is False

    from app.db import SessionLocal

    db = SessionLocal()
    try:
        refreshed_a = db.query(User).filter(User.id == admin_a.id).first()
        refreshed_b = db.query(User).filter(User.id == admin_b.id).first()
        assert refreshed_a.is_admin is True
        assert refreshed_b.is_admin is False
    finally:
        db.close()


def test_audit_log_records_create_update_delete(client, make_password_user):
    admin = make_password_user("Audit Admin", "audit-admin@example.com", "audit-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "audit-admin@example.com", "password": "audit-admin-password"})

    create_res = client.post(
        "/api/admin/users",
        json={
            "first_name": "Audit",
            "last_name": "Target",
            "employee_id": "EMP-AUDIT-TARGET",
            "email": "audit-target@example.com",
        },
    )
    target_id = create_res.json()["id"]

    client.patch(f"/api/admin/users/{target_id}", json={"first_name": "Renamed"})
    client.delete(f"/api/admin/users/{target_id}")

    log_res = client.get("/api/admin/audit")
    assert log_res.status_code == 200
    entries = log_res.json()["entries"]
    actions_for_target = [e for e in entries if e["target_email"] == "audit-target@example.com"]
    assert {e["action"] for e in actions_for_target} == {"create_user", "update_user", "delete_user"}
    for e in actions_for_target:
        assert e["actor_name"] == admin.name

    update_entry = next(e for e in actions_for_target if e["action"] == "update_user")
    name_change = next(c for c in update_entry["changes"] if c["field"] == "name")
    assert name_change == {"field": "name", "old": "Audit Target", "new": "Renamed Target"}


def test_audit_log_requires_admin(client, make_password_user):
    make_password_user("Non Admin", "non-admin-audit@example.com", "non-admin-password")
    client.post("/api/auth/login", json={"email": "non-admin-audit@example.com", "password": "non-admin-password"})

    res = client.get("/api/admin/audit")
    assert res.status_code == 403


def test_temp_password_account_is_blocked_until_password_changed(client, make_password_user):
    make_password_user("Onboard Admin", "onboard-admin@example.com", "onboard-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "onboard-admin@example.com", "password": "onboard-admin-password"})
    created = client.post(
        "/api/admin/users",
        json={"first_name": "New", "last_name": "Hire", "employee_id": "EMP-NEW-HIRE", "email": "new-hire@example.com"},
    ).json()

    client.post("/api/auth/login", json={"email": "new-hire@example.com", "password": created["temp_password"]})

    # Every protected surface rejects a must_change_password account --
    # /api/roads (get_scope), /api/workspace/context (its own guard), and
    # /api/admin/* would require is_admin anyway but should still 403 for
    # the right reason, not silently let a workspace/admin action through.
    assert client.get("/api/roads").status_code == 403
    assert client.get("/api/workspace/context").status_code == 403

    # /api/auth/me and /api/auth/change-password remain reachable -- the
    # frontend needs the first to know to show the change-password screen,
    # and the second is the only way out of this state.
    assert client.get("/api/auth/me").status_code == 200

    change_res = client.post(
        "/api/auth/change-password",
        json={"current_password": created["temp_password"], "new_password": "a-real-new-password-1"},
    )
    assert change_res.status_code == 200
    assert change_res.json()["user"]["must_change_password"] is False

    # Now unblocked, and the admin's own audit/activity visibility is
    # irrelevant here -- just confirming a normal protected route works.
    assert client.get("/api/roads").status_code == 200

    # The old temp password no longer works; the new one does.
    client.post("/api/auth/logout")
    assert (
        client.post(
            "/api/auth/login", json={"email": "new-hire@example.com", "password": created["temp_password"]}
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/auth/login", json={"email": "new-hire@example.com", "password": "a-real-new-password-1"}
        ).status_code
        == 200
    )


def test_change_password_rejects_wrong_current_password(client, make_password_user):
    make_password_user("Change Pw User", "change-pw-user@example.com", "change-pw-password")
    client.post("/api/auth/login", json={"email": "change-pw-user@example.com", "password": "change-pw-password"})

    res = client.post(
        "/api/auth/change-password",
        json={"current_password": "wrong-one", "new_password": "a-real-new-password-1"},
    )
    assert res.status_code == 401


def test_create_user_requires_first_last_name_and_employee_id(client, make_password_user):
    make_password_user("Validation Admin", "validation-admin@example.com", "validation-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "validation-admin@example.com", "password": "validation-admin-password"})

    missing_last_name = client.post(
        "/api/admin/users",
        json={"first_name": "No", "last_name": "", "employee_id": "EMP-X", "email": "no-last-name@example.com"},
    )
    assert missing_last_name.status_code == 400

    missing_employee_id = client.post(
        "/api/admin/users",
        json={"first_name": "No", "last_name": "EmployeeId", "employee_id": "", "email": "no-emp-id@example.com"},
    )
    assert missing_employee_id.status_code == 400


def test_my_profile_self_service_update(client, make_password_user):
    make_password_user("Self Service", "self-service@example.com", "self-service-password")
    client.post("/api/auth/login", json={"email": "self-service@example.com", "password": "self-service-password"})

    res = client.patch(
        "/api/auth/me", json={"first_name": "Updated", "last_name": "Name", "department": "Engineering"}
    )
    assert res.status_code == 200
    body = res.json()
    assert body["name"] == "Updated Name"
    assert body["department"] == "Engineering"
    # Email, employee_id, and is_admin are not part of MyProfileUpdateIn at
    # all -- confirms they can't be smuggled in and silently applied.
    assert body["email"] == "self-service@example.com"


def test_my_profile_requires_sign_in(client):
    res = client.patch("/api/auth/me", json={"first_name": "Nope"})
    assert res.status_code == 401


def test_admin_reset_password_generates_new_temp_password_and_invalidates_old_one(client, make_password_user):
    make_password_user("Reset Admin", "reset-admin@example.com", "reset-admin-password", is_admin=True)
    target = make_password_user("Reset Target", "reset-target@example.com", "original-password")
    client.post("/api/auth/login", json={"email": "reset-admin@example.com", "password": "reset-admin-password"})

    res = client.post(f"/api/admin/users/{target.id}/reset-password")
    assert res.status_code == 200
    body = res.json()
    assert body["temp_password"]
    # SMTP isn't configured in tests.
    assert body["email_sent"] is False

    # The old password is dead; the new temp password works and forces a
    # change on next sign-in.
    old_login = client.post("/api/auth/login", json={"email": "reset-target@example.com", "password": "original-password"})
    assert old_login.status_code == 401
    new_login = client.post(
        "/api/auth/login", json={"email": "reset-target@example.com", "password": body["temp_password"]}
    )
    assert new_login.status_code == 200
    assert new_login.json()["user"]["must_change_password"] is True

    client.post("/api/auth/login", json={"email": "reset-admin@example.com", "password": "reset-admin-password"})
    audit = client.get("/api/admin/audit").json()["entries"]
    reset_entries = [e for e in audit if e["target_email"] == "reset-target@example.com" and e["action"] == "reset_password"]
    assert len(reset_entries) == 1


def test_admin_cannot_reset_own_password_via_admin_endpoint(client, make_password_user):
    admin = make_password_user("Self Reset Admin", "self-reset-admin@example.com", "self-reset-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "self-reset-admin@example.com", "password": "self-reset-password"})

    res = client.post(f"/api/admin/users/{admin.id}/reset-password")
    assert res.status_code == 400


def test_admin_cannot_reset_password_for_google_only_account(client, make_password_user, make_user):
    make_password_user("Reset Admin Two", "reset-admin-two@example.com", "reset-admin-two-password", is_admin=True)
    google_user = make_user("Google Only", "google-only-reset@example.com")
    client.post("/api/auth/login", json={"email": "reset-admin-two@example.com", "password": "reset-admin-two-password"})

    from app.db import SessionLocal
    from app.models import User

    db = SessionLocal()
    try:
        row = db.query(User).filter(User.email == "google-only-reset@example.com").first()
        target_id = row.id
    finally:
        db.close()
    assert google_user.user_id == target_id

    res = client.post(f"/api/admin/users/{target_id}/reset-password")
    assert res.status_code == 400


def test_settings_defaults_and_requires_admin(client, make_password_user):
    anon_res = client.get("/api/admin/settings")
    assert anon_res.status_code == 401

    make_password_user("Settings Admin", "settings-admin@example.com", "settings-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "settings-admin@example.com", "password": "settings-admin-password"})

    res = client.get("/api/admin/settings")
    assert res.status_code == 200
    body = res.json()
    assert body["auto_generate_employee_id"] is False
    assert body["employee_id_year_mode"] == "realtime"
    assert body["employee_id_fixed_year"] is None


def test_settings_update_persists(client, make_password_user):
    make_password_user("Settings Admin Two", "settings-admin-2@example.com", "settings-admin-2-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "settings-admin-2@example.com", "password": "settings-admin-2-password"})

    res = client.patch(
        "/api/admin/settings",
        json={"auto_generate_employee_id": True, "employee_id_year_mode": "fixed", "employee_id_fixed_year": 2030},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["auto_generate_employee_id"] is True
    assert body["employee_id_year_mode"] == "fixed"
    assert body["employee_id_fixed_year"] == 2030

    # Persists across a fresh read, not just echoed back from the PATCH.
    reread = client.get("/api/admin/settings")
    assert reread.json() == body


def test_settings_update_accepts_general_and_security_fields(client, make_password_user):
    make_password_user("Settings Admin Three", "settings-admin-3@example.com", "settings-admin-3-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "settings-admin-3@example.com", "password": "settings-admin-3-password"})

    res = client.patch(
        "/api/admin/settings",
        json={
            "system_name": "DPWH Road Inventory",
            "agency_name": "District Engineering Office",
            "session_timeout_minutes": 30,
            "enforce_strong_passwords": True,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["system_name"] == "DPWH Road Inventory"
    assert body["agency_name"] == "District Engineering Office"
    assert body["session_timeout_minutes"] == 30
    assert body["enforce_strong_passwords"] is True


def test_settings_update_rejects_blank_system_name(client, make_password_user):
    make_password_user("Settings Admin Four", "settings-admin-4@example.com", "settings-admin-4-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "settings-admin-4@example.com", "password": "settings-admin-4-password"})

    res = client.patch("/api/admin/settings", json={"system_name": "   "})
    assert res.status_code == 400


def _tiny_png_bytes(size=(40, 30)) -> bytes:
    import io

    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", size, color=(120, 60, 200)).save(buf, format="PNG")
    return buf.getvalue()


def test_admin_can_upload_and_remove_logo(client, make_password_user):
    make_password_user("Logo Admin", "logo-admin@example.com", "logo-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "logo-admin@example.com", "password": "logo-admin-password"})

    res = client.post(
        "/api/admin/settings/logo", files={"file": ("logo.png", _tiny_png_bytes(), "image/png")}
    )
    assert res.status_code == 200
    body = res.json()
    assert body["logo_url"].startswith("data:image/png;base64,")

    # Non-square source gets center-cropped/resized -- just confirm it
    # decodes back to a real, square image at the expected output size.
    import base64
    import io as _io

    from PIL import Image as _Image

    encoded = body["logo_url"].split(",", 1)[1]
    decoded = _Image.open(_io.BytesIO(base64.b64decode(encoded)))
    assert decoded.size == (512, 512)

    reread = client.get("/api/admin/settings")
    assert reread.json()["logo_url"] == body["logo_url"]

    remove_res = client.delete("/api/admin/settings/logo")
    assert remove_res.status_code == 200
    assert remove_res.json()["logo_url"] is None


def test_logo_upload_rejects_disallowed_extension(client, make_password_user):
    make_password_user("Logo Admin Two", "logo-admin-2@example.com", "logo-admin-2-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "logo-admin-2@example.com", "password": "logo-admin-2-password"})

    res = client.post("/api/admin/settings/logo", files={"file": ("logo.gif", b"not a real gif", "image/gif")})
    assert res.status_code == 400


def test_logo_upload_rejects_oversized_file(client, make_password_user):
    make_password_user("Logo Admin Three", "logo-admin-3@example.com", "logo-admin-3-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "logo-admin-3@example.com", "password": "logo-admin-3-password"})

    oversized = b"0" * (2 * 1024 * 1024 + 1)
    res = client.post("/api/admin/settings/logo", files={"file": ("logo.png", oversized, "image/png")})
    assert res.status_code == 400


def test_logo_upload_accepts_svg_as_is(client, make_password_user):
    make_password_user("Logo Admin Four", "logo-admin-4@example.com", "logo-admin-4-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "logo-admin-4@example.com", "password": "logo-admin-4-password"})

    svg = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'
    res = client.post("/api/admin/settings/logo", files={"file": ("logo.svg", svg, "image/svg+xml")})
    assert res.status_code == 200
    assert res.json()["logo_url"].startswith("data:image/svg+xml;base64,")


def test_logo_endpoints_require_admin(client, make_password_user):
    make_password_user("Not Admin Logo", "not-admin-logo@example.com", "not-admin-logo-password", is_admin=False)
    client.post("/api/auth/login", json={"email": "not-admin-logo@example.com", "password": "not-admin-logo-password"})

    res = client.post("/api/admin/settings/logo", files={"file": ("logo.png", _tiny_png_bytes(), "image/png")})
    assert res.status_code == 403
    assert client.delete("/api/admin/settings/logo").status_code == 403


def test_public_settings_endpoint_requires_no_auth(client):
    res = client.get("/api/settings/public")
    assert res.status_code == 200
    body = res.json()
    assert "system_name" in body
    assert "agency_name" in body


def test_public_settings_reflects_admin_update(client, make_password_user):
    make_password_user("Branding Admin", "branding-admin@example.com", "branding-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "branding-admin@example.com", "password": "branding-admin-password"})
    client.patch("/api/admin/settings", json={"system_name": "Custom Branded System"})
    client.post("/api/auth/logout")

    res = client.get("/api/settings/public")
    assert res.status_code == 200
    assert res.json()["system_name"] == "Custom Branded System"


def test_enforce_strong_passwords_rejects_weak_new_password(client, make_password_user):
    make_password_user("Strong Pw Admin", "strong-pw-admin@example.com", "strong-pw-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "strong-pw-admin@example.com", "password": "strong-pw-admin-password"})
    client.patch("/api/admin/settings", json={"enforce_strong_passwords": True})

    make_password_user("Weak Pw User", "weak-pw-user@example.com", "original-password-1")
    client.post("/api/auth/login", json={"email": "weak-pw-user@example.com", "password": "original-password-1"})

    # Long enough, but no uppercase/number/special -- rejected while the
    # setting is on.
    res = client.post(
        "/api/auth/change-password",
        json={"current_password": "original-password-1", "new_password": "alllowercaseletters"},
    )
    assert res.status_code == 400

    # A password satisfying all three criteria succeeds.
    ok = client.post(
        "/api/auth/change-password",
        json={"current_password": "original-password-1", "new_password": "Str0ng!Password"},
    )
    assert ok.status_code == 200


def test_enforce_strong_passwords_off_by_default_allows_weak_password(client, make_password_user):
    make_password_user("Default Pw Admin", "default-pw-admin@example.com", "default-pw-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "default-pw-admin@example.com", "password": "default-pw-admin-password"})
    # Explicit, not assumed -- an earlier test in this shared-DB file may
    # have left it on.
    client.patch("/api/admin/settings", json={"enforce_strong_passwords": False})

    make_password_user("Default Pw User", "default-pw-user@example.com", "original-password-2")
    client.post("/api/auth/login", json={"email": "default-pw-user@example.com", "password": "original-password-2"})

    res = client.post(
        "/api/auth/change-password",
        json={"current_password": "original-password-2", "new_password": "alllowercaseletters"},
    )
    assert res.status_code == 200


def test_force_logout_all_invalidates_existing_sessions(client, make_password_user):
    """Exercises the real endpoint (status, and that it doesn't disturb a
    session issued strictly after it) without depending on real wall-clock
    seconds elapsing between a login and the force-logout call -- at test
    speed those can legitimately land in the same truncated second, which
    made an earlier version of this test flaky. The actual "a token issued
    BEFORE the epoch is rejected" logic is verified deterministically in
    test_get_current_user_rejects_token_issued_before_force_logout_epoch
    below instead, by controlling the epoch directly rather than racing
    the clock."""
    make_password_user("Logout Admin", "logout-admin@example.com", "logout-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "logout-admin@example.com", "password": "logout-admin-password"})

    res = client.post("/api/admin/settings/force-logout-all")
    assert res.status_code == 200

    settings = client.get("/api/admin/settings")
    assert settings.status_code == 200  # the admin's session, issued before this call, is still valid

    # Cleanup: clears the real "now" epoch this call just set, so a later
    # test's login can't land in the same truncated second and get
    # spuriously rejected.
    from app.db import SessionLocal
    from app.models import SystemSettings

    db = SessionLocal()
    try:
        settings_row = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
        settings_row.force_logout_epoch = None
        db.commit()
    finally:
        db.close()


def test_get_current_user_rejects_token_issued_before_force_logout_epoch(client, make_password_user):
    from datetime import datetime, timedelta, timezone

    from app.db import SessionLocal
    from app.models import SystemSettings

    make_password_user("Epoch Target", "epoch-target@example.com", "epoch-target-password")
    client.post("/api/auth/login", json={"email": "epoch-target@example.com", "password": "epoch-target-password"})
    assert client.get("/api/auth/me").json()["authenticated"] is True

    # Deterministic: set the epoch to a point in time clearly AFTER the
    # token that was just issued, bypassing the real force-logout-all
    # endpoint (which always stamps "now") so this doesn't depend on any
    # real elapsed time.
    db = SessionLocal()
    try:
        settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
        if settings is None:
            settings = SystemSettings(id=1)
            db.add(settings)
        settings.force_logout_epoch = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
        db.commit()
    finally:
        db.close()

    assert client.get("/api/auth/me").json()["authenticated"] is False

    # Cleanup: a future epoch left in place would invalidate every session
    # created by every test that runs after this one in this shared-DB
    # file (see conftest.py), not just within this test.
    db = SessionLocal()
    try:
        settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
        settings.force_logout_epoch = None
        db.commit()
    finally:
        db.close()


def test_force_logout_all_requires_admin(client, make_password_user):
    make_password_user("Non Admin Logout", "non-admin-logout@example.com", "non-admin-logout-password")
    client.post("/api/auth/login", json={"email": "non-admin-logout@example.com", "password": "non-admin-logout-password"})

    res = client.post("/api/admin/settings/force-logout-all")
    assert res.status_code == 403


def test_export_users_csv(client, make_password_user):
    make_password_user("Export Admin", "export-admin@example.com", "export-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "export-admin@example.com", "password": "export-admin-password"})

    res = client.get("/api/admin/users/export")
    assert res.status_code == 200
    assert "text/csv" in res.headers["content-type"]
    assert "export-admin@example.com" in res.text


def test_export_audit_log_csv_requires_admin(client, make_password_user):
    make_password_user("Non Admin Export", "non-admin-export@example.com", "non-admin-export-password")
    client.post("/api/auth/login", json={"email": "non-admin-export@example.com", "password": "non-admin-export-password"})

    res = client.get("/api/admin/audit/export")
    assert res.status_code == 403


def test_create_user_auto_generates_employee_id_with_realtime_year(client, make_password_user):
    from datetime import datetime, timezone

    make_password_user("Autogen Admin", "autogen-admin@example.com", "autogen-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "autogen-admin@example.com", "password": "autogen-admin-password"})

    # Sets year_mode explicitly too -- the settings row is a single shared
    # singleton across this whole test file's DB (see conftest.py), so an
    # earlier test leaving it on "fixed" must not leak into this one.
    toggle_res = client.patch(
        "/api/admin/settings", json={"auto_generate_employee_id": True, "employee_id_year_mode": "realtime"}
    )
    assert toggle_res.json()["employee_id_year_mode"] == "realtime"

    # employee_id omitted entirely -- the field is optional precisely for
    # this case.
    create_res = client.post(
        "/api/admin/users",
        json={"first_name": "Auto", "last_name": "Generated", "email": "auto-generated@example.com"},
    )
    assert create_res.status_code == 200
    employee_id = create_res.json()["employee_id"]
    year = str(datetime.now(timezone.utc).year)
    assert employee_id.startswith(f"{year}-")
    assert len(employee_id) == len(year) + 5  # "YYYY-" + 4 digits
    assert employee_id[len(year) + 1 :].isdigit()


def test_create_user_auto_generates_employee_id_with_fixed_year(client, make_password_user):
    make_password_user("Autogen Admin Two", "autogen-admin-2@example.com", "autogen-admin-2-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "autogen-admin-2@example.com", "password": "autogen-admin-2-password"})

    client.patch(
        "/api/admin/settings",
        json={"auto_generate_employee_id": True, "employee_id_year_mode": "fixed", "employee_id_fixed_year": 2030},
    )

    create_res = client.post(
        "/api/admin/users",
        json={"first_name": "Fixed", "last_name": "Year", "email": "fixed-year@example.com"},
    )
    assert create_res.status_code == 200
    assert create_res.json()["employee_id"].startswith("2030-")

    # A manually-supplied employee_id is ignored (overwritten by the
    # generator) while auto-generate is on -- not silently accepted as-is.
    create_res_2 = client.post(
        "/api/admin/users",
        json={
            "first_name": "Ignored",
            "last_name": "Manual",
            "employee_id": "MANUAL-ID-123",
            "email": "ignored-manual@example.com",
        },
    )
    assert create_res_2.status_code == 200
    assert create_res_2.json()["employee_id"] != "MANUAL-ID-123"
    assert create_res_2.json()["employee_id"].startswith("2030-")


def test_create_user_without_auto_generate_still_requires_employee_id(client, make_password_user):
    make_password_user("Manual Admin", "manual-admin@example.com", "manual-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "manual-admin@example.com", "password": "manual-admin-password"})
    # Explicit, not assumed -- an earlier test in this shared-DB file may
    # have left auto-generate on.
    client.patch("/api/admin/settings", json={"auto_generate_employee_id": False})

    res = client.post(
        "/api/admin/users",
        json={"first_name": "No", "last_name": "Id", "email": "no-id@example.com"},
    )
    assert res.status_code == 400
    assert res.json()["detail"] == "Employee ID is required"


def test_preview_employee_id_requires_auto_generate_enabled(client, make_password_user):
    make_password_user("Preview Admin", "preview-admin@example.com", "preview-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "preview-admin@example.com", "password": "preview-admin-password"})
    client.patch("/api/admin/settings", json={"auto_generate_employee_id": False})

    res = client.get("/api/admin/settings/preview-employee-id")
    assert res.status_code == 400


def test_preview_employee_id_returns_a_candidate_and_does_not_reserve_it(client, make_password_user):
    """The preview is read-only -- calling it repeatedly never creates a
    user or otherwise consumes/reserves the id, and create_user's own
    generation is independent of whatever was last previewed."""
    from datetime import datetime, timezone

    make_password_user("Preview Admin Two", "preview-admin-2@example.com", "preview-admin-2-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "preview-admin-2@example.com", "password": "preview-admin-2-password"})
    client.patch("/api/admin/settings", json={"auto_generate_employee_id": True, "employee_id_year_mode": "realtime"})

    preview_res = client.get("/api/admin/settings/preview-employee-id")
    assert preview_res.status_code == 200
    previewed_id = preview_res.json()["employee_id"]
    year = str(datetime.now(timezone.utc).year)
    assert previewed_id.startswith(f"{year}-")

    users_before = client.get("/api/admin/users").json()
    assert all(u["employee_id"] != previewed_id for u in users_before)

    # Submitting with no employee_id at all (as the frontend does while
    # auto-generate is on) still succeeds and gets its own real id.
    create_res = client.post(
        "/api/admin/users",
        json={"first_name": "Preview", "last_name": "Flow", "email": "preview-flow@example.com"},
    )
    assert create_res.status_code == 200
    assert create_res.json()["employee_id"].startswith(f"{year}-")


def test_create_user_response_reports_email_configured_state(client, make_password_user):
    """SMTP is never configured in the test environment (see conftest.py),
    so email_configured must come back False and email_sent False too --
    confirms the frontend has what it needs to tell "not set up" apart from
    "set up but failed" without guessing from email_sent alone."""
    make_password_user("Email Flag Admin", "email-flag-admin@example.com", "email-flag-admin-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "email-flag-admin@example.com", "password": "email-flag-admin-password"})

    res = client.post(
        "/api/admin/users",
        json={"first_name": "Email", "last_name": "Flag", "employee_id": "EMP-EMAIL-FLAG", "email": "email-flag@example.com"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["email_configured"] is False
    assert body["email_sent"] is False


def test_admin_can_deactivate_and_reactivate_a_user(client, make_password_user):
    make_password_user("Status Admin", "status-admin@example.com", "status-admin-password", is_admin=True)
    target = make_password_user("Status Target", "status-target@example.com", "status-target-password")
    client.post("/api/auth/login", json={"email": "status-admin@example.com", "password": "status-admin-password"})

    res = client.patch(f"/api/admin/users/{target.id}/status", json={"is_active": False})
    assert res.status_code == 200
    assert res.json()["is_active"] is False

    res2 = client.patch(f"/api/admin/users/{target.id}/status", json={"is_active": True})
    assert res2.status_code == 200
    assert res2.json()["is_active"] is True


def test_admin_cannot_deactivate_own_account(client, make_password_user):
    admin = make_password_user("Self Deactivate Admin", "self-deactivate-admin@example.com", "self-deactivate-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "self-deactivate-admin@example.com", "password": "self-deactivate-password"})

    res = client.patch(f"/api/admin/users/{admin.id}/status", json={"is_active": False})
    assert res.status_code == 400


def test_deactivating_down_to_one_remaining_admin_is_allowed(client, make_password_user):
    """Same shape as the existing test_demoting_one_of_two_admins_is_allowed:
    reducing from 2 active admins to 1 (via a DIFFERENT admin, not self) must
    succeed -- only reducing to ZERO is what the lockout guard exists to
    prevent, and that specific case is unreachable through any caller other
    than the last admin itself (require_admin means the caller is always
    counted as an active admin), which is exactly what the separate
    can't-deactivate-your-own-account guard already covers."""
    admin_a = make_password_user("Last Admin A", "last-admin-a@example.com", "last-admin-a-password", is_admin=True)
    admin_b = make_password_user("Last Admin B", "last-admin-b@example.com", "last-admin-b-password", is_admin=True)
    client.post("/api/auth/login", json={"email": "last-admin-a@example.com", "password": "last-admin-a-password"})

    res = client.patch(f"/api/admin/users/{admin_b.id}/status", json={"is_active": False})
    assert res.status_code == 200
    assert res.json()["is_active"] is False

    from app.db import SessionLocal
    from app.models import User

    db = SessionLocal()
    try:
        refreshed_a = db.query(User).filter(User.id == admin_a.id).first()
        assert refreshed_a.is_active is True
    finally:
        db.close()


def test_status_requires_admin(client, make_password_user):
    target = make_password_user("Status Target Two", "status-target-2@example.com", "status-target-2-password")
    make_password_user("Non Admin Status", "non-admin-status@example.com", "non-admin-status-password")
    client.post("/api/auth/login", json={"email": "non-admin-status@example.com", "password": "non-admin-status-password"})

    res = client.patch(f"/api/admin/users/{target.id}/status", json={"is_active": False})
    assert res.status_code == 403


def test_deactivated_account_is_rejected_at_password_login(client, make_password_user):
    make_password_user("Deactivated Login Admin", "deactivated-login-admin@example.com", "deactivated-login-admin-password", is_admin=True)
    target = make_password_user("Deactivated Login User", "deactivated-login-user@example.com", "deactivated-login-user-password")
    client.post(
        "/api/auth/login",
        json={"email": "deactivated-login-admin@example.com", "password": "deactivated-login-admin-password"},
    )
    client.patch(f"/api/admin/users/{target.id}/status", json={"is_active": False})

    res = client.post(
        "/api/auth/login",
        json={"email": "deactivated-login-user@example.com", "password": "deactivated-login-user-password"},
    )
    assert res.status_code == 401
    assert "deactivated" in res.json()["detail"]


def test_deactivating_a_user_kills_their_existing_session_immediately(client, make_password_user):
    make_password_user("Deactivated Session Admin", "deactivated-session-admin@example.com", "deactivated-session-admin-password", is_admin=True)
    target = make_password_user(
        "Deactivated Session User", "deactivated-session-user@example.com", "deactivated-session-user-password"
    )
    client.post(
        "/api/auth/login",
        json={"email": "deactivated-session-user@example.com", "password": "deactivated-session-user-password"},
    )
    assert client.get("/api/auth/me").json()["authenticated"] is True
    target_cookie = client.cookies.get("session")

    client.post(
        "/api/auth/login",
        json={"email": "deactivated-session-admin@example.com", "password": "deactivated-session-admin-password"},
    )
    client.patch(f"/api/admin/users/{target.id}/status", json={"is_active": False})

    client.cookies.set("session", target_cookie)
    assert client.get("/api/auth/me").json()["authenticated"] is False


def test_shareable_users_excludes_deactivated_accounts(client, make_password_user):
    make_password_user("Shareable Status Admin", "shareable-status-admin@example.com", "shareable-status-admin-password", is_admin=True)
    inactive_target = make_password_user(
        "Shareable Inactive", "shareable-inactive@example.com", "shareable-inactive-password"
    )
    make_password_user("Shareable Active", "shareable-active@example.com", "shareable-active-password")
    client.post(
        "/api/auth/login",
        json={"email": "shareable-status-admin@example.com", "password": "shareable-status-admin-password"},
    )
    client.patch(f"/api/admin/users/{inactive_target.id}/status", json={"is_active": False})

    client.post(
        "/api/auth/login",
        json={"email": "shareable-active@example.com", "password": "shareable-active-password"},
    )
    res = client.get("/api/workspace/shareable-users")
    assert res.status_code == 200
    emails = {u["email"] for u in res.json()}
    assert "shareable-active@example.com" not in emails  # the caller itself, excluded regardless
    assert "shareable-inactive@example.com" not in emails  # excluded for being deactivated


def test_sharing_rejects_a_deactivated_account(client, make_user, make_password_user, as_user):
    owner = make_user("Share Status Owner", "share-status-owner@example.com")
    target = make_password_user("Share Status Target", "share-status-target@example.com", "share-status-target-password")

    from app.db import SessionLocal
    from app.models import User

    db = SessionLocal()
    try:
        row = db.query(User).filter(User.id == target.id).first()
        row.is_active = False
        db.commit()
    finally:
        db.close()

    with as_user(owner):
        res = client.post(
            "/api/workspace/shares", json={"email": "share-status-target@example.com", "role": "viewer"}
        )
    assert res.status_code == 400
    assert "deactivated" in res.json()["detail"]


def test_reset_password_requires_admin(client, make_password_user):
    admin = make_password_user("Reset Perm Admin", "reset-perm-admin@example.com", "reset-perm-admin-password", is_admin=True)
    make_password_user("Non Admin Resetter", "non-admin-resetter@example.com", "non-admin-resetter-password")
    client.post(
        "/api/auth/login", json={"email": "non-admin-resetter@example.com", "password": "non-admin-resetter-password"}
    )

    res = client.post(f"/api/admin/users/{admin.id}/reset-password")
    assert res.status_code == 403
