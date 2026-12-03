// Rendered in normal document flow right after the header's own spacer --
// deliberately NOT position:fixed/sticky. The header's own shrink-on-scroll
// logic exists specifically because fixed elements reacting to scroll
// caused a flicker bug; this banner scrolls away with the page instead of
// adding a second fixed layer that could repeat it.
export default function WorkspaceBanner({ context, onBackToMine }) {
  if (!context || context.mode !== 'shared') return null

  const roleLabel = context.role === 'editor' ? 'Editor' : 'View only'

  return (
    <div className="workspace-banner no-print">
      <span className="workspace-banner-text">
        <span className="workspace-banner-icon" aria-hidden="true">
          👁
        </span>
        Viewing {context.owner_name}&rsquo;s data &middot; {roleLabel}
      </span>
      <button type="button" className="workspace-banner-link" onClick={onBackToMine}>
        Back to my data
      </button>
    </div>
  )
}
