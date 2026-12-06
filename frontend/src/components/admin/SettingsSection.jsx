import { useEffect, useState } from 'react'
import { exportAuditLogCsv, exportUsersCsv, forceLogoutAll, updateSettings } from '../../api/admin'
import { showConfirm, showToast } from '../common/DialogProvider'
import CustomSelect from '../common/CustomSelect'
import ToggleSwitch from '../common/ToggleSwitch'

const CURRENT_YEAR = new Date().getFullYear()

const SESSION_TIMEOUT_OPTIONS = [
  { value: 15, label: '15 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 60, label: '1 hour' },
  { value: 120, label: '2 hours' },
]

/**
 * Admin-only system settings, laid out as a responsive card grid (2 columns
 * on desktop, 1 on narrow screens -- see .admin-settings-grid in App.css)
 * rather than one long column, now that there's more than a single card's
 * worth of content. `settings`/`onUpdate` are owned by AdminDashboard
 * (fetched once there, same pattern as `users`) since UsersSection/
 * AdminUserFormModal also need to read auto_generate_employee_id.
 *
 * Every control here is wired to a real backend effect -- no decorative
 * toggles. Deliberately NOT included: an "Enable Auto-Backup" toggle --
 * this app's existing backup/restore (routers/backup.py) is an on-demand
 * per-workspace export with no scheduler/background-job infrastructure
 * behind it (this is a synchronous FastAPI app with no task queue), and
 * Render's free-tier disk is ephemeral besides, so a real automated backup
 * doesn't exist to turn on. A toggle with nothing behind it would be
 * exactly the kind of dead control this app avoids elsewhere.
 */
export default function SettingsSection({ settings, loading, onUpdate }) {
  const [saving, setSaving] = useState(false)
  // Local-only draft for the fixed-year number input, so each keystroke
  // doesn't fire a PATCH -- committed onBlur via patch({employee_id_fixed_year}).
  const [yearDraft, setYearDraft] = useState(null)

  const [nameDraft, setNameDraft] = useState({ system_name: '', agency_name: '' })
  const [savingGeneral, setSavingGeneral] = useState(false)
  const [forcingLogout, setForcingLogout] = useState(false)
  const [exportingUsers, setExportingUsers] = useState(false)
  const [exportingAudit, setExportingAudit] = useState(false)

  useEffect(() => {
    if (settings) {
      setNameDraft({ system_name: settings.system_name, agency_name: settings.agency_name })
    }
  }, [settings])

  async function patch(partial) {
    setSaving(true)
    try {
      const updated = await updateSettings(partial)
      onUpdate(updated)
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not save settings: ${err.message}` })
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveGeneral(e) {
    e.preventDefault()
    setSavingGeneral(true)
    try {
      const updated = await updateSettings({
        system_name: nameDraft.system_name.trim(),
        agency_name: nameDraft.agency_name.trim(),
      })
      onUpdate(updated)
      showToast({ variant: 'success', message: 'General settings saved' })
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not save: ${err.message}` })
    } finally {
      setSavingGeneral(false)
    }
  }

  async function handleForceLogoutAll() {
    const confirmed = await showConfirm({
      title: 'Force logout all users?',
      message:
        'Every signed-in user (including you) will be signed out immediately and must sign in again. This can\'t be undone.',
      confirmText: 'Force logout all',
      variant: 'danger',
    })
    if (!confirmed) return
    setForcingLogout(true)
    try {
      await forceLogoutAll()
      showToast({ variant: 'success', message: 'All sessions have been invalidated' })
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not force logout: ${err.message}` })
    } finally {
      setForcingLogout(false)
    }
  }

  async function handleExportUsers() {
    setExportingUsers(true)
    try {
      await exportUsersCsv()
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not export users: ${err.message}` })
    } finally {
      setExportingUsers(false)
    }
  }

  async function handleExportAudit() {
    setExportingAudit(true)
    try {
      await exportAuditLogCsv()
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not export audit log: ${err.message}` })
    } finally {
      setExportingAudit(false)
    }
  }

  if (loading || !settings) {
    return (
      <>
        <div className="admin-main-header">
          <h2 className="admin-main-title">Settings</h2>
        </div>
        <div className="admin-dashboard-panel admin-table-empty">Loading…</div>
      </>
    )
  }

  const fixedYear = yearDraft ?? settings.employee_id_fixed_year ?? CURRENT_YEAR
  const previewYear = settings.employee_id_year_mode === 'realtime' ? CURRENT_YEAR : settings.employee_id_fixed_year || CURRENT_YEAR
  const generalDirty =
    nameDraft.system_name !== settings.system_name || nameDraft.agency_name !== settings.agency_name

  return (
    <>
      <div className="admin-main-header">
        <h2 className="admin-main-title">Settings</h2>
      </div>

      <div className="admin-settings-grid">
        <div className="admin-dashboard-panel admin-settings-panel">
          <h3 className="admin-settings-card-title">Employee ID</h3>
          <div className="admin-settings-row">
            <div className="admin-settings-row-text">
              <div className="admin-settings-row-label">Enable Auto-Generate Employee ID</div>
              <div className="admin-settings-row-hint">
                New accounts get a system-generated Employee ID instead of one typed by the admin.
              </div>
            </div>
            <ToggleSwitch
              checked={settings.auto_generate_employee_id}
              onChange={(v) => patch({ auto_generate_employee_id: v })}
              disabled={saving}
              label="Enable Auto-Generate Employee ID"
            />
          </div>

          {settings.auto_generate_employee_id && (
            <>
              <div className="admin-settings-divider" />

              <div className="admin-settings-row">
                <div className="admin-settings-row-text">
                  <div className="admin-settings-row-label">Use current system year (realtime)</div>
                  <div className="admin-settings-row-hint">
                    Generated IDs use the server's current year instead of a fixed one below.
                  </div>
                </div>
                <ToggleSwitch
                  checked={settings.employee_id_year_mode === 'realtime'}
                  onChange={(v) =>
                    patch({
                      employee_id_year_mode: v ? 'realtime' : 'fixed',
                      employee_id_fixed_year: v
                        ? settings.employee_id_fixed_year
                        : settings.employee_id_fixed_year || CURRENT_YEAR,
                    })
                  }
                  disabled={saving}
                  label="Use current system year"
                />
              </div>

              {settings.employee_id_year_mode === 'fixed' && (
                <div className="admin-settings-row">
                  <div className="admin-settings-row-text">
                    <div className="admin-settings-row-label">Starting year</div>
                    <div className="admin-settings-row-hint">Fixed year used for every generated Employee ID.</div>
                  </div>
                  <input
                    type="number"
                    className="share-email-input admin-form-input admin-settings-year-input"
                    value={fixedYear}
                    onChange={(e) => setYearDraft(e.target.value)}
                    onBlur={() => {
                      const parsed = parseInt(fixedYear, 10)
                      setYearDraft(null)
                      if (parsed && parsed !== settings.employee_id_fixed_year) {
                        patch({ employee_id_fixed_year: parsed })
                      }
                    }}
                    disabled={saving}
                    min="2000"
                    max="2100"
                  />
                </div>
              )}

              <div className="admin-settings-preview">
                Example generated ID: <code>{previewYear}-8492</code>
              </div>
            </>
          )}
        </div>

        <div className="admin-dashboard-panel admin-settings-panel">
          <h3 className="admin-settings-card-title">General</h3>
          <form onSubmit={handleSaveGeneral}>
            <div className="admin-form-field">
              <label className="admin-form-label">System Name</label>
              <input
                type="text"
                className="share-email-input admin-form-input"
                value={nameDraft.system_name}
                onChange={(e) => setNameDraft((d) => ({ ...d, system_name: e.target.value }))}
                disabled={savingGeneral}
              />
              <span className="admin-field-hint">Shown on the login page, header, and browser tab.</span>
            </div>
            <div className="admin-form-field">
              <label className="admin-form-label">Agency / Department Name</label>
              <input
                type="text"
                className="share-email-input admin-form-input"
                value={nameDraft.agency_name}
                onChange={(e) => setNameDraft((d) => ({ ...d, agency_name: e.target.value }))}
                disabled={savingGeneral}
              />
              <span className="admin-field-hint">Shown under the system name and in the admin sidebar.</span>
            </div>
            <div className="admin-settings-card-actions">
              <button
                type="submit"
                className="admin-dashboard-add-btn"
                disabled={savingGeneral || !generalDirty || !nameDraft.system_name.trim() || !nameDraft.agency_name.trim()}
              >
                {savingGeneral ? 'Saving…' : 'Save General Settings'}
              </button>
            </div>
          </form>
        </div>

        <div className="admin-dashboard-panel admin-settings-panel">
          <h3 className="admin-settings-card-title">Security</h3>
          <div className="admin-settings-row">
            <div className="admin-settings-row-text">
              <div className="admin-settings-row-label">Session Timeout</div>
              <div className="admin-settings-row-hint">How long a signed-in session stays valid before expiring.</div>
            </div>
            <CustomSelect
              size="sm"
              value={settings.session_timeout_minutes}
              onChange={(v) => patch({ session_timeout_minutes: Number(v) })}
              options={SESSION_TIMEOUT_OPTIONS}
              ariaLabel="Session timeout"
              disabled={saving}
            />
          </div>

          <div className="admin-settings-divider" />

          <div className="admin-settings-row">
            <div className="admin-settings-row-text">
              <div className="admin-settings-row-label">Enforce Strong Passwords</div>
              <div className="admin-settings-row-hint">
                Self-service password changes require an uppercase letter, a number, and a special character.
              </div>
            </div>
            <ToggleSwitch
              checked={settings.enforce_strong_passwords}
              onChange={(v) => patch({ enforce_strong_passwords: v })}
              disabled={saving}
              label="Enforce strong passwords"
            />
          </div>

          <div className="admin-settings-divider" />

          <div className="admin-settings-row">
            <div className="admin-settings-row-text">
              <div className="admin-settings-row-label">Force Logout All Users</div>
              <div className="admin-settings-row-hint">
                Immediately invalidates every signed-in session, including your own.
              </div>
            </div>
            <button
              type="button"
              className="admin-settings-danger-btn"
              onClick={handleForceLogoutAll}
              disabled={forcingLogout}
            >
              {forcingLogout ? 'Logging out…' : 'Force Logout All'}
            </button>
          </div>
        </div>

        <div className="admin-dashboard-panel admin-settings-panel">
          <h3 className="admin-settings-card-title">Data Management</h3>
          <div className="admin-settings-row">
            <div className="admin-settings-row-text">
              <div className="admin-settings-row-label">Export Users</div>
              <div className="admin-settings-row-hint">Download every account as a CSV file.</div>
            </div>
            <button
              type="button"
              className="admin-dashboard-add-btn admin-settings-export-btn"
              onClick={handleExportUsers}
              disabled={exportingUsers}
            >
              {exportingUsers ? 'Exporting…' : 'Export Users (CSV)'}
            </button>
          </div>

          <div className="admin-settings-divider" />

          <div className="admin-settings-row">
            <div className="admin-settings-row-text">
              <div className="admin-settings-row-label">Export Audit Log</div>
              <div className="admin-settings-row-hint">Download every admin account-management action as a CSV file.</div>
            </div>
            <button
              type="button"
              className="admin-dashboard-add-btn admin-settings-export-btn"
              onClick={handleExportAudit}
              disabled={exportingAudit}
            >
              {exportingAudit ? 'Exporting…' : 'Export Audit Log (CSV)'}
            </button>
          </div>
        </div>
      </div>
    </>
  )
}
