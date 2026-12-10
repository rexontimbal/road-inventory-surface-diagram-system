"""Covers the Google sign-in policy change: Google is link-only, not
sign-up -- every account is admin-created (temp-password onboarding or the
bootstrap admin), Google just authenticates one that already exists. See
app/routers/auth.py's auth_google."""


def _fake_verify(monkeypatch, sub, email, name, email_verified=True, picture="https://example.com/photo.jpg"):
    def fn(token):
        return {"sub": sub, "email": email, "name": name, "picture": picture, "email_verified": email_verified}

    monkeypatch.setattr("app.routers.auth.verify_google_id_token", fn)


def test_google_sign_in_rejects_unknown_email(client, monkeypatch):
    _fake_verify(monkeypatch, "google-id-unknown", "nobody-admin-created-this@example.com", "Nobody")
    res = client.post("/api/auth/google", json={"id_token": "fake-token"})
    assert res.status_code == 401
    assert res.json()["detail"] == "No account found for this email. Please contact your administrator."


def test_google_sign_in_rejects_unverified_email(client, make_password_user, monkeypatch):
    make_password_user("Unverified Person", "unverified-google@example.com", "unverified-password")
    _fake_verify(
        monkeypatch, "google-id-unverified", "unverified-google@example.com", "Unverified Person", email_verified=False
    )
    res = client.post("/api/auth/google", json={"id_token": "fake-token"})
    assert res.status_code == 401


def test_google_sign_in_links_existing_password_account_and_clears_temp_password_flag(
    client, make_password_user, monkeypatch
):
    make_password_user("Link Me", "link-me@example.com", "link-me-password", is_admin=False)
    # Simulate this account still being on its admin-issued temp password --
    # make_password_user doesn't set this, so flip it directly.
    from app.db import SessionLocal
    from app.models import User

    db = SessionLocal()
    try:
        row = db.query(User).filter(User.email == "link-me@example.com").first()
        row.must_change_password = True
        db.commit()
    finally:
        db.close()

    _fake_verify(monkeypatch, "google-id-link-me", "link-me@example.com", "Link Me Updated")
    res = client.post("/api/auth/google", json={"id_token": "fake-token"})
    assert res.status_code == 200
    body = res.json()["user"]
    assert body["name"] == "Link Me Updated"
    # Linking via a verified Google identity proves control of the email a
    # temp password would have been sent to -- no longer forced to change it.
    assert body["must_change_password"] is False

    # Now linked -- the SAME Google identity signs in again (google_id
    # match path, not the email-matching link path) and still works.
    res2 = client.post("/api/auth/google", json={"id_token": "fake-token"})
    assert res2.status_code == 200
    assert res2.json()["user"]["id"] == body["id"]


def test_google_sign_in_does_not_create_a_new_account_for_an_unmatched_google_id_and_different_email(
    client, make_password_user, monkeypatch
):
    """Guards the exact failure mode the old code had: a never-before-seen
    google_id with an email that also has no account must be rejected, not
    silently given a brand new row."""
    make_password_user("Someone Else", "someone-else@example.com", "someone-else-password")
    _fake_verify(monkeypatch, "google-id-brand-new", "brand-new-nobody@example.com", "Brand New")
    res = client.post("/api/auth/google", json={"id_token": "fake-token"})
    assert res.status_code == 401


def test_google_sign_in_does_not_overwrite_a_self_uploaded_avatar(client, make_password_user, monkeypatch):
    """A custom avatar (uploaded via POST /api/auth/me/avatar, stored as a
    data: URI) must survive a later Google sign-in -- without this guard,
    auth_google's unconditional `avatar_url = claims["picture"]` would
    silently replace it with the Google account's own profile photo on the
    very next login."""
    make_password_user("Avatar Keeper", "avatar-keeper@example.com", "avatar-keeper-password")
    _fake_verify(monkeypatch, "google-id-avatar-keeper", "avatar-keeper@example.com", "Avatar Keeper")
    client.post("/api/auth/google", json={"id_token": "fake-token"})

    import base64
    import io

    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (40, 40), color=(10, 20, 30)).save(buf, format="PNG")
    upload_res = client.post("/api/auth/me/avatar", files={"file": ("photo.png", buf.getvalue(), "image/png")})
    assert upload_res.status_code == 200
    custom_avatar = upload_res.json()["avatar_url"]
    assert custom_avatar.startswith("data:image/png;base64,")

    # Same Google identity signs in again -- the custom avatar must stick.
    res = client.post("/api/auth/google", json={"id_token": "fake-token"})
    assert res.status_code == 200
    assert res.json()["user"]["avatar_url"] == custom_avatar
