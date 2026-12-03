import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useModalLayer } from '../common/useModalLayer'
import { getFullscreenPortalRoot } from '../../utils/fullscreenPortal'
import { updateMyProfile } from '../../api/auth'
import { showToast } from '../common/DialogProvider'
import { toTitleCase } from '../../utils/text'

/**
 * Self-service profile, reachable by ANY signed-in user via UserMenu's
 * "Profile" item (not admin-gated, unlike AdminUserFormModal). Password
 * changes live in the separate MyChangePasswordModal, reached via its own
 * menu item -- different API call (PATCH /api/auth/me vs POST
 * /api/auth/change-password) with unrelated success/failure. Deliberately
 * excludes email, employee ID, and role -- see MyProfileUpdateIn on the
 * backend for why those stay admin-only.
 */
export default function MyProfileModal({ user, onClose, onUpdated }) {
  const [firstName, setFirstName] = useState(user.first_name || '')
  const [middleName, setMiddleName] = useState(user.middle_name || '')
  const [lastName, setLastName] = useState(user.last_name || '')
  const [department, setDepartment] = useState(user.department || '')
  const [savingProfile, setSavingProfile] = useState(false)

  const cardRef = useRef(null)
  const firstFocusableRef = useRef(null)
  const { zIndex, isTop } = useModalLayer()
  const busy = savingProfile

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    firstFocusableRef.current?.focus()

    function handleKeyDown(e) {
      if (!isTop()) return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (!busy) onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = prevOverflow
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const canSaveProfile = firstName.trim() && lastName.trim()

  async function handleSaveProfile(e) {
    e.preventDefault()
    if (!canSaveProfile) return
    setSavingProfile(true)
    try {
      const updated = await updateMyProfile({
        firstName: firstName.trim(),
        middleName: middleName.trim(),
        lastName: lastName.trim(),
        department: department.trim(),
      })
      onUpdated(updated)
      showToast({ variant: 'success', message: 'Profile updated' })
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not update profile: ${err.message}` })
    } finally {
      setSavingProfile(false)
    }
  }

  return createPortal(
    <div
      className="modal-backdrop no-print"
      style={{ zIndex }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        className="modal-card admin-form-modal-card"
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="my-profile-title"
      >
        <div className="modal-header">
          <div className="modal-icon modal-icon-info" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
              <path d="M2 21a7 7 0 0 1 14 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <h3 id="my-profile-title" className="modal-title">
            My profile
          </h3>
          <button
            type="button"
            className="history-modal-close"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            title="Close"
          >
            ×
          </button>
        </div>

        <form className="admin-form-modal-body" onSubmit={handleSaveProfile}>
          <div className="admin-form-field">
            <label className="admin-form-label">Email address</label>
            <input type="email" className="share-email-input admin-form-input" value={user.email} disabled readOnly />
            <span className="admin-field-hint">Email can't be changed here — contact an administrator.</span>
          </div>

          <div className="admin-form-row admin-form-row-3">
            <div className="admin-form-field">
              <label className="admin-form-label">First name</label>
              <input
                ref={firstFocusableRef}
                type="text"
                className="share-email-input admin-form-input admin-form-input-capitalize"
                value={firstName}
                onChange={(e) => setFirstName(toTitleCase(e.target.value))}
                disabled={savingProfile}
                autoComplete="given-name"
              />
            </div>
            <div className="admin-form-field">
              <label className="admin-form-label">Middle name</label>
              <input
                type="text"
                className="share-email-input admin-form-input admin-form-input-capitalize"
                placeholder="Optional"
                value={middleName}
                onChange={(e) => setMiddleName(toTitleCase(e.target.value))}
                disabled={savingProfile}
                autoComplete="additional-name"
              />
            </div>
            <div className="admin-form-field">
              <label className="admin-form-label">Last name</label>
              <input
                type="text"
                className="share-email-input admin-form-input admin-form-input-capitalize"
                value={lastName}
                onChange={(e) => setLastName(toTitleCase(e.target.value))}
                disabled={savingProfile}
                autoComplete="family-name"
              />
            </div>
          </div>

          <div className="admin-form-field">
            <label className="admin-form-label">Department / Position</label>
            <input
              type="text"
              className="share-email-input admin-form-input"
              placeholder="Optional"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              disabled={savingProfile}
            />
          </div>

          <div className="admin-form-modal-actions">
            <button type="button" className="modal-btn modal-btn-cancel" onClick={onClose} disabled={busy}>
              Close
            </button>
            <button type="submit" className="modal-btn modal-btn-confirm" disabled={busy || !canSaveProfile}>
              {savingProfile && <span className="admin-btn-spinner" aria-hidden="true" />}
              {savingProfile ? 'Saving…' : 'Save profile'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    getFullscreenPortalRoot()
  )
}
