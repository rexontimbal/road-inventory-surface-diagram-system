import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { showAlert } from './common/DialogProvider'
import UserMenu from './auth/UserMenu'
import { registerHeaderToastSlot } from '../utils/headerToastSlot'

// Two thresholds (not one) so a scroll position that lands between them can't
// flip the header back and forth -- it only switches state when scrollY
// crosses OUT of the dead zone in one direction.
const SHRINK_ON_Y = 60
const EXPAND_BELOW_Y = 20

const HOW_TO_USE_STEPS = [
  { title: 'Upload', detail: 'Upload your road inventory Excel file in "1. Upload Excel File".' },
  { title: 'Select section', detail: 'Pick a District, then a Section ID from "2. Select Section" to load its segments.' },
  { title: 'Set range', detail: 'Adjust the Start/End Station and diagram settings in "3. Diagram Settings".' },
  { title: 'Generate', detail: 'Click "Generate Road Surface Diagram" to draw the strip map.' },
  { title: 'Print / Export', detail: 'Use "Print / PDF" or "Export PNG" above the diagram to save it.' },
]

const KEYBOARD_SHORTCUTS = [
  { keys: '/', detail: 'Focus the Section filter' },
  { keys: 'G', detail: 'Generate the diagram (when enabled)' },
  { keys: 'F', detail: 'Open the diagram fullscreen (when generated)' },
  { keys: 'U', detail: 'Open Choose Excel File' },
  { keys: 'H', detail: 'Open Upload History' },
  { keys: '?', detail: 'Open this help' },
]

export function openHowToUse() {
  showAlert({
    title: 'How to use this system',
    confirmText: 'Got it',
    variant: 'info',
    message: (
      <>
        <ol className="how-to-use-list">
          {HOW_TO_USE_STEPS.map((step, i) => (
            <li key={step.title}>
              <span className="how-to-use-step-n">{i + 1}</span>
              <span>
                <strong>{step.title}.</strong> {step.detail}
              </span>
            </li>
          ))}
        </ol>
        <div className="how-to-use-shortcuts">
          <strong>Keyboard shortcuts</strong>
          <ul className="shortcut-list">
            {KEYBOARD_SHORTCUTS.map((s) => (
              <li key={s.keys}>
                <kbd>{s.keys}</kbd>
                <span>{s.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      </>
    ),
  })
}

export default function Header({
  summary,
  onOpenNetworkBreakdown,
  authUser,
  systemName = 'Road Inventory & Surface Diagram System',
  logoUrl = null,
  onSignOut,
  signingOut = false,
  onOpenHistory,
  onOpenProfile,
  onOpenChangePassword,
  workspaceContext,
  onSwitchWorkspace,
  onOpenShare,
  shareCount = 0,
  notifications,
  onDropdownClose,
  onOpenAdminDashboard,
}) {
  const [shrunk, setShrunk] = useState(false)
  const shrunkRef = useRef(false)
  const tickingRef = useRef(false)
  const toastSlotRef = useRef(null)

  // Hands the slot DOM node to DialogProvider (see headerToastSlot.js) --
  // layout effect (not plain effect) so it's registered before the first
  // paint, and before any toast fired during this same mount could race it.
  useLayoutEffect(() => {
    registerHeaderToastSlot(toastSlotRef.current)
    return () => registerHeaderToastSlot(null)
  }, [])
  const isOwnWorkspace = !workspaceContext || workspaceContext.mode === 'own'

  useEffect(() => {
    function applyScrollState() {
      tickingRef.current = false
      const y = window.scrollY
      // Hysteresis: only cross state in one direction per threshold, so a
      // scrollY sitting in the 20-60 dead zone (which the header's own
      // shrink/expand can nudge by a few px via rounding/layout) never
      // flips the state back and forth.
      if (!shrunkRef.current && y > SHRINK_ON_Y) {
        shrunkRef.current = true
        setShrunk(true)
      } else if (shrunkRef.current && y < EXPAND_BELOW_Y) {
        shrunkRef.current = false
        setShrunk(false)
      }
    }

    function handleScroll() {
      if (tickingRef.current) return
      tickingRef.current = true
      window.requestAnimationFrame(applyScrollState)
    }

    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  const hasStats = !!summary && summary.roads.length > 0

  return (
    <>
    <header className={`app-header no-print${shrunk ? ' app-header-shrunk' : ''}`}>
      <div className="app-header-inner">
        <div className="app-header-brand">
          <div className={`app-logo-wrap${logoUrl ? ' app-logo-wrap-filled' : ''}`}>
            <img src={logoUrl || '/logo.svg'} alt="" className="app-logo" />
          </div>
          <div className="app-header-title-col">
            <h1>{systemName}</h1>
            <p>Excel-Based Road Inventory Management</p>
          </div>
        </div>

        {/* The free space between the title and the right-side button group
            -- toasts portal directly into this node (see headerToastSlot.js)
            so they're automatically centered in whatever room is actually
            left, via plain flex layout, and can never overlap either side. */}
        <div className="app-header-toast-slot no-print" ref={toastSlotRef} />

        <div className="app-header-right">
          {hasStats && (
            <>
              <div className="header-stats">
                <span className="header-stat-chip">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M6 19 11 5m2 0 5 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  {summary.roads.length} section{summary.roads.length !== 1 ? 's' : ''}
                </span>
                <span className="header-stat-chip">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M4 12h16M7 9v6M11 9v6M15 9v6M17 9v6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  {(summary.total_length_m / 1000).toFixed(1)} km
                </span>
                <button
                  type="button"
                  className="header-stat-chip header-stat-chip-good header-stat-chip-toggle"
                  onClick={onOpenNetworkBreakdown}
                  title="Show network breakdown"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="m6 12 4 4 8-9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  {summary.pct}% asphalted
                  <svg
                    className="header-stat-chip-chevron"
                    width="10"
                    height="10"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </div>
            </>
          )}
          <button
            type="button"
            className="header-help-btn"
            title="How to use this system"
            aria-label="How to use this system"
            onClick={openHowToUse}
          >
            ?
          </button>
          <button
              type="button"
              className="header-share-btn"
              onClick={isOwnWorkspace ? onOpenShare : undefined}
              disabled={!isOwnWorkspace}
              title={isOwnWorkspace ? 'Share' : 'Only the owner can share'}
              aria-label={
                isOwnWorkspace
                  ? shareCount > 0
                    ? `Share · shared with ${shareCount} ${shareCount === 1 ? 'person' : 'people'}`
                    : 'Share'
                  : 'Only the owner can share'
              }
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                <path d="M2 21a7 7 0 0 1 14 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M19 8v6M16 11h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
              <span className="header-share-label">Share</span>
              {isOwnWorkspace && shareCount > 0 && (
                <span className="header-share-count" aria-hidden="true">
                  &middot; {shareCount}
                </span>
              )}
              {isOwnWorkspace && shareCount > 0 && <span className="header-share-dot" aria-hidden="true" />}
            </button>
          {authUser.is_admin && (
            <button
              type="button"
              className="header-admin-dashboard-btn"
              onClick={onOpenAdminDashboard}
              title="Switch to Admin Dashboard"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3" y="3" width="7" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
                <rect x="14" y="3" width="7" height="5" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
                <rect x="14" y="12" width="7" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
                <rect x="3" y="16" width="7" height="5" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
              </svg>
              Admin Dashboard
            </button>
          )}
          <UserMenu
            user={authUser}
            onSignOut={onSignOut}
            signingOut={signingOut}
            onOpenHistory={onOpenHistory}
            onOpenProfile={onOpenProfile}
            onOpenChangePassword={onOpenChangePassword}
            workspaceContext={workspaceContext}
            onSwitchWorkspace={onSwitchWorkspace}
            notifications={notifications}
            onDropdownClose={onDropdownClose}
          />
        </div>
      </div>
    </header>
    <div className="app-header-spacer no-print" aria-hidden="true" />
    </>
  )
}
