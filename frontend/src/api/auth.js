const BASE = '/api/auth'

async function handleResponse(res) {
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      detail = body.detail || JSON.stringify(body)
    } catch {
      // ignore body parse failure, fall back to statusText
    }
    throw new Error(detail)
  }
  return res.json()
}

// Unauthenticated -- the login page needs the system/agency name before
// anyone has signed in, so it can't go through the admin-gated
// /api/admin/settings. See backend/app/main.py's public_settings.
export async function fetchPublicSettings() {
  const res = await fetch('/api/settings/public')
  return handleResponse(res)
}

export async function signInWithGoogle(idToken) {
  const res = await fetch(`${BASE}/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ id_token: idToken }),
  })
  return handleResponse(res)
}

export async function signInWithPassword(email, password) {
  const res = await fetch(`${BASE}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email, password }),
  })
  return handleResponse(res)
}

export async function changePassword(currentPassword, newPassword) {
  const res = await fetch(`${BASE}/change-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
  })
  return handleResponse(res)
}

// Self-service -- no email/employeeId/isAdmin here at all (see
// MyProfileUpdateIn on the backend); those stay admin-only.
export async function updateMyProfile({ firstName, middleName, lastName, department } = {}) {
  const body = {}
  if (firstName !== undefined) body.first_name = firstName
  if (middleName !== undefined) body.middle_name = middleName
  if (lastName !== undefined) body.last_name = lastName
  if (department !== undefined) body.department = department
  const res = await fetch(`${BASE}/me`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  })
  return handleResponse(res)
}

// multipart/form-data -- no Content-Type header set manually, the browser
// fills in the multipart boundary itself. Backend re-crops/resizes and
// stores the result as a base64 data URI on User.avatar_url (see
// backend/app/routers/auth.py's upload_my_avatar for why, not a saved file).
export async function uploadMyAvatar(fileOrBlob) {
  const form = new FormData()
  form.append('file', fileOrBlob, 'avatar.png')
  const res = await fetch(`${BASE}/me/avatar`, { method: 'POST', credentials: 'include', body: form })
  return handleResponse(res)
}

export async function removeMyAvatar() {
  const res = await fetch(`${BASE}/me/avatar`, { method: 'DELETE', credentials: 'include' })
  return handleResponse(res)
}

export async function fetchMe() {
  const res = await fetch(`${BASE}/me`, { credentials: 'include' })
  return handleResponse(res)
}

export async function signOut() {
  const res = await fetch(`${BASE}/logout`, { method: 'POST', credentials: 'include' })
  return handleResponse(res)
}
