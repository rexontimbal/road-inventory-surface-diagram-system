/**
 * Reusable pill toggle (plain CSS, no component library) -- matches this
 * app's existing "no framework dependency where plain CSS/SVG does the
 * job" pattern (see every other control in App.css). A real <button>
 * (not a styled checkbox) so role="switch"/aria-checked are the genuine
 * accessible state, not an afterthought on top of native checkbox
 * semantics.
 */
export default function ToggleSwitch({ checked, onChange, disabled = false, label, id }) {
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`toggle-switch${checked ? ' toggle-switch-on' : ''}`}
      onClick={() => onChange(!checked)}
      disabled={disabled}
    >
      <span className="toggle-switch-knob" aria-hidden="true" />
    </button>
  )
}
