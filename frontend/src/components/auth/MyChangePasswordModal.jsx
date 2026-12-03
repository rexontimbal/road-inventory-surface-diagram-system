import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useModalLayer } from '../common/useModalLayer'
import { getFullscreenPortalRoot } from '../../utils/fullscreenPortal'
import { changePassword } from '../../api/auth'
import { showToast } from '../common/DialogProvider'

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
 * Self-service password change, reachable by ANY signed-in user via the
 * user menu's "Change password" item. Split out from MyProfileModal so
 * "Profile" and "Change password" are two separate menu items / modals,
 * per the sidebar redesign -- the underlying API call (POST
 * /api/auth/change-password) is unchanged.
 */
export default function MyChangePasswordModal({ onClose }) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [touchedNewPassword, setTouchedNewPassword] = useState(false)
  const [saving, setSaving] = useState(false)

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
        if (!saving) onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = prevOverflow
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const canSave = currentPassword && newPassword.length >= MIN_PASSWORD_LENGTH

  async function handleSave(e) {
    e.preventDefault()
    if (!canSave) return
    setSaving(true)
    try {
      await changePassword(currentPassword, newPassword)
      showToast({ variant: 'success', message: 'Password updated' })
      onClose()
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not change password: ${err.message}` })
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div
      className="modal-backdrop no-print"
      style={{ zIndex }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose()
      }}
    >
      <div
        className="modal-card admin-form-modal-card"
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="change-password-title"
      >
        <div className="modal-header">
          <div className="modal-icon modal-icon-info" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <rect x="4" y="11" width="16" height="10" rx="2" stroke="currentColor" strokeWidth="1.8" />
              <path d="M8 11V7a4 4 0 1 1 8 0v4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </div>
          <h3 id="change-password-title" className="modal-title">
            Change password
          </h3>
          <button
            type="button"
            className="history-modal-close"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            title="Close"
          >
            ×
          </button>
        </div>

        <form className="admin-form-modal-body" onSubmit={handleSave}>
          <div className="admin-form-field">
            <div className="admin-password-field">
              <input
                ref={firstFocusableRef}
                type="password"
                className="share-email-input admin-form-input"
                placeholder="Current password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                disabled={saving}
                autoComplete="current-password"
              />
            </div>
          </div>
          <div className="admin-form-field">
            <div className="admin-password-field">
              <input
                type={showNewPassword ? 'text' : 'password'}
                className="share-email-input admin-form-input"
                placeholder="New password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                onBlur={() => setTouchedNewPassword(true)}
                disabled={saving}
                autoComplete="new-password"
              />
              <button
                type="button"
                className="admin-password-toggle"
                onClick={() => setShowNewPassword((v) => !v)}
                tabIndex={-1}
                aria-label={showNewPassword ? 'Hide password' : 'Show password'}
              >
                <EyeIcon visible={showNewPassword} />
              </button>
            </div>
            {(newPassword.length > 0 || touchedNewPassword) && (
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
          </div>

          <div className="admin-form-modal-actions">
            <button type="button" className="modal-btn modal-btn-cancel" onClick={onClose} disabled={saving}>
              Close
            </button>
            <button type="submit" className="modal-btn modal-btn-confirm" disabled={saving || !canSave}>
              {saving && <span className="admin-btn-spinner" aria-hidden="true" />}
              {saving ? 'Saving…' : 'Change password'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    getFullscreenPortalRoot()
  )
}
