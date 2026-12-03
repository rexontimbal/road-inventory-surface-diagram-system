import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useModalLayer } from '../common/useModalLayer'
import { getFullscreenPortalRoot } from '../../utils/fullscreenPortal'

/**
 * Shown once, right after creating an account or resetting someone's
 * password -- the admin's one chance to see/copy the system-generated
 * temp password (see createUser/resetPassword in api/admin.js). Closing
 * this modal is the only way to dismiss it; the password itself is never
 * re-fetchable afterward (the backend never stores or logs it past the
 * create/reset response). Violet-tinted notice box, not yellow/orange --
 * matches this app's existing admin-accent color (the Admin badge, the
 * Admin Dashboard button in the header), not a generic warning palette.
 */
export default function TemporaryPasswordModal({ userName, emailSent, tempPassword, onClose }) {
  const [copied, setCopied] = useState(false)
  const cardRef = useRef(null)
  const doneButtonRef = useRef(null)
  const { zIndex, isTop } = useModalLayer()

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    doneButtonRef.current?.focus()

    function handleKeyDown(e) {
      if (!isTop()) return
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = prevOverflow
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(tempPassword)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard API unavailable/denied -- the password is still visible
      // and selectable in the input, so there's a manual fallback either way.
    }
  }

  return createPortal(
    <div className="modal-backdrop no-print" style={{ zIndex }} onMouseDown={(e) => e.stopPropagation()}>
      <div
        className="modal-card admin-temp-password-card"
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="temp-password-title"
      >
        <div className="modal-header">
          <h3 id="temp-password-title" className="modal-title">
            Temporary Password
          </h3>
          <button type="button" className="history-modal-close" onClick={onClose} aria-label="Close" title="Close">
            ×
          </button>
        </div>

        <p className="admin-temp-password-notice">
          Shown once: write it down now. {userName} will be asked to change it on first login.
          {emailSent && ' A copy was also emailed to them.'}
        </p>

        <div className="admin-temp-password-row">
          <input type="text" className="share-email-input admin-form-input" value={tempPassword} readOnly />
          <button type="button" className="admin-temp-password-copy-btn" onClick={handleCopy}>
            {copied ? 'Copied!' : 'Copy'}
          </button>
        </div>

        <div className="admin-form-modal-actions">
          <button ref={doneButtonRef} type="button" className="modal-btn modal-btn-confirm" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>,
    getFullscreenPortalRoot()
  )
}
