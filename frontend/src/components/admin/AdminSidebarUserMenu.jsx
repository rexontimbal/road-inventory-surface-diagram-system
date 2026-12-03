import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getFullscreenPortalRoot } from '../../utils/fullscreenPortal'

const GAP = 8

function initials(name) {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/**
 * Sidebar-footer identity trigger + popover, adapted from UserMenu.jsx's
 * portal/positioning/outside-click pattern -- the one structural difference
 * is that this trigger sits at the BOTTOM of the viewport, so the panel
 * anchors upward (`bottom: ...` from the trigger's top edge) instead of
 * downward, since the panel's own height isn't known until after it renders.
 * Reuses the same .user-menu-panel/.user-menu-item/-danger/-divider classes
 * as the header's UserMenu -- already white/shadow/rounded/hover-styled.
 */
export default function AdminSidebarUserMenu({ user, onOpenProfile, onOpenChangePassword, onSignOut, signingOut = false }) {
  const [open, setOpen] = useState(false)
  const [ready, setReady] = useState(false)
  const [placement, setPlacement] = useState(null) // { bottom, left, width }
  const triggerRef = useRef(null)
  const panelRef = useRef(null)

  function close() {
    setOpen(false)
    setReady(false)
  }

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return
    const rect = triggerRef.current.getBoundingClientRect()
    setPlacement({ bottom: window.innerHeight - rect.top + GAP, left: rect.left, width: rect.width })
    setReady(true)
  }, [open])

  useEffect(() => {
    if (!open) return
    function handlePointerDown(e) {
      if (triggerRef.current?.contains(e.target)) return
      if (panelRef.current?.contains(e.target)) return
      close()
    }
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
        triggerRef.current?.focus()
      }
    }
    function handleScroll(e) {
      if (panelRef.current?.contains(e.target)) return
      close()
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('scroll', handleScroll, true)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [open])

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className={`admin-sidebar-identity${open ? ' admin-sidebar-identity-open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="true"
        aria-expanded={open}
        title={user.name}
      >
        <span className="admin-sidebar-avatar" aria-hidden="true">
          {initials(user.name)}
        </span>
        <div className="admin-sidebar-identity-text">
          <div className="admin-sidebar-identity-name">
            {user.name}
            <svg
              className={`admin-sidebar-identity-chevron${open ? ' admin-sidebar-identity-chevron-open' : ''}`}
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <div className="admin-sidebar-identity-email">{user.email}</div>
        </div>
      </button>

      {open &&
        placement &&
        createPortal(
          <div
            ref={panelRef}
            className={`user-menu-panel${ready ? ' user-menu-panel-ready' : ''}`}
            style={{ bottom: placement.bottom, left: placement.left, width: placement.width }}
            role="menu"
          >
            <button
              type="button"
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                close()
                onOpenProfile()
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
                <path d="M2 21a7 7 0 0 1 14 0" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Profile
            </button>
            <button
              type="button"
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                close()
                onOpenChangePassword()
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="4" y="11" width="16" height="10" rx="2" stroke="currentColor" strokeWidth="1.7" />
                <path d="M8 11V7a4 4 0 1 1 8 0v4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              </svg>
              Change password
            </button>
            <div className="user-menu-divider" />
            <button
              type="button"
              className="user-menu-item user-menu-item-danger"
              role="menuitem"
              disabled={signingOut}
              onClick={() => {
                close()
                onSignOut()
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M16 17l5-5-5-5M21 12H9" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {signingOut ? 'Signing out…' : 'Logout'}
            </button>
          </div>,
          getFullscreenPortalRoot()
        )}
    </>
  )
}
