import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useModalLayer } from '../common/useModalLayer'
import { getFullscreenPortalRoot } from '../../utils/fullscreenPortal'
import CustomSelect from '../common/CustomSelect'
import { toTitleCase } from '../../utils/text'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// "Editor"/"Viewer" are deliberately NOT options here -- this system has
// exactly one system-wide role (is_admin). Editor/Viewer already exist,
// but as a PER-WORKSPACE sharing permission (the header's Share button,
// WorkspaceShare.role) set per person per workspace, not an account-level
// attribute assigned at creation. A dropdown offering them here would be a
// control with nothing real behind it.
const ROLE_OPTIONS = [
  { value: 'user', label: 'User' },
  { value: 'admin', label: 'Admin' },
]

/**
 * One modal, two modes -- create/edit share enough structure (backdrop,
 * escape-to-close, focus management, one submit action) that a single
 * component with a `mode` switch is simpler than two near-duplicate modal
 * shells. Password reset is a SEPARATE flow now (see UsersSection's
 * handleResetPassword + TemporaryPasswordModal) -- always a system-
 * generated temp password, never admin-typed, so there's no password field
 * here at all anymore.
 *
 * `onSubmit` does the actual API call; this modal only manages its own
 * open/submitting/error state and closes itself once onSubmit resolves
 * without throwing.
 */
export default function AdminUserFormModal({ mode, user, onClose, onSubmit }) {
  const [firstName, setFirstName] = useState(user?.first_name || '')
  const [middleName, setMiddleName] = useState(user?.middle_name || '')
  const [lastName, setLastName] = useState(user?.last_name || '')
  const [employeeId, setEmployeeId] = useState(user?.employee_id || '')
  const [department, setDepartment] = useState(user?.department || '')
  const [email, setEmail] = useState(user?.email || '')
  const [role, setRole] = useState(user?.is_admin ? 'admin' : 'user')
  const [touched, setTouched] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const cardRef = useRef(null)
  const firstFocusableRef = useRef(null)
  const { zIndex, isTop } = useModalLayer()

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    firstFocusableRef.current?.focus()

    function handleKeyDown(e) {
      if (!isTop()) return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (!submitting) onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = prevOverflow
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function markTouched(field) {
    setTouched((t) => ({ ...t, [field]: true }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setTouched({ firstName: true, lastName: true, employeeId: true, email: true })
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      const payload = {
        firstName: firstName.trim(),
        middleName: middleName.trim(),
        lastName: lastName.trim(),
        employeeId: employeeId.trim(),
        department: department.trim(),
        isAdmin: role === 'admin',
      }
      if (mode === 'create') payload.email = email.trim()
      await onSubmit(payload)
      onClose()
    } catch (err) {
      setError(err.message)
      setSubmitting(false)
    }
  }

  const title = mode === 'create' ? 'Add account' : 'Edit account'
  const submitLabel = mode === 'create' ? 'Create account' : 'Save changes'

  const firstNameError = touched.firstName && !firstName.trim() ? 'First name is required' : null
  const lastNameError = touched.lastName && !lastName.trim() ? 'Last name is required' : null
  const employeeIdError = touched.employeeId && !employeeId.trim() ? 'Employee ID is required' : null
  const emailError = touched.email && !EMAIL_RE.test(email.trim()) ? 'Enter a valid email address' : null

  const canSubmit =
    firstName.trim() && lastName.trim() && employeeId.trim() && (mode !== 'create' || EMAIL_RE.test(email.trim()))

  return createPortal(
    <div
      className="modal-backdrop no-print"
      style={{ zIndex }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div
        className="modal-card admin-form-modal-card"
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-user-form-title"
      >
        <div className="modal-header">
          <div className="modal-icon modal-icon-info" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path
                d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <path d="M2 21a7 7 0 0 1 14 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M19 8v6M16 11h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </div>
          <h3 id="admin-user-form-title" className="modal-title">
            {title}
          </h3>
          <button
            type="button"
            className="history-modal-close"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close"
            title="Close"
          >
            ×
          </button>
        </div>

        {error && <p className="admin-form-error">{error}</p>}

        <form className="admin-form-modal-body" onSubmit={handleSubmit} noValidate>
          <div className="admin-form-row admin-form-row-2">
            <div className="admin-form-field">
              <label className="admin-form-label">Employee ID</label>
              <input
                ref={firstFocusableRef}
                type="text"
                className={`share-email-input admin-form-input${employeeIdError ? ' admin-form-input-invalid' : ''}`}
                placeholder="e.g. 2026-0142"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                onBlur={() => markTouched('employeeId')}
                disabled={submitting}
              />
              {employeeIdError && <span className="admin-field-error">{employeeIdError}</span>}
            </div>
            <div className="admin-form-field">
              <label className="admin-form-label">
                Role
                <span
                  className="admin-info-dot"
                  title="Admins can manage all accounts and settings. Per-workspace Editor/Viewer access is set separately, via Share on each workspace."
                  aria-hidden="true"
                >
                  ?
                </span>
              </label>
              <CustomSelect
                value={role}
                onChange={setRole}
                options={ROLE_OPTIONS}
                ariaLabel="Role"
                triggerClassName="admin-form-select"
                disabled={submitting}
              />
            </div>
          </div>

          <div className="admin-form-row admin-form-row-3">
            <div className="admin-form-field">
              <label className="admin-form-label">First name</label>
              <input
                type="text"
                className={`share-email-input admin-form-input admin-form-input-capitalize${firstNameError ? ' admin-form-input-invalid' : ''}`}
                placeholder="First name"
                value={firstName}
                onChange={(e) => setFirstName(toTitleCase(e.target.value))}
                onBlur={() => markTouched('firstName')}
                disabled={submitting}
                autoComplete="given-name"
              />
              {firstNameError && <span className="admin-field-error">{firstNameError}</span>}
            </div>
            <div className="admin-form-field">
              <label className="admin-form-label">Middle name</label>
              <input
                type="text"
                className="share-email-input admin-form-input admin-form-input-capitalize"
                placeholder="Optional"
                value={middleName}
                onChange={(e) => setMiddleName(toTitleCase(e.target.value))}
                disabled={submitting}
                autoComplete="additional-name"
              />
            </div>
            <div className="admin-form-field">
              <label className="admin-form-label">Last name</label>
              <input
                type="text"
                className={`share-email-input admin-form-input admin-form-input-capitalize${lastNameError ? ' admin-form-input-invalid' : ''}`}
                placeholder="Last name"
                value={lastName}
                onChange={(e) => setLastName(toTitleCase(e.target.value))}
                onBlur={() => markTouched('lastName')}
                disabled={submitting}
                autoComplete="family-name"
              />
              {lastNameError && <span className="admin-field-error">{lastNameError}</span>}
            </div>
          </div>

          <div className="admin-form-field">
            <label className="admin-form-label">Email address</label>
            {mode === 'edit' ? (
              <>
                <input type="email" className="share-email-input admin-form-input" value={email} disabled readOnly />
                <span className="admin-field-hint">Email can't be changed, to avoid login issues.</span>
              </>
            ) : (
              <>
                <input
                  type="email"
                  className={`share-email-input admin-form-input${emailError ? ' admin-form-input-invalid' : ''}`}
                  placeholder="Email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onBlur={() => markTouched('email')}
                  disabled={submitting}
                  autoComplete="email"
                />
                {emailError ? (
                  <span className="admin-field-error">{emailError}</span>
                ) : (
                  <span className="admin-field-hint">
                    A temporary password will be generated and sent to this email address.
                  </span>
                )}
              </>
            )}
          </div>

          <div className="admin-form-field">
            <label className="admin-form-label">Department / Position</label>
            <input
              type="text"
              className="share-email-input admin-form-input"
              placeholder="Optional"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              disabled={submitting}
            />
          </div>

          {role === 'admin' && (
            <p className="admin-warning-banner">
              This grants full admin access — they'll be able to manage every account, including other admins.
            </p>
          )}

          <div className="admin-form-modal-actions">
            <button type="button" className="modal-btn modal-btn-cancel" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="modal-btn modal-btn-confirm" disabled={submitting || !canSubmit}>
              {submitting && <span className="admin-btn-spinner" aria-hidden="true" />}
              {submitting ? 'Saving…' : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>,
    getFullscreenPortalRoot()
  )
}
