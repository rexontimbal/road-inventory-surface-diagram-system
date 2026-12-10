import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useModalLayer } from '../common/useModalLayer'
import { getFullscreenPortalRoot } from '../../utils/fullscreenPortal'
import { updateMyProfile, uploadMyAvatar } from '../../api/auth'
import { showToast } from '../common/DialogProvider'
import { toTitleCase } from '../../utils/text'
import ToggleSwitch from '../common/ToggleSwitch'
import ImageCropModal from '../common/ImageCropModal'

const AVATAR_MAX_BYTES = 2 * 1024 * 1024
const AVATAR_ALLOWED_EXTENSIONS = ['png', 'jpg', 'jpeg']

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
  // Read-only by default -- prevents an accidental edit from a stray click/tab
  // into a field that was only meant to be glanced at. The admin's own
  // AdminUserFormModal has no such gate since that one is opened specifically
  // TO edit someone; this one is reached from a general "view your account"
  // menu item, where read-first is the safer default.
  const [editMode, setEditMode] = useState(false)

  // Profile picture -- selecting a file opens ImageCropModal (circular
  // guide); "Crop and Save" there uploads immediately, same pattern as the
  // admin App Logo upload in SettingsSection (pick -> crop -> save in one
  // step, no separate "Save Branding"-style confirm needed).
  const [avatarCropFile, setAvatarCropFile] = useState(null)
  const [savingAvatar, setSavingAvatar] = useState(false)
  const avatarInputRef = useRef(null)

  const cardRef = useRef(null)
  const firstFocusableRef = useRef(null)
  const closeButtonRef = useRef(null)
  const { zIndex, isTop } = useModalLayer()
  const busy = savingProfile

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    // The name fields start disabled (read-only by default) -- a browser
    // won't focus a disabled input, so focus the close button instead of
    // silently landing nowhere.
    closeButtonRef.current?.focus()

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

  // Moves focus into the form the moment editing is turned on, rather than
  // leaving it sitting on the toggle/close button.
  useEffect(() => {
    if (editMode) firstFocusableRef.current?.focus()
  }, [editMode])

  function handleAvatarFileChange(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // lets picking the same file again re-fire onChange
    if (!file) return
    const extension = file.name.split('.').pop()?.toLowerCase()
    if (!AVATAR_ALLOWED_EXTENSIONS.includes(extension)) {
      showToast({ variant: 'danger', message: 'Profile picture must be a PNG or JPG file' })
      return
    }
    if (file.size > AVATAR_MAX_BYTES) {
      showToast({ variant: 'danger', message: 'Profile picture must be 2MB or smaller' })
      return
    }
    setAvatarCropFile(file)
  }

  async function handleAvatarCropped(blob) {
    setAvatarCropFile(null)
    setSavingAvatar(true)
    try {
      const updated = await uploadMyAvatar(blob)
      onUpdated(updated)
      showToast({ variant: 'success', message: 'Profile picture updated' })
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not update profile picture: ${err.message}` })
    } finally {
      setSavingAvatar(false)
    }
  }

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
      setEditMode(false)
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
          <button
            type="button"
            className="profile-avatar-btn"
            onClick={() => avatarInputRef.current?.click()}
            disabled={savingAvatar}
            aria-label="Change profile picture"
            title="Change profile picture"
          >
            {user.avatar_url ? (
              <img src={user.avatar_url} alt="" className="profile-avatar-img" />
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="profile-avatar-icon">
                <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                <path d="M2 21a7 7 0 0 1 14 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
            <span className="profile-avatar-overlay" aria-hidden="true">
              {savingAvatar ? (
                <span className="admin-btn-spinner" />
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M4 7.5h3.2l1.6-2.5h6.4l1.6 2.5H20a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1Z"
                    stroke="#fff"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                  <circle cx="12" cy="13" r="3" stroke="#fff" strokeWidth="1.6" />
                </svg>
              )}
            </span>
          </button>
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/png,image/jpeg"
            onChange={handleAvatarFileChange}
            className="admin-visually-hidden"
          />
          <h3 id="my-profile-title" className="modal-title">
            My profile
          </h3>
          <div className="modal-header-toggle">
            <span className="modal-header-toggle-label">Edit</span>
            <ToggleSwitch checked={editMode} onChange={setEditMode} disabled={busy} label="Enable editing" />
          </div>
          <button
            ref={closeButtonRef}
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
                disabled={!editMode || savingProfile}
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
                disabled={!editMode || savingProfile}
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
                disabled={!editMode || savingProfile}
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
              disabled={!editMode || savingProfile}
            />
          </div>

          <div className="admin-form-modal-actions">
            <button type="button" className="modal-btn modal-btn-cancel" onClick={onClose} disabled={busy}>
              Close
            </button>
            <button type="submit" className="modal-btn modal-btn-confirm" disabled={busy || !editMode || !canSaveProfile}>
              {savingProfile && <span className="admin-btn-spinner" aria-hidden="true" />}
              {savingProfile ? 'Saving…' : 'Save profile'}
            </button>
          </div>
        </form>
      </div>

      {avatarCropFile && (
        <ImageCropModal
          file={avatarCropFile}
          onCancel={() => setAvatarCropFile(null)}
          onCropped={handleAvatarCropped}
          saving={savingAvatar}
          shape="circle"
          outputSize={256}
          title="Crop Profile Picture"
          description="Drag to reposition, zoom to frame your face exactly how you want it."
        />
      )}
    </div>,
    getFullscreenPortalRoot()
  )
}
