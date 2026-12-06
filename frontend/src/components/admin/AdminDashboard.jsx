import { useEffect, useMemo, useState } from 'react'
import {
  createUser,
  deleteUser,
  fetchActivity,
  fetchAuditLog,
  fetchSettings,
  fetchStats,
  fetchStatTrends,
  fetchUsers,
  resetPassword,
  updateUser,
  updateUserStatus,
} from '../../api/admin'
import { showConfirm, showToast } from '../common/DialogProvider'
import AdminUserFormModal from './AdminUserFormModal'
import TemporaryPasswordModal from './TemporaryPasswordModal'
import AdminSidebarUserMenu from './AdminSidebarUserMenu'
import SettingsSection from './SettingsSection'
import MyProfileModal from '../auth/MyProfileModal'
import MyChangePasswordModal from '../auth/MyChangePasswordModal'
import CustomSelect from '../common/CustomSelect'
import Pagination from '../inventory/Pagination'

function initials(name) {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

// Only warns when SMTP IS configured but THIS send still failed -- that's
// a real problem worth flagging. When email isn't configured at all,
// email_sent is false too but that's expected/silent (the temp password
// is always shown in TemporaryPasswordModal regardless, so nothing is
// ever lost either way).
function warnIfEmailFailed(result, action = 'Account created') {
  if (result.email_configured && !result.email_sent) {
    showToast({
      variant: 'warning',
      message: `${action}, but failed to send email. Please check server logs or provide the password manually.`,
    })
  }
}

function formatDate(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function formatDateTime(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

const KIND_LABEL = { upload: 'Upload', delete: 'Delete', restore: 'Restore', edit: 'Edit', share: 'Share' }
const KIND_OPTIONS = [
  { value: 'all', label: 'All actions' },
  { value: 'upload', label: 'Upload' },
  { value: 'delete', label: 'Delete' },
  { value: 'restore', label: 'Restore' },
  { value: 'edit', label: 'Edit' },
  { value: 'share', label: 'Share' },
]
const DATE_RANGE_OPTIONS = [
  { value: 'all', label: 'All time' },
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
]

// Short "+2 added, 1 replaced" style summary of an activity entry's counts
// -- same counts the per-workspace Upload History already tracks
// (UploadLogOut), just condensed into one line for the dense admin table.
function summarizeEntry(entry) {
  const parts = []
  if (entry.added_count) parts.push(`+${entry.added_count} added`)
  if (entry.replaced_count) parts.push(`${entry.replaced_count} replaced`)
  if (entry.rejected_count) parts.push(`${entry.rejected_count} rejected`)
  if (entry.deleted_count) parts.push(`${entry.deleted_count} deleted`)
  if (entry.edited_count) parts.push(`${entry.edited_count} edited`)
  return parts.length ? parts.join(', ') : '—'
}

const NAV_ITEMS = [
  {
    key: 'overview',
    label: 'Overview',
    icon: (
      <path d="M3 10h7V3H3v7Zm0 11h7v-7H3v7Zm11 0h7v-7h-7v7Zm0-18v7h7V3h-7Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    ),
  },
  {
    key: 'users',
    label: 'Users',
    icon: (
      <>
        <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M2 21a7 7 0 0 1 14 0" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M19 8v6M16 11h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </>
    ),
  },
  {
    key: 'activity',
    label: 'Activity log',
    icon: (
      <path
        d="M12 8v4l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    ),
  },
  {
    key: 'audit',
    label: 'Audit log',
    icon: (
      <path
        d="M7 11h10M7 15h10M7 7h10M3 3h18v18H3V3Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    ),
  },
  {
    key: 'settings',
    label: 'Settings',
    icon: (
      <>
        <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.6" />
        <path
          d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2.05 2.05 0 1 1-2.9 2.9l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2.05 2.05 0 1 1-4.1 0v-.09a1.7 1.7 0 0 0-1.12-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2.05 2.05 0 1 1-2.9-2.9l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2.05 2.05 0 1 1 0-4.1h.09a1.7 1.7 0 0 0 1.56-1.12 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2.05 2.05 0 1 1 2.9-2.9l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1.03-1.56V3a2.05 2.05 0 1 1 4.1 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2.05 2.05 0 1 1 2.9 2.9l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.56 1.03H21a2.05 2.05 0 1 1 0 4.1h-.09a1.7 1.7 0 0 0-1.56 1.03Z"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      </>
    ),
  },
]

/**
 * The admin's landing page (see App.jsx: authUser.is_admin && adminDashboardView)
 * -- a dedicated control panel with its own sidebar navigation, deliberately
 * NOT the road-inventory workspace with a modal bolted on. Theme-aware
 * (same light/dark tokens as the rest of the app -- see App.css), with a
 * few fixed violet brand accents the same way the header's Share button
 * stays fixed blue regardless of theme. Admins can still reach their own
 * road-inventory workspace via "View my workspace" in the sidebar footer.
 */
export default function AdminDashboard({ currentUser, onGoToWorkspace, onSignOut, signingOut = false }) {
  const [section, setSection] = useState('overview')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  // Lifted here (not owned by UsersSection) so the sidebar's global search
  // can search the same data without a second fetch.
  const [users, setUsers] = useState(null)
  const [usersLoading, setUsersLoading] = useState(true)
  const [usersSearch, setUsersSearch] = useState('')
  const [globalQuery, setGlobalQuery] = useState('')
  // Own-profile edits (via the sidebar identity shortcut) update this
  // locally so the sidebar reflects the change immediately -- the
  // authoritative authUser in App.jsx only refreshes on next sign-in/page
  // load, same tradeoff every other "edit own name" flow in this app makes.
  const [profileOverride, setProfileOverride] = useState(null)
  const [editingSelf, setEditingSelf] = useState(false)
  const [changingOwnPassword, setChangingOwnPassword] = useState(false)
  // Lifted here (not owned by SettingsSection) so UsersSection/
  // AdminUserFormModal can also read auto_generate_employee_id without a
  // second fetch -- same reasoning as `users` above.
  const [settings, setSettings] = useState(null)
  const [settingsLoading, setSettingsLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    fetchSettings()
      .then((res) => {
        if (!cancelled) setSettings(res)
      })
      .catch((err) => {
        if (!cancelled) showToast({ variant: 'danger', message: `Could not load settings: ${err.message}` })
      })
      .finally(() => {
        if (!cancelled) setSettingsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    fetchUsers()
      .then((res) => {
        if (!cancelled) setUsers(res)
      })
      .catch((err) => {
        if (!cancelled) showToast({ variant: 'danger', message: `Could not load accounts: ${err.message}` })
      })
      .finally(() => {
        if (!cancelled) setUsersLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const displayUser = { ...currentUser, ...profileOverride }

  const globalMatches = useMemo(() => {
    const q = globalQuery.trim().toLowerCase()
    if (!q || !users) return []
    return users
      .filter(
        (u) =>
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          (u.employee_id || '').toLowerCase().includes(q)
      )
      .slice(0, 6)
  }, [globalQuery, users])

  function goToNav(key) {
    setSection(key)
    setSidebarOpen(false)
  }

  function jumpToUser(user) {
    setUsersSearch(user.email)
    setGlobalQuery('')
    goToNav('users')
  }

  function handleProfileUpdated(updated) {
    setUsers((list) => (list ? list.map((u) => (u.id === updated.id ? updated : u)) : list))
    setProfileOverride(updated)
  }

  return (
    <div className="admin-dashboard">
      {sidebarOpen && <div className="admin-sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
      <button
        type="button"
        className="admin-mobile-toggle"
        onClick={() => setSidebarOpen((o) => !o)}
        aria-label="Toggle menu"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>

      <aside className={`admin-sidebar${sidebarOpen ? ' admin-sidebar-open' : ''}`}>
        <div className="admin-sidebar-brand">
          <div className={`admin-sidebar-logo-wrap${settings?.logo_url ? ' admin-sidebar-logo-wrap-filled' : ''}`}>
            <img src={settings?.logo_url || '/logo.svg'} alt="" className="admin-sidebar-logo" />
          </div>
          <div>
            <div className="admin-sidebar-title">Admin</div>
            <div className="admin-sidebar-subtitle">{settings?.agency_name || 'Road Inventory System'}</div>
          </div>
        </div>

        <div className="admin-global-search">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="admin-global-search-icon">
            <path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-5.6-5.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <input
            type="search"
            className="admin-global-search-input"
            placeholder="Search users…"
            value={globalQuery}
            onChange={(e) => setGlobalQuery(e.target.value)}
          />
          {globalMatches.length > 0 && (
            <div className="admin-global-search-results">
              {globalMatches.map((u) => (
                <button type="button" key={u.id} className="admin-global-search-result" onClick={() => jumpToUser(u)}>
                  <span className="admin-global-search-result-name">{u.name}</span>
                  <span className="admin-global-search-result-email">{u.email}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <nav className="admin-sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`admin-sidebar-nav-item${section === item.key ? ' admin-sidebar-nav-item-active' : ''}`}
              onClick={() => goToNav(item.key)}
            >
              <span className="admin-sidebar-nav-icon" aria-hidden="true">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
                  {item.icon}
                </svg>
              </span>
              {item.label}
            </button>
          ))}
        </nav>

        <div className="admin-sidebar-footer">
          <button type="button" className="admin-sidebar-workspace-btn" onClick={onGoToWorkspace}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M9 18l-6-6 6-6M3 12h18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            View my workspace
          </button>
          <AdminSidebarUserMenu
            user={displayUser}
            onOpenProfile={() => setEditingSelf(true)}
            onOpenChangePassword={() => setChangingOwnPassword(true)}
            onSignOut={onSignOut}
            signingOut={signingOut}
          />
        </div>
      </aside>

      <main className="admin-dashboard-main">
        {section === 'overview' && <OverviewSection />}
        {section === 'users' && (
          <UsersSection
            currentUserId={currentUser.id}
            users={users}
            setUsers={setUsers}
            loading={usersLoading}
            search={usersSearch}
            onSearchChange={setUsersSearch}
            autoGenerateEmployeeId={!!settings?.auto_generate_employee_id}
          />
        )}
        {section === 'activity' && <ActivitySection />}
        {section === 'audit' && <AuditSection />}
        {section === 'settings' && (
          <SettingsSection settings={settings} loading={settingsLoading} onUpdate={setSettings} />
        )}
      </main>

      {editingSelf && (
        <MyProfileModal user={displayUser} onClose={() => setEditingSelf(false)} onUpdated={handleProfileUpdated} />
      )}
      {changingOwnPassword && (
        <MyChangePasswordModal onClose={() => setChangingOwnPassword(false)} />
      )}
    </div>
  )
}

const STATUS_ICON_PATHS = {
  ok: <path d="m5 13 4 4 10-10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />,
  warning: (
    <>
      <path
        d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M12 9v4m0 4h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  error: (
    <>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
      <path d="m9 9 6 6m0-6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </>
  ),
}

function StatusIcon({ status }) {
  return (
    <span className={`admin-status-icon admin-status-icon-${status}`} aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
        {STATUS_ICON_PATHS[status]}
      </svg>
    </span>
  )
}

// Minimal hand-rolled bar chart (no charting library -- this project avoids
// adding dependencies where plain SVG does the job, same reasoning as every
// other inline-SVG icon in this app). `countsByDay` is {YYYY-MM-DD: count};
// missing days render as a real 0 bar, not an absent one.
function TrendChart({ title, countsByDay }) {
  const days = useMemo(() => {
    const out = []
    const today = new Date()
    for (let i = 29; i >= 0; i--) {
      const d = new Date(today)
      d.setDate(d.getDate() - i)
      const key = d.toISOString().slice(0, 10)
      out.push({ key, count: countsByDay[key] || 0 })
    }
    return out
  }, [countsByDay])

  const max = Math.max(1, ...days.map((d) => d.count))
  const total = days.reduce((sum, d) => sum + d.count, 0)
  const gradientId = useMemo(
    () => `trend-gradient-${title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`,
    [title]
  )

  // Baseline sits at y=54 (3px bottom padding), 4px top padding -- so the
  // tallest point never quite touches either edge of the 60-tall viewBox.
  const points = days.map((d, i) => ({
    x: (i / (days.length - 1)) * 300,
    y: 54 - (d.count / max) * 47,
  }))
  const lineD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const areaD = `${lineD} L ${points[points.length - 1].x.toFixed(1)},54 L ${points[0].x.toFixed(1)},54 Z`

  return (
    <div className="admin-chart-card">
      <div className="admin-chart-header">
        <span className="admin-chart-title">{title}</span>
        <span className="admin-chart-total">{total} in last 30 days</span>
      </div>
      {total === 0 ? (
        <div className="admin-chart-empty">
          <svg viewBox="0 0 300 60" className="admin-chart-svg" preserveAspectRatio="none" aria-hidden="true">
            <line x1="0" y1="54" x2="300" y2="54" stroke="var(--border-strong)" strokeWidth="1.5" strokeDasharray="4 5" />
          </svg>
          <span className="admin-chart-empty-label">Not enough data to display trend</span>
        </div>
      ) : (
        <svg viewBox="0 0 300 60" className="admin-chart-svg" preserveAspectRatio="none">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={areaD} fill={`url(#${gradientId})`} stroke="none" />
          <path d={lineD} className="admin-chart-line" fill="none" strokeLinejoin="round" strokeLinecap="round">
            <title>{title}</title>
          </path>
          {/* Marker dots on every day that actually has data -- a flat 30-day
              line with one tiny step (or a single data point total) is easy
              to miss otherwise, since the line itself only visibly moves at
              those points. */}
          {points
            .map((p, i) => ({ p, count: days[i].count, key: days[i].key }))
            .filter((x) => x.count > 0)
            .map((x) => (
              <circle key={x.key} cx={x.p.x} cy={x.p.y} r="2.6" className="admin-chart-dot">
                <title>
                  {x.key}: {x.count}
                </title>
              </circle>
            ))}
        </svg>
      )}
    </div>
  )
}

// Inline SVG paths (no icon-library dependency -- same reasoning as every
// other icon in this app), one per stat tile, each paired with a "tone"
// class (App.css) controlling its circle's background/icon color.
const STAT_ICONS = {
  accounts: (
    <>
      <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M2 21a7 7 0 0 1 14 0" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  shield: (
    <path
      d="M12 3 4 6v6c0 5 3.4 8.5 8 9 4.6-.5 8-4 8-9V6l-8-3Z"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M3 12h18M12 3c2.5 2.5 2.5 15.5 0 18M12 3c-2.5 2.5-2.5 15.5 0 18"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 11V7a4 4 0 1 1 8 0v4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </>
  ),
  folder: (
    <path
      d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
  ),
  road: <path d="M6 19 11 5m2 0 5 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />,
  ruler: (
    <path
      d="M4 12h16M7 9v6M11 9v6M15 9v6M17 9v6"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  upload: (
    <>
      <path d="M12 16V4m0 0 4 4m-4-4-4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
}

function OverviewSection() {
  const [stats, setStats] = useState(null)
  const [trends, setTrends] = useState(null)
  const [health, setHealth] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetchStats(),
      fetchStatTrends(),
      fetch('/api/health', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([statsRes, trendsRes, healthRes]) => {
        if (cancelled) return
        setStats(statsRes)
        setTrends(trendsRes)
        setHealth(healthRes)
      })
      .catch((err) => {
        if (!cancelled) showToast({ variant: 'danger', message: `Could not load overview: ${err.message}` })
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const tiles = stats
    ? [
        { label: 'Total accounts', value: stats.total_users, tone: 'purple', icon: STAT_ICONS.accounts },
        { label: 'Admins', value: stats.total_admins, tone: 'indigo', icon: STAT_ICONS.shield },
        { label: 'Google sign-in', value: stats.google_users, tone: 'blue', icon: STAT_ICONS.globe },
        { label: 'Password accounts', value: stats.password_users, tone: 'slate', icon: STAT_ICONS.lock },
        { label: 'Workspaces with data', value: stats.workspaces_with_data, tone: 'cyan', icon: STAT_ICONS.folder },
        { label: 'Road sections', value: stats.total_sections, tone: 'green', icon: STAT_ICONS.road },
        { label: 'Total network length', value: `${stats.total_length_km} km`, tone: 'teal', icon: STAT_ICONS.ruler },
        { label: 'Total uploads', value: stats.total_uploads, tone: 'amber', icon: STAT_ICONS.upload },
      ]
    : []

  return (
    <>
      <div className="admin-main-header">
        <h2 className="admin-main-title">Overview</h2>
      </div>
      {loading ? (
        <div className="admin-dashboard-panel admin-table-empty">Loading…</div>
      ) : (
        <>
          <div className="admin-stat-grid">
            {tiles.map((tile) => (
              <div className="admin-stat-tile" key={tile.label}>
                <span className={`admin-stat-icon admin-stat-icon-${tile.tone}`} aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                    {tile.icon}
                  </svg>
                </span>
                <span className="admin-stat-value">{tile.value}</span>
                <span className="admin-stat-label">{tile.label}</span>
              </div>
            ))}
          </div>

          <div className="admin-chart-grid">
            {trends && <TrendChart title="New accounts" countsByDay={trends.signups_by_day} />}
            {trends && <TrendChart title="Uploads" countsByDay={trends.uploads_by_day} />}
          </div>

          <div className="admin-status-panel">
            <div className="admin-status-panel-title">System health</div>
            <div className="admin-status-row">
              <StatusIcon status={health ? 'ok' : 'error'} />
              <span>Backend {health ? 'reachable' : 'unreachable'}</span>
            </div>
            {health && (
              <div className="admin-status-row">
                <StatusIcon status="ok" />
                <span>
                  Database ({health.database}) connected
                </span>
              </div>
            )}
            {health && (
              <div className="admin-status-row">
                <StatusIcon status={health.auth_configured ? 'ok' : 'warning'} />
                <span>Google sign-in {health.auth_configured ? 'configured' : 'not configured'}</span>
              </div>
            )}
          </div>
        </>
      )}
    </>
  )
}

const USER_SORT_FIELDS = {
  name: (u) => u.name.toLowerCase(),
  employee_id: (u) => (u.employee_id || '').toLowerCase(),
  method: (u) => (u.has_google ? 'google' : 'password'),
  role: (u) => (u.is_admin ? 1 : 0),
  created_at: (u) => u.created_at,
  last_login_at: (u) => u.last_login_at,
}
const USERS_PAGE_SIZE = 10

function SortHeader({ field, label, sort, onSort }) {
  const active = sort.field === field
  return (
    <th>
      <button type="button" className="admin-sort-th" onClick={() => onSort(field)}>
        {label}
        {active && <span className="admin-sort-arrow">{sort.dir === 'asc' ? '▲' : '▼'}</span>}
      </button>
    </th>
  )
}

function UsersSection({ currentUserId, users, setUsers, loading, search, onSearchChange, autoGenerateEmployeeId }) {
  const [busyId, setBusyId] = useState(null)
  const [modal, setModal] = useState(null) // { mode: 'create' | 'edit', user? }
  // Drives TemporaryPasswordModal -- set right after create or reset
  // succeeds, { userName, emailSent, tempPassword }. Cleared on close;
  // the password is never re-fetchable afterward (see api/admin.js).
  const [tempPasswordInfo, setTempPasswordInfo] = useState(null)
  const [sort, setSort] = useState({ field: null, dir: 'asc' })
  const [page, setPage] = useState(1)

  function handleSort(field) {
    setSort((prev) => {
      if (prev.field !== field) return { field, dir: 'asc' }
      if (prev.dir === 'asc') return { field, dir: 'desc' }
      return { field: null, dir: 'asc' }
    })
    setPage(1)
  }

  async function handleCreateSubmit({ firstName, middleName, lastName, employeeId, email, department, isAdmin }) {
    const created = await createUser({ firstName, middleName, lastName, employeeId, email, department, isAdmin })
    setUsers((list) => [...list, created])
    setTempPasswordInfo({ userName: created.name, emailSent: created.email_sent, tempPassword: created.temp_password })
    warnIfEmailFailed(created)
  }

  async function handleEditSubmit(user, { firstName, middleName, lastName, employeeId, department, isAdmin }) {
    const updated = await updateUser(user.id, { firstName, middleName, lastName, employeeId, department, isAdmin })
    setUsers((list) => list.map((u) => (u.id === updated.id ? updated : u)))
    showToast({ variant: 'success', message: `Updated ${updated.name}` })
  }

  async function handleResetPassword(user) {
    const confirmed = await showConfirm({
      title: `Reset Password: ${user.name}`,
      message:
        "This generates a new temporary password and requires " +
        `${user.name} to change it on next login. Their current password stops working immediately.`,
      confirmText: 'Reset Password',
      variant: 'info',
    })
    if (!confirmed) return
    setBusyId(user.id)
    try {
      const result = await resetPassword(user.id)
      setTempPasswordInfo({ userName: user.name, emailSent: result.email_sent, tempPassword: result.temp_password })
      warnIfEmailFailed(result, 'Password reset')
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not reset password: ${err.message}` })
    } finally {
      setBusyId(null)
    }
  }

  async function handleToggleAdmin(user) {
    setBusyId(user.id)
    try {
      const updated = await updateUser(user.id, { isAdmin: !user.is_admin })
      setUsers((list) => list.map((u) => (u.id === updated.id ? updated : u)))
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not update: ${err.message}` })
    } finally {
      setBusyId(null)
    }
  }

  async function handleToggleStatus(user) {
    // Matches the status-pill/icon-button checks above: treat anything
    // other than an explicit `false` as active, so a missing/stale field
    // never flips this to "activating" for an already-active user.
    const activating = user.is_active === false
    const confirmed = await showConfirm({
      title: `${activating ? 'Activate' : 'Deactivate'} ${user.name}?`,
      message: activating
        ? `${user.name} will be able to sign in again.`
        : `${user.name} will no longer be able to log in.`,
      confirmText: activating ? 'Activate' : 'Deactivate',
      variant: activating ? 'info' : 'danger',
    })
    if (!confirmed) return
    setBusyId(user.id)
    try {
      const updated = await updateUserStatus(user.id, activating)
      setUsers((list) => list.map((u) => (u.id === updated.id ? updated : u)))
      showToast({ variant: 'success', message: `${updated.name} ${activating ? 'activated' : 'deactivated'}` })
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not update status: ${err.message}` })
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(user) {
    const confirmed = await showConfirm({
      title: 'Delete account?',
      message: `${user.name} (${user.email}) will no longer be able to sign in.`,
      confirmText: 'Delete account',
      variant: 'danger',
    })
    if (!confirmed) return
    setBusyId(user.id)
    try {
      await deleteUser(user.id)
      setUsers((list) => list.filter((u) => u.id !== user.id))
      showToast({ variant: 'info', message: `Deleted ${user.name}'s account` })
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not delete: ${err.message}` })
    } finally {
      setBusyId(null)
    }
  }

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase()
    let list = users || []
    if (q) {
      list = list.filter(
        (u) =>
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          (u.employee_id || '').toLowerCase().includes(q)
      )
    }
    if (sort.field) {
      const key = USER_SORT_FIELDS[sort.field]
      list = [...list].sort((a, b) => {
        const av = key(a)
        const bv = key(b)
        if (av < bv) return sort.dir === 'asc' ? -1 : 1
        if (av > bv) return sort.dir === 'asc' ? 1 : -1
        return 0
      })
    }
    return list
  }, [users, search, sort])

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / USERS_PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageUsers = filteredUsers.slice((currentPage - 1) * USERS_PAGE_SIZE, currentPage * USERS_PAGE_SIZE)

  return (
    <>
      <div className="admin-main-header">
        <h2 className="admin-main-title">Users</h2>
        <button type="button" className="admin-dashboard-add-btn" onClick={() => setModal({ mode: 'create' })}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          Add account
        </button>
      </div>

      <div className="admin-dashboard-panel">
        <input
          type="search"
          className="admin-dashboard-input admin-search-input"
          placeholder="Search by name, email, or employee ID…"
          value={search}
          onChange={(e) => {
            onSearchChange(e.target.value)
            setPage(1)
          }}
        />

        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <SortHeader field="name" label="Name" sort={sort} onSort={handleSort} />
                <SortHeader field="employee_id" label="Employee ID" sort={sort} onSort={handleSort} />
                <SortHeader field="method" label="Method" sort={sort} onSort={handleSort} />
                <SortHeader field="role" label="Role" sort={sort} onSort={handleSort} />
                <SortHeader field="created_at" label="Created" sort={sort} onSort={handleSort} />
                <SortHeader field="last_login_at" label="Last login" sort={sort} onSort={handleSort} />
                <th></th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={7} className="admin-table-empty">
                    Loading…
                  </td>
                </tr>
              )}
              {!loading && users?.length > 0 && filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={7} className="admin-table-empty">
                    No accounts match "{search}".
                  </td>
                </tr>
              )}
              {!loading && users?.length === 0 && (
                <tr>
                  <td colSpan={7} className="admin-table-empty">
                    No accounts yet.
                  </td>
                </tr>
              )}
              {!loading &&
                pageUsers.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <div className="admin-table-identity">
                        <span className="admin-table-avatar" aria-hidden="true">
                          {initials(user.name)}
                        </span>
                        <div>
                          <div className="admin-table-name">
                            {user.name}
                            {user.id === currentUserId && <span className="admin-you-badge">You</span>}
                          </div>
                          <div className="admin-table-email">{user.email}</div>
                          {user.department && <div className="admin-table-email">{user.department}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="admin-table-muted">{user.employee_id || '—'}</td>
                    <td>{user.has_google ? 'Google' : 'Password'}</td>
                    <td>
                      <div className="admin-role-status-cell">
                        {user.is_admin ? <span className="admin-badge">Admin</span> : <span className="admin-table-muted">User</span>}
                        <span
                          className={`admin-status-pill${user.is_active === false ? ' admin-status-pill-inactive' : ' admin-status-pill-active'}`}
                        >
                          <span className="admin-status-pill-dot" aria-hidden="true" />
                          {user.is_active === false ? 'Inactive' : 'Active'}
                        </span>
                      </div>
                    </td>
                    <td className="admin-table-muted">{formatDate(user.created_at)}</td>
                    <td className="admin-table-muted">{formatDate(user.last_login_at)}</td>
                    <td>
                      <div className="admin-table-actions">
                        <button
                          type="button"
                          className="admin-icon-btn"
                          onClick={() => setModal({ mode: 'edit', user })}
                          disabled={busyId === user.id}
                          title="Edit account"
                          aria-label={`Edit ${user.name}`}
                        >
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path
                              d="M4 20h4L18.5 9.5a2.12 2.12 0 0 0-3-3L5 17v3Z"
                              stroke="currentColor"
                              strokeWidth="1.7"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className={`admin-icon-btn${user.is_admin ? ' admin-icon-btn-active' : ''}`}
                          onClick={() => handleToggleAdmin(user)}
                          disabled={busyId === user.id || user.id === currentUserId}
                          title={
                            user.id === currentUserId
                              ? "You can't change your own admin access"
                              : user.is_admin
                              ? 'Remove admin access'
                              : 'Make admin'
                          }
                          aria-label={user.is_admin ? `Remove admin access from ${user.name}` : `Make ${user.name} an admin`}
                        >
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path
                              d="M12 3 4 6v6c0 5 3.4 8.5 8 9 4.6-.5 8-4 8-9V6l-8-3Z"
                              stroke="currentColor"
                              strokeWidth="1.7"
                              strokeLinejoin="round"
                              fill={user.is_admin ? 'currentColor' : 'none'}
                              fillOpacity={user.is_admin ? 0.18 : 0}
                            />
                          </svg>
                        </button>
                        {user.has_password && (
                          <button
                            type="button"
                            className="admin-icon-btn"
                            onClick={() => handleResetPassword(user)}
                            disabled={busyId === user.id}
                            title="Reset password"
                            aria-label={`Reset password for ${user.name}`}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                              <path
                                d="M15.75 5.25a3 3 0 0 1 3 3m3 0a6 6 0 0 1-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1 1 21.75 8.25Z"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </button>
                        )}
                        <button
                          type="button"
                          className={`admin-icon-btn${user.is_active === false ? ' admin-icon-btn-success' : ''}`}
                          onClick={() => handleToggleStatus(user)}
                          disabled={busyId === user.id || user.id === currentUserId}
                          title={
                            user.id === currentUserId
                              ? "You can't deactivate your own account"
                              : user.is_active === false
                              ? 'Activate account'
                              : 'Deactivate account'
                          }
                          aria-label={
                            user.is_active === false ? `Activate ${user.name}'s account` : `Deactivate ${user.name}'s account`
                          }
                        >
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path d="M12 3v8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                            <path d="M7 6a8 8 0 1 0 10 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className="admin-icon-btn admin-icon-btn-danger"
                          onClick={() => handleDelete(user)}
                          disabled={busyId === user.id || user.id === currentUserId}
                          title={user.id === currentUserId ? "You can't delete your own account" : 'Delete account'}
                          aria-label={`Delete ${user.name}'s account`}
                        >
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path
                              d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14"
                              stroke="currentColor"
                              strokeWidth="1.7"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        {!loading && filteredUsers.length > 0 && (
          <Pagination
            page={currentPage}
            totalPages={totalPages}
            totalRecords={filteredUsers.length}
            onPageChange={setPage}
            itemLabel="accounts"
          />
        )}
      </div>

      {modal?.mode === 'create' && (
        <AdminUserFormModal
          mode="create"
          onClose={() => setModal(null)}
          onSubmit={handleCreateSubmit}
          autoGenerateEmployeeId={autoGenerateEmployeeId}
        />
      )}
      {modal?.mode === 'edit' && (
        <AdminUserFormModal
          mode="edit"
          user={modal.user}
          onClose={() => setModal(null)}
          onSubmit={(data) => handleEditSubmit(modal.user, data)}
        />
      )}
      {tempPasswordInfo && (
        <TemporaryPasswordModal
          userName={tempPasswordInfo.userName}
          emailSent={tempPasswordInfo.emailSent}
          tempPassword={tempPasswordInfo.tempPassword}
          onClose={() => setTempPasswordInfo(null)}
        />
      )}
    </>
  )
}

const ACTIVITY_PAGE_SIZE = 20

function ActivitySection() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState('all')
  const [dateRange, setDateRange] = useState('all')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetchActivity({ page, pageSize: ACTIVITY_PAGE_SIZE, search, kind, dateRange })
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((err) => {
        if (!cancelled) showToast({ variant: 'danger', message: `Could not load activity: ${err.message}` })
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [page, search, kind, dateRange])

  const entries = data?.entries

  return (
    <>
      <div className="admin-main-header">
        <h2 className="admin-main-title">Activity log</h2>
        <span className="admin-main-subtitle">Road-data actions across every workspace</span>
      </div>

      <div className="admin-dashboard-panel">
        <div className="admin-filter-row">
          <input
            type="search"
            className="admin-dashboard-input admin-search-input admin-filter-search"
            placeholder="Search by file, workspace, or actor…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(1)
            }}
          />
          <CustomSelect
            size="sm"
            value={kind}
            onChange={(v) => {
              setKind(v)
              setPage(1)
            }}
            options={KIND_OPTIONS}
            ariaLabel="Filter by action"
          />
          <CustomSelect
            size="sm"
            value={dateRange}
            onChange={(v) => {
              setDateRange(v)
              setPage(1)
            }}
            options={DATE_RANGE_OPTIONS}
            ariaLabel="Filter by date"
          />
        </div>

        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Workspace</th>
                <th>Action</th>
                <th>File</th>
                <th>Summary</th>
                <th>By</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={7} className="admin-table-empty">
                    Loading…
                  </td>
                </tr>
              )}
              {!loading && entries?.length === 0 && (
                <tr>
                  <td colSpan={7} className="admin-table-empty">
                    No activity matches these filters.
                  </td>
                </tr>
              )}
              {!loading &&
                entries?.map((entry) => (
                  <tr key={entry.id}>
                    <td className="admin-table-muted">{formatDateTime(entry.timestamp)}</td>
                    <td>
                      {entry.workspace_owner_name || entry.workspace_owner_email || (
                        <span className="admin-table-muted">—</span>
                      )}
                    </td>
                    <td>{KIND_LABEL[entry.kind] || entry.kind}</td>
                    <td className="admin-table-muted">{entry.file_name || '—'}</td>
                    <td className="admin-table-muted">{summarizeEntry(entry)}</td>
                    <td className="admin-table-muted">
                      {entry.actor_name || (entry.is_guest_action ? 'Guest' : 'Unknown')}
                    </td>
                    <td className="admin-table-muted">{entry.status}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        {!loading && data && data.total_records > 0 && (
          <Pagination
            page={data.page}
            totalPages={data.total_pages}
            totalRecords={data.total_records}
            onPageChange={setPage}
            itemLabel="actions"
          />
        )}
      </div>
    </>
  )
}

const AUDIT_PAGE_SIZE = 20
const AUDIT_ACTION_LABEL = {
  create_user: 'Created account',
  update_user: 'Updated account',
  delete_user: 'Deleted account',
  force_logout_all: 'Forced logout of all users',
}

function AuditSection() {
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetchAuditLog({ page, pageSize: AUDIT_PAGE_SIZE })
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((err) => {
        if (!cancelled) showToast({ variant: 'danger', message: `Could not load audit log: ${err.message}` })
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [page])

  const entries = data?.entries

  return (
    <>
      <div className="admin-main-header">
        <h2 className="admin-main-title">Audit log</h2>
        <span className="admin-main-subtitle">Admin account-management actions (create/edit/delete/promote)</span>
      </div>

      <div className="admin-dashboard-panel">
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Action</th>
                <th>Target account</th>
                <th>Changed by</th>
                <th>Changes</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={5} className="admin-table-empty">
                    Loading…
                  </td>
                </tr>
              )}
              {!loading && entries?.length === 0 && (
                <tr>
                  <td colSpan={5} className="admin-table-empty">
                    No admin actions recorded yet.
                  </td>
                </tr>
              )}
              {!loading &&
                entries?.map((entry) => (
                  <tr key={entry.id}>
                    <td className="admin-table-muted">{formatDateTime(entry.timestamp)}</td>
                    <td>{AUDIT_ACTION_LABEL[entry.action] || entry.action}</td>
                    <td className="admin-table-muted">{entry.target_email || '—'}</td>
                    <td className="admin-table-muted">{entry.actor_name || 'Unknown'}</td>
                    <td className="admin-table-muted">
                      {entry.changes.length === 0
                        ? '—'
                        : entry.changes
                            .map((c) => (c.old != null ? `${c.field}: ${c.old} → ${c.new}` : `${c.field}: ${c.new}`))
                            .join('; ')}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        {!loading && data && data.total_records > 0 && (
          <Pagination
            page={data.page}
            totalPages={data.total_pages}
            totalRecords={data.total_records}
            onPageChange={setPage}
            itemLabel="actions"
          />
        )}
      </div>
    </>
  )
}
