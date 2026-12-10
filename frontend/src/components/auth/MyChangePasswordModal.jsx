import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useModalLayer } from '../common/useModalLayer'
import { getFullscreenPortalRoot } from '../../utils/fullscreenPortal'
import { changePassword } from '../../api/auth'
import { showToast } from '../common/DialogProvider'
import { MIN_PASSWORD_LENGTH, PASSWORD_CRITERIA, getPasswordStrength } from '../../utils/passwordPolicy'
import EyeIcon from '../common/EyeIcon'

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
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showCurrentPassword, setShowCurrentPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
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

  const confirmMismatch = confirmPassword.length > 0 && confirmPassword !== newPassword
  const strength = getPasswordStrength(newPassword)
  const canSave =
    currentPassword && newPassword.length >= MIN_PASSWORD_LENGTH && confirmPassword === newPassword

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
        className="modal-card admin-form-modal-card change-password-modal-card"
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

        <p className="admin-temp-password-notice">Keep your account secure with a strong, unique password.</p>

        <form className="admin-form-modal-body" onSubmit={handleSave}>
          <div className="admin-form-field">
            <label className="admin-form-label">Current password</label>
            <div className="admin-password-field">
              <input
                ref={firstFocusableRef}
                type={showCurrentPassword ? 'text' : 'password'}
                className="share-email-input admin-form-input"
                placeholder="Enter current password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                disabled={saving}
                autoComplete="current-password"
              />
              <button
                type="button"
                className="admin-password-toggle"
                onClick={() => setShowCurrentPassword((v) => !v)}
                tabIndex={-1}
                aria-label={showCurrentPassword ? 'Hide password' : 'Show password'}
              >
                <EyeIcon visible={showCurrentPassword} />
              </button>
            </div>
          </div>

          <div className="admin-form-field">
            <label className="admin-form-label">New password</label>
            <div className="admin-password-field">
              <input
                type={showNewPassword ? 'text' : 'password'}
                className="share-email-input admin-form-input"
                placeholder="Enter new password"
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
              <>
                <div className="password-strength-meter" aria-hidden="true">
                  <span className={`password-strength-bar password-strength-${strength.level}`} />
                </div>
                <span className={`password-strength-label password-strength-label-${strength.level}`}>
                  Strength: {strength.label}
                </span>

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
              </>
            )}
          </div>

          <div className="admin-form-field">
            <label className="admin-form-label">Confirm new password</label>
            <div className="admin-password-field">
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                className={`share-email-input admin-form-input${confirmMismatch ? ' admin-form-input-invalid' : ''}`}
                placeholder="Repeat new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={saving}
                autoComplete="new-password"
              />
              <button
                type="button"
                className="admin-password-toggle"
                onClick={() => setShowConfirmPassword((v) => !v)}
                tabIndex={-1}
                aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
              >
                <EyeIcon visible={showConfirmPassword} />
              </button>
            </div>
            {confirmMismatch && <span className="admin-field-error">Passwords don't match</span>}
          </div>

          <div className="admin-form-modal-actions">
            <button type="button" className="modal-btn modal-btn-cancel" onClick={onClose} disabled={saving}>
              Close
            </button>
            <button type="submit" className="modal-btn modal-btn-confirm" disabled={saving || !canSave}>
              {saving && <span className="admin-btn-spinner" aria-hidden="true" />}
              {saving ? 'Saving…' : 'Update password'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    getFullscreenPortalRoot()
  )
}
