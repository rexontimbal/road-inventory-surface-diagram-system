import { useState } from 'react'
import { changePassword } from '../../api/auth'

const MIN_PASSWORD_LENGTH = 8
const PASSWORD_CRITERIA = [
  { label: 'At least 8 characters', test: (pw) => pw.length >= MIN_PASSWORD_LENGTH },
  { label: 'One uppercase letter', test: (pw) => /[A-Z]/.test(pw) },
  { label: 'One number', test: (pw) => /[0-9]/.test(pw) },
  { label: 'One special character', test: (pw) => /[^A-Za-z0-9]/.test(pw) },
]

function EyeIcon({ visible }) {
  return visible ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 3l18 18M10.6 10.6a3 3 0 0 0 4.2 4.2M6.5 6.7C4 8.3 2 12 2 12s3.6 7 10 7c1.8 0 3.3-.4 4.6-1.1M17.9 17.9C20.4 16.1 22 12 22 12s-1.1-2.1-3-4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * Forced gate for any account still on its system-generated temporary
 * password (authUser.must_change_password -- see App.jsx, which renders
 * this in place of the whole app shell, same pattern as LoginPage). The
 * server enforces this independently (every protected route 403s via
 * require_password_changed, see backend/app/auth.py) -- this page is the
 * one way out of that state, not just a frontend-only redirect.
 */
export default function ChangePasswordPage({ onChanged, onSignOut, signingOut = false }) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showCurrent, setShowCurrent] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [touchedNew, setTouchedNew] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  const confirmMismatch = confirmPassword.length > 0 && confirmPassword !== newPassword
  const canSubmit = currentPassword && newPassword.length >= MIN_PASSWORD_LENGTH && confirmPassword === newPassword

  async function handleSubmit(e) {
    e.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await changePassword(currentPassword, newPassword)
      onChanged(res.user)
    } catch (err) {
      setError(err.message)
      setSubmitting(false)
    }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-page-hero">
          <div className="login-page-hero-text">
            <h1 className="login-page-title">Set your password</h1>
            <p className="login-page-subtitle">You're signing in with a temporary password for the first time.</p>
          </div>
        </div>

        <div className="login-page-divider" aria-hidden="true" />

        <p className="login-page-message">For security, you must set your own password before continuing.</p>

        {error && <p className="login-page-error">{error}</p>}

        <form className="login-page-password-form" onSubmit={handleSubmit}>
          <div className="admin-password-field">
            <input
              type={showCurrent ? 'text' : 'password'}
              className="login-page-input admin-form-input"
              placeholder="Temporary password (from your email)"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              disabled={submitting}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              className="admin-password-toggle"
              onClick={() => setShowCurrent((v) => !v)}
              tabIndex={-1}
              aria-label={showCurrent ? 'Hide password' : 'Show password'}
            >
              <EyeIcon visible={showCurrent} />
            </button>
          </div>

          <div className="admin-password-field">
            <input
              type={showNew ? 'text' : 'password'}
              className="login-page-input admin-form-input"
              placeholder="New password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              onBlur={() => setTouchedNew(true)}
              disabled={submitting}
              autoComplete="new-password"
              required
            />
            <button
              type="button"
              className="admin-password-toggle"
              onClick={() => setShowNew((v) => !v)}
              tabIndex={-1}
              aria-label={showNew ? 'Hide password' : 'Show password'}
            >
              <EyeIcon visible={showNew} />
            </button>
          </div>
          {(newPassword.length > 0 || touchedNew) && (
            <ul className="admin-password-checklist">
              {PASSWORD_CRITERIA.map((c) => {
                const met = c.test(newPassword)
                return (
                  <li key={c.label} className={met ? 'admin-password-criterion-met' : ''}>
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      {met ? (
                        <path d="m5 13 4 4 10-10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                      ) : (
                        <circle cx="12" cy="12" r="3" fill="currentColor" />
                      )}
                    </svg>
                    <span className="admin-password-criterion-label">
                      {c.label}
                      {c.label === 'At least 8 characters' ? '' : ' (recommended)'}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="admin-password-field">
            <input
              type={showNew ? 'text' : 'password'}
              className={`login-page-input admin-form-input${confirmMismatch ? ' admin-form-input-invalid' : ''}`}
              placeholder="Confirm new password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              disabled={submitting}
              autoComplete="new-password"
              required
            />
            <button
              type="button"
              className="admin-password-toggle"
              onClick={() => setShowNew((v) => !v)}
              tabIndex={-1}
              aria-label={showNew ? 'Hide password' : 'Show password'}
            >
              <EyeIcon visible={showNew} />
            </button>
          </div>
          {confirmMismatch && <span className="admin-field-error">Passwords don't match</span>}

          <button type="submit" className="login-page-submit-btn" disabled={submitting || !canSubmit}>
            {submitting ? 'Saving…' : 'Set new password'}
          </button>
        </form>

        <button type="button" className="login-page-signout-link" onClick={onSignOut} disabled={signingOut}>
          {signingOut ? 'Signing out…' : 'Sign out instead'}
        </button>
      </div>
    </div>
  )
}
