"""Self-service profile picture upload -- POST/DELETE /api/auth/me/avatar.
Any signed-in user, not admin-gated (unlike the logo upload in
test_admin_auth.py, which this mirrors)."""

import base64
import io

from PIL import Image


def _tiny_png_bytes(size=(50, 30)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color=(200, 80, 40)).save(buf, format="PNG")
    return buf.getvalue()


def test_requires_sign_in(client):
    res = client.post("/api/auth/me/avatar", files={"file": ("photo.png", _tiny_png_bytes(), "image/png")})
    assert res.status_code == 401
    assert client.delete("/api/auth/me/avatar").status_code == 401


def test_can_upload_and_remove_own_avatar(client, make_password_user):
    make_password_user("Avatar Person", "avatar-person@example.com", "avatar-person-password", is_admin=False)
    client.post("/api/auth/login", json={"email": "avatar-person@example.com", "password": "avatar-person-password"})

    res = client.post("/api/auth/me/avatar", files={"file": ("photo.png", _tiny_png_bytes(), "image/png")})
    assert res.status_code == 200
    body = res.json()
    assert body["avatar_url"].startswith("data:image/png;base64,")

    # Non-square source gets center-cropped/resized to a real square image.
    encoded = body["avatar_url"].split(",", 1)[1]
    decoded = Image.open(io.BytesIO(base64.b64decode(encoded)))
    assert decoded.size == (256, 256)

    me_res = client.get("/api/auth/me")
    assert me_res.json()["user"]["avatar_url"] == body["avatar_url"]

    remove_res = client.delete("/api/auth/me/avatar")
    assert remove_res.status_code == 200
    assert remove_res.json()["avatar_url"] is None


def test_rejects_disallowed_extension(client, make_password_user):
    make_password_user("Avatar Person Two", "avatar-person-2@example.com", "avatar-person-2-password", is_admin=False)
    client.post(
        "/api/auth/login", json={"email": "avatar-person-2@example.com", "password": "avatar-person-2-password"}
    )

    res = client.post("/api/auth/me/avatar", files={"file": ("photo.svg", b"<svg></svg>", "image/svg+xml")})
    assert res.status_code == 400


def test_rejects_oversized_file(client, make_password_user):
    make_password_user("Avatar Person Three", "avatar-person-3@example.com", "avatar-person-3-password", is_admin=False)
    client.post(
        "/api/auth/login", json={"email": "avatar-person-3@example.com", "password": "avatar-person-3-password"}
    )

    oversized = b"0" * (2 * 1024 * 1024 + 1)
    res = client.post("/api/auth/me/avatar", files={"file": ("photo.png", oversized, "image/png")})
    assert res.status_code == 400
