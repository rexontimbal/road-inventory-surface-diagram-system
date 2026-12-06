const BASE = '/api/admin'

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

export async function fetchUsers() {
  const res = await fetch(`${BASE}/users`, { credentials: 'include' })
  return handleResponse(res)
}

export async function fetchStats() {
  const res = await fetch(`${BASE}/stats`, { credentials: 'include' })
  return handleResponse(res)
}

export async function fetchActivity({ page = 1, pageSize = 20, search = '', kind = 'all', dateRange = 'all' } = {}) {
  const params = new URLSearchParams({ page, page_size: pageSize })
  if (search.trim()) params.set('search', search.trim())
  if (kind !== 'all') params.set('kind', kind)
  if (dateRange !== 'all') params.set('date_range', dateRange)
  const res = await fetch(`${BASE}/activity?${params}`, { credentials: 'include' })
  return handleResponse(res)
}

export async function fetchAuditLog({ page = 1, pageSize = 20 } = {}) {
  const params = new URLSearchParams({ page, page_size: pageSize })
  const res = await fetch(`${BASE}/audit?${params}`, { credentials: 'include' })
  return handleResponse(res)
}

export async function fetchStatTrends() {
  const res = await fetch(`${BASE}/stats/trends`, { credentials: 'include' })
  return handleResponse(res)
}

// No password param -- the backend always generates a temporary one and
// emails it to the new account (see backend/app/routers/admin.py). The
// response's `temp_password` is always populated (by product decision, not
// just on email failure) for the admin to see/copy in TemporaryPasswordModal.
export async function createUser({ firstName, middleName, lastName, employeeId, email, department, isAdmin = false }) {
  const res = await fetch(`${BASE}/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({
      first_name: firstName,
      middle_name: middleName || null,
      last_name: lastName,
      // null when auto-generate is on -- the backend generates one instead
      // of requiring the admin to type it (see SystemSettings).
      employee_id: employeeId || null,
      email,
      department: department || null,
      is_admin: isAdmin,
    }),
  })
  return handleResponse(res)
}

// No email, no password -- email can't be changed after creation at all,
// and resetting a password is its own dedicated endpoint below (always
// system-generated, never admin-typed).
export async function updateUser(userId, { firstName, middleName, lastName, employeeId, department, isAdmin } = {}) {
  const body = {}
  if (firstName !== undefined) body.first_name = firstName
  if (middleName !== undefined) body.middle_name = middleName
  if (lastName !== undefined) body.last_name = lastName
  if (employeeId !== undefined) body.employee_id = employeeId
  if (department !== undefined) body.department = department
  if (isAdmin !== undefined) body.is_admin = isAdmin
  const res = await fetch(`${BASE}/users/${userId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  })
  return handleResponse(res)
}

// Generates a new temp password server-side, emails it, and invalidates
// the old password immediately. Returns { temp_password, email_sent } --
// same shape as createUser's response, for the same TemporaryPasswordModal.
export async function resetPassword(userId) {
  const res = await fetch(`${BASE}/users/${userId}/reset-password`, { method: 'POST', credentials: 'include' })
  return handleResponse(res)
}

// Deactivating blocks sign-in immediately, including any already-open
// session -- see backend/app/auth.py's get_current_user.
export async function updateUserStatus(userId, isActive) {
  const res = await fetch(`${BASE}/users/${userId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ is_active: isActive }),
  })
  return handleResponse(res)
}

export async function deleteUser(userId) {
  const res = await fetch(`${BASE}/users/${userId}`, { method: 'DELETE', credentials: 'include' })
  return handleResponse(res)
}

// A likely-unique id for the Add Account form to show while auto-generate
// is on -- purely a preview, see routers/admin.py's preview_employee_id.
// create_user always generates (and re-checks) its own at submit time, so
// a stale/colliding preview is harmless, never a saved duplicate.
export async function previewEmployeeId() {
  const res = await fetch(`${BASE}/settings/preview-employee-id`, { credentials: 'include' })
  return handleResponse(res)
}

export async function fetchSettings() {
  const res = await fetch(`${BASE}/settings`, { credentials: 'include' })
  return handleResponse(res)
}

// `patch` is applied server-side as a partial update (only the keys present
// are changed) -- see SystemSettingsUpdateIn on the backend.
export async function updateSettings(patch) {
  const res = await fetch(`${BASE}/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(patch),
  })
  return handleResponse(res)
}

// Invalidates every outstanding session system-wide, including the
// calling admin's own if it predates this call by enough -- see
// routers/admin.py's force_logout_all / app/auth.py's get_current_user.
export async function forceLogoutAll() {
  const res = await fetch(`${BASE}/settings/force-logout-all`, { method: 'POST', credentials: 'include' })
  return handleResponse(res)
}

// Triggers a real browser download of the response body -- GET requests
// carry the session cookie automatically (same-origin), so no extra auth
// wiring is needed beyond credentials: 'include'.
async function downloadFile(path, filename) {
  const res = await fetch(`${BASE}${path}`, { credentials: 'include' })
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
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function exportUsersCsv() {
  return downloadFile('/users/export', 'users.csv')
}

export function exportAuditLogCsv() {
  return downloadFile('/audit/export', 'audit_log.csv')
}

// multipart/form-data -- no Content-Type header set manually, the browser
// fills in the multipart boundary itself. Backend resizes/center-crops
// raster images and stores the result as a base64 data URI (see
// backend/app/routers/admin.py's upload_logo for why, not a saved file).
export async function uploadLogo(file) {
  const form = new FormData()
  form.append('file', file)
  const res = await fetch(`${BASE}/settings/logo`, { method: 'POST', credentials: 'include', body: form })
  return handleResponse(res)
}

export async function removeLogo() {
  const res = await fetch(`${BASE}/settings/logo`, { method: 'DELETE', credentials: 'include' })
  return handleResponse(res)
}
