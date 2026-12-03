import { useState } from 'react'
import { updateSettings } from '../../api/admin'
import { showToast } from '../common/DialogProvider'
import ToggleSwitch from '../common/ToggleSwitch'

const CURRENT_YEAR = new Date().getFullYear()

/**
 * Admin-only system settings -- currently just the Employee ID
 * auto-generation policy. `settings`/`onUpdate` are owned by AdminDashboard
 * (fetched once there, same pattern as `users`) rather than fetched again
 * here, since UsersSection/AdminUserFormModal also need to read
 * auto_generate_employee_id to decide whether the Employee ID field is
 * editable on the Add Account form.
 */
export default function SettingsSection({ settings, loading, onUpdate }) {
  const [saving, setSaving] = useState(false)
  // Local-only draft for the fixed-year number input, so each keystroke
  // doesn't fire a PATCH -- committed onBlur via patch({employee_id_fixed_year}).
  const [yearDraft, setYearDraft] = useState(null)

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

  return (
    <>
      <div className="admin-main-header">
        <h2 className="admin-main-title">Settings</h2>
      </div>

      <div className="admin-dashboard-panel admin-settings-panel">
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
                    employee_id_fixed_year: v ? settings.employee_id_fixed_year : settings.employee_id_fixed_year || CURRENT_YEAR,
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
    </>
  )
}
