import { useEffect, useRef, useState } from 'react'
import Pagination from './Pagination'
import CustomSelect from '../common/CustomSelect'
import { editSegment, fetchFilteredSegmentsSummary, getSegmentsExportUrl } from '../../api/roads'
import { SHOULDER_SWATCHES, SURFACE_SWATCHES } from '../../utils/surfaceSwatches'
import { showToast } from '../common/DialogProvider'
import ProgressBar from '../common/ProgressBar'

// Matches .app-header-spacer in App.css (the fixed app header's height).
const APP_HEADER_HEIGHT = 72

// A real vector shape, not a unicode glyph (↕ ▲ ▼) -- those could fall back
// to a color-emoji font on Windows/Chrome, which bakes in its own colors
// (CSS `color` can't override a color-glyph) and can render at a different
// box size than a plain text character, which is what was both coloring the
// icons randomly and shifting/clipping the header labels next to them.
// fill="currentColor" on an SVG path is immune to that -- it's a shape, not
// a character, so there's no font/glyph substitution to go wrong.
function SortIcon({ active, dir }) {
  if (active) {
    return (
      <svg
        className="sort-icon-svg sort-icon-svg-active"
        width="10"
        height="10"
        viewBox="0 0 10 10"
        aria-hidden="true"
      >
        {dir === 'asc' ? <path d="M5 1.5 8.5 7h-7Z" fill="currentColor" /> : <path d="M5 8.5 1.5 3h7Z" fill="currentColor" />}
      </svg>
    )
  }
  return (
    <svg className="sort-icon-svg" width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
      <path d="M5 0 8 3.2H2Z" fill="currentColor" />
      <path d="M5 12 2 8.8h6Z" fill="currentColor" />
    </svg>
  )
}

function IrregularIcon() {
  return (
    <span
      className="irregular-icon"
      title="Irregular km post spacing, length excluded from totals"
      aria-label="Irregular km post spacing, length excluded from totals"
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 9v4m0 4h.01M10.3 3.9 2.6 17.5a1.5 1.5 0 0 0 1.3 2.3h16.2a1.5 1.5 0 0 0 1.3-2.3L13.7 3.9a1.5 1.5 0 0 0-2.6 0Z"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}

const SURFACE_TYPE_OPTIONS = ['concrete', 'asphalt', 'gravel']
const SURFACE_EDIT_OPTIONS = SURFACE_TYPE_OPTIONS.map((s) => ({
  value: s,
  label: s.charAt(0).toUpperCase() + s.slice(1),
}))
const SHOULDER_TYPE_OPTIONS = ['gravel', 'concrete', 'asphalt', 'earth', 'none']
const SHOULDER_EDIT_OPTIONS = SHOULDER_TYPE_OPTIONS.map((s) => ({
  value: s,
  label: s === 'none' ? 'None' : s.charAt(0).toUpperCase() + s.slice(1),
}))

function renderSwatchOption(swatchMap) {
  return (o) => (
    <span className="custom-select-surface-option">
      <span className="custom-select-surface-swatch" style={swatchMap[o.value]} />
      {o.label}
    </span>
  )
}
const renderSurfaceOption = renderSwatchOption(SURFACE_SWATCHES)
const renderShoulderOption = renderSwatchOption(SHOULDER_SWATCHES)

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'Complete', label: 'Complete' },
  { value: 'Incomplete', label: 'Incomplete' },
]

// Full labels, natural (table-layout: auto) sizing -- restored to match the
// deployed version after several passes of colgroup/table-layout:fixed
// experiments made the header worse (percentages that didn't visually
// balance, left-aligned columns with a lopsided gap after a short label,
// etc). Column widths are no longer hand-tuned pixel/percentage budgets --
// the browser sizes each one from its own header label + cell content,
// which is what actually keeps every label fully readable at any width.
// The handful of columns that still need a floor (so an edit control can't
// widen them) get a plain CSS min-width instead -- see App.css.
const COLUMNS = [
  { label: '#', key: null },
  { label: 'Section ID', key: 'section_id' },
  { label: 'Road Name', key: 'road_name' },
  { label: 'Start', key: 'start_station' },
  { label: 'End', key: 'end_station' },
  { label: 'Length (m)', key: 'length_m' },
  { label: 'Lanes', key: 'num_lanes' },
  { label: 'Surface', key: 'surface_type' },
  { label: 'Left Shoulder', key: 'shoulder_left' },
  { label: 'Right Shoulder', key: 'shoulder_right' },
  { label: 'Status', key: 'status' },
  { label: '', key: null },
]

export default function RoadInventoryTable({
  segmentsPage,
  onPageChange,
  roads,
  districts,
  classifications,
  laneCounts,
  networkSummary,
  filters,
  onFilterChange,
  sort,
  onSortChange,
  onSegmentEdited,
  canEdit = true,
  highlightedSegmentId,
  onRowSelect,
}) {
  const records = segmentsPage?.records || []
  // Exactly one section selected (not "all sections") -- Section ID/Road
  // Name repeat identically on every row in this state and are already
  // shown in the sidebar, so they're dropped in favor of a single caption
  // above the table instead (see the single-section-caption render below).
  const singleSection = filters.sectionId ? roads.find((r) => r.section_id === filters.sectionId) : null
  const hasActiveFilters = !!(
    filters.sectionId ||
    filters.district ||
    filters.classification ||
    filters.status ||
    filters.surfaceType ||
    filters.numLanes
  )

  const [editingId, setEditingId] = useState(null)
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [tableScrolledOver, setTableScrolledOver] = useState(false)
  const [filteredSummary, setFilteredSummary] = useState(null)
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false)

  // Classification/Status/Lanes collapse into "More filters" below ~1100px
  // (see .filter-more-fields in App.css) -- this count badges the toggle so
  // a filter set from a narrow screen stays visible even when collapsed.
  const hiddenActiveFilterCount = [filters.classification, filters.status, filters.numLanes].filter(
    Boolean
  ).length

  // Totals for the CURRENT filters, across all matching rows (not just the
  // visible page) -- backend-aggregated so this stays fast at 11k+ rows.
  // Skipped entirely when no filter is active (the network-wide totals the
  // header/diagram already fetched are reused instead, see render below).
  useEffect(() => {
    if (!hasActiveFilters) {
      setFilteredSummary(null)
      return
    }
    let cancelled = false
    fetchFilteredSegmentsSummary(filters)
      .then((data) => {
        if (!cancelled) setFilteredSummary(data)
      })
      .catch(() => {
        if (!cancelled) setFilteredSummary(null)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hasActiveFilters,
    filters.sectionId,
    filters.district,
    filters.classification,
    filters.status,
    filters.surfaceType,
    filters.numLanes,
  ])

  const tableScrollRef = useRef(null)
  const actionsCellRefs = useRef(new Map())
  const editBtnRefs = useRef(new Map())
  // Only scroll back to the left on Save/Cancel if startEdit actually had to
  // scroll to reveal the actions column in the first place -- a row that
  // was already fully visible shouldn't jump the viewport on close.
  const didAutoScrollRef = useRef(false)

  function handleTableScroll(e) {
    const el = e.currentTarget
    setTableScrolledOver(el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
  }

  // Section filter only lists sections within the currently-chosen District
  // filter (if any) -- same "District narrows Section" cascade as "2. Select
  // Section" in the sidebar.
  const sectionsForFilter = filters.district ? roads.filter((r) => (r.deo || '') === filters.district) : roads
  const sectionOptions = [
    { value: '', label: 'All sections' },
    ...sectionsForFilter.map((r) => ({
      value: r.section_id,
      label: `${r.section_id} — ${r.road_name}`,
      roadName: r.road_name,
      classification: r.classification,
    })),
  ]
  const districtOptions = [
    { value: '', label: 'All districts' },
    ...districts.map((d) => ({ value: d.deo, label: d.deo, ld: d.ld, count: d.count })),
  ]
  const classificationOptions = [
    { value: '', label: 'All classifications' },
    ...classifications.map((c) => ({ value: c, label: c })),
  ]
  const surfaceOptions = [
    { value: '', label: 'All surface types' },
    ...SURFACE_TYPE_OPTIONS.map((s) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) })),
  ]
  const laneOptions = [
    { value: '', label: 'All' },
    ...laneCounts.map((n) => ({ value: String(n), label: String(n) })),
  ]

  function updateFilter(key, value) {
    const next = { ...filters, [key]: value }
    // Changing District invalidates a Section filter from a different
    // district -- when that happens, the Classification that was synced to
    // the now-cleared section no longer means anything either, so both
    // reset together rather than leaving a stale Classification filter
    // from an unrelated district silently narrowing the table.
    if (key === 'district') {
      const stillValid = next.sectionId
        ? roads.some((r) => r.section_id === next.sectionId && (r.deo || '') === value)
        : true
      if (!stillValid) {
        next.sectionId = ''
        next.classification = ''
      }
    }
    // Picking one specific Section implies its own Classification --
    // auto-sync instead of letting the two filters disagree (a
    // Classification narrower than what the chosen section actually is
    // would just silently show 0 rows, reading as a bug rather than "you
    // have two filters fighting"). Going back to "All sections" leaves
    // Classification as-is: with no section selected there's no longer a
    // conflicting implied value to reconcile against.
    if (key === 'sectionId' && value) {
      const road = roads.find((r) => r.section_id === value)
      if (road) next.classification = road.classification
    }
    onFilterChange(next)
  }

  function clearFilters() {
    onFilterChange({
      sectionId: '',
      district: '',
      classification: '',
      status: '',
      surfaceType: '',
      numLanes: '',
    })
  }

  // Manual scrollLeft/scrollTop math instead of el.scrollIntoView() -- this
  // table's scroll container has overflow-x AND overflow-y auto at once
  // (plus a sticky-positioned child, the actions cell itself), and
  // scrollIntoView's automatic nearest-ancestor resolution turned out not
  // to reliably reach the true end in that combination across widths/
  // browsers. Computing the target directly removes that ambiguity.
  function scrollEditedRowIntoView(id) {
    const wrap = tableScrollRef.current
    const cell = actionsCellRefs.current.get(id)
    if (!wrap || !cell) return

    // Horizontal: Actions is always the last column, so "fully visible" and
    // "scrolled all the way to the right" are the same target.
    const maxScrollLeft = wrap.scrollWidth - wrap.clientWidth
    if (maxScrollLeft > 0 && wrap.scrollLeft < maxScrollLeft) {
      wrap.scrollTo({ left: maxScrollLeft, behavior: 'smooth' })
      didAutoScrollRef.current = true
    }

    // Vertical, inside the table's own box -- only relevant at >=1440px,
    // where .table-scroll still clips vertically (max-height: 70vh); below
    // that breakpoint the box has no vertical overflow of its own, so this
    // is a no-op there.
    const cellRect = cell.getBoundingClientRect()
    const wrapRect = wrap.getBoundingClientRect()
    if (cellRect.bottom > wrapRect.bottom) {
      wrap.scrollTop += cellRect.bottom - wrapRect.bottom + 8
    } else if (cellRect.top < wrapRect.top) {
      wrap.scrollTop -= wrapRect.top - cellRect.top + 8
    }

    // Vertical, on the page itself -- relevant once the table no longer has
    // its own vertical scrollbox (below 1440px) and/or the row sits close
    // to the fold. APP_HEADER_HEIGHT keeps the row from landing underneath
    // the app's fixed header.
    const freshCellRect = cell.getBoundingClientRect()
    if (freshCellRect.top < APP_HEADER_HEIGHT) {
      window.scrollBy({ top: freshCellRect.top - APP_HEADER_HEIGHT - 8, behavior: 'smooth' })
    } else if (freshCellRect.bottom > window.innerHeight) {
      window.scrollBy({ top: freshCellRect.bottom - window.innerHeight + 8, behavior: 'smooth' })
    }
  }

  // Scrolls to a row highlighted from OUTSIDE this table -- clicking a
  // diagram block (see App.jsx's handleDiagramBlockSelect) may have just
  // switched the page this row lives on, so this only fires once the row
  // actually shows up in `records` (the newly-fetched page), not on every
  // highlightedSegmentId change. Reuses actionsCellRefs (already keyed by
  // row id for the edit-row auto-scroll above) purely as a position
  // reference -- no horizontal scroll here, this isn't about revealing the
  // actions column, just making the row vertically visible.
  useEffect(() => {
    if (highlightedSegmentId == null) return
    const cell = actionsCellRefs.current.get(highlightedSegmentId)
    const wrap = tableScrollRef.current
    if (!cell || !wrap) return

    const cellRect = cell.getBoundingClientRect()
    const wrapRect = wrap.getBoundingClientRect()
    if (cellRect.bottom > wrapRect.bottom) {
      wrap.scrollTop += cellRect.bottom - wrapRect.bottom + 8
    } else if (cellRect.top < wrapRect.top) {
      wrap.scrollTop -= wrapRect.top - cellRect.top + 8
    }

    const freshCellRect = cell.getBoundingClientRect()
    if (freshCellRect.top < APP_HEADER_HEIGHT) {
      window.scrollBy({ top: freshCellRect.top - APP_HEADER_HEIGHT - 8, behavior: 'smooth' })
    } else if (freshCellRect.bottom > window.innerHeight) {
      window.scrollBy({ top: freshCellRect.bottom - window.innerHeight + 8, behavior: 'smooth' })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightedSegmentId, records])

  function startEdit(r) {
    setEditingId(r.id)
    setDraft({
      num_lanes: r.num_lanes,
      surface_type: r.surface_type,
      shoulder_left: r.shoulder_left,
      shoulder_right: r.shoulder_right,
    })
    // The editable columns (Lanes/Surface/Shoulders) have a CSS min-width
    // matching their edit field's own size (App.css), so entering edit mode
    // shouldn't change the table's scrollWidth in practice -- one frame is
    // just to let the edit inputs themselves mount before reading layout.
    requestAnimationFrame(() => {
      scrollEditedRowIntoView(r.id)
    })
  }

  function cancelEdit() {
    const closedId = editingId
    setEditingId(null)
    setDraft(null)
    if (didAutoScrollRef.current) {
      tableScrollRef.current?.scrollTo({ left: 0, behavior: 'smooth' })
    }
    didAutoScrollRef.current = false
    editBtnRefs.current.get(closedId)?.focus()
  }

  async function saveEdit(original) {
    if (saving || !draft) return
    const fields = {}
    if (draft.num_lanes !== original.num_lanes) fields.num_lanes = draft.num_lanes
    if (draft.surface_type !== original.surface_type) fields.surface_type = draft.surface_type
    if (draft.shoulder_left !== original.shoulder_left) fields.shoulder_left = draft.shoulder_left
    if (draft.shoulder_right !== original.shoulder_right) fields.shoulder_right = draft.shoulder_right

    if (Object.keys(fields).length === 0) {
      cancelEdit()
      return
    }

    setSaving(true)
    try {
      await editSegment(original.id, fields)
      cancelEdit()
      onSegmentEdited?.(original.section_id)
      showToast({
        variant: 'success',
        title: 'Saved',
        message: `${original.section_id} updated · ${original.start_station} → ${original.end_station}`,
        actionLabel: 'Undo',
        duration: 8000,
        onAction: async () => {
          try {
            await editSegment(original.id, {
              num_lanes: original.num_lanes,
              surface_type: original.surface_type,
              shoulder_left: original.shoulder_left,
              shoulder_right: original.shoulder_right,
            })
            onSegmentEdited?.(original.section_id)
            showToast({ variant: 'info', message: `${original.section_id} segment reverted` })
          } catch (err) {
            showToast({ variant: 'danger', message: `Undo failed: ${err.message}` })
          }
        },
      })
    } catch (err) {
      showToast({ variant: 'danger', message: `Could not save: ${err.message}` })
    } finally {
      setSaving(false)
    }
  }

  function handleRowKeyDown(e, r) {
    if (e.key === 'Enter') {
      e.preventDefault()
      saveEdit(r)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      cancelEdit()
    }
  }

  function sortAriaValue(key) {
    if (sort.sortBy !== key) return 'none'
    return sort.sortDir === 'asc' ? 'ascending' : 'descending'
  }

  function sectionTooltip(r) {
    const parts = []
    if (r.classification) parts.push(`Classification: ${r.classification}`)
    if (r.deo) parts.push(`DEO: ${r.deo}`)
    if (r.ld) parts.push(`LD: ${r.ld}`)
    return parts.join('\n')
  }

  // "in Section X" / "in District Y" suffix for the surface-type-filtered
  // phrasing ("Asphalt: 18.9 km of 19.0 km in Section S00419MN").
  function filterContextSuffix() {
    if (filters.sectionId) return ` in Section ${filters.sectionId}`
    if (filters.district) return ` in ${filters.district}`
    return ''
  }

  function km(meters) {
    return (meters / 1000).toFixed(1)
  }

  // Sub-10m segments round to a whole number of meters away to "0" (e.g.
  // K1256 + 290 -> K1256 + 290.40 is a real 0.4m segment) -- one decimal
  // below 10m keeps non-zero lengths visibly non-zero without cluttering
  // the far more common >=10m rows with decimals.
  function formatLengthM(meters) {
    return meters < 10 ? meters.toFixed(1) : Math.round(meters).toLocaleString()
  }

  // Builds the summary bar's {pct, text} -- network totals (already fetched
  // by the header) when no filter is active, otherwise the backend-
  // aggregated filtered totals once they've loaded.
  function buildSummaryDisplay() {
    if (!hasActiveFilters) {
      if (!networkSummary) return null
      return {
        pct: networkSummary.pct,
        text: `${networkSummary.pct}% Asphalted (${km(networkSummary.asphalt_length_m)} km of ${km(networkSummary.total_length_m)} km)`,
        filteredLine: null,
      }
    }
    if (!filteredSummary) return null
    const totalRecords = segmentsPage?.total_records ?? 0
    const filteredLine = `Filtered: ${km(filteredSummary.total_length_m)} km · ${totalRecords} segment${totalRecords !== 1 ? 's' : ''}`
    if (filters.surfaceType && filteredSummary.baseline_length_m != null) {
      const label = filters.surfaceType.charAt(0).toUpperCase() + filters.surfaceType.slice(1)
      const numerator = filteredSummary.total_length_m
      const denominator = filteredSummary.baseline_length_m
      const pct = denominator > 0 ? Math.round((numerator / denominator) * 100) : 0
      return {
        pct,
        text: `${label}: ${km(numerator)} km of ${km(denominator)} km${filterContextSuffix()}`,
        filteredLine,
      }
    }
    return {
      pct: filteredSummary.pct,
      text: `${filteredSummary.pct}% Asphalted (${km(filteredSummary.asphalt_length_m)} km of ${km(filteredSummary.total_length_m)} km)`,
      filteredLine,
    }
  }

  const summaryDisplay = buildSummaryDisplay()

  return (
    <div className="panel inventory-table">
      <div className="panel-header-row">
        <h2>4. Road Inventory Data</h2>
        <div className="panel-header-actions">
          {segmentsPage && (
            <span className="page-summary">{segmentsPage.total_records} records</span>
          )}
          <a
            className="btn-compact export-csv-btn"
            href={getSegmentsExportUrl(filters, sort)}
            download
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 16V4m0 12-4-4m4 4 4-4M4 18v1a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Export CSV
          </a>
        </div>
      </div>

      <div className="filter-bar">
        <div className="filter-field filter-field-district">
          <span>District</span>
          <CustomSelect
            size="sm"
            value={filters.district}
            onChange={(v) => updateFilter('district', v)}
            options={districtOptions}
            ariaLabel="Filter by district"
            disabled={districts.length === 0}
            searchable
            searchPlaceholder="Search district (DEO)…"
            getSearchText={(o) => `${o.label} ${o.ld || ''}`}
            renderOption={(o) =>
              o.value === '' ? (
                o.label
              ) : (
                <div className="custom-select-district-option">
                  <div className="custom-select-district-main">
                    <span className="custom-select-district-name">{o.label}</span>
                    {o.ld && <span className="custom-select-district-ld">{o.ld}</span>}
                  </div>
                  <span className="custom-select-district-count">{o.count}</span>
                </div>
              )
            }
          />
        </div>
        <div className="filter-field filter-field-section">
          <span>Section</span>
          <CustomSelect
            size="sm"
            value={filters.sectionId}
            onChange={(v) => updateFilter('sectionId', v)}
            options={sectionOptions}
            ariaLabel="Filter by section"
            disabled={roads.length === 0}
            searchable
            searchPlaceholder="Search section ID or name…"
            getSearchText={(o) => o.label}
            renderOption={(o) =>
              o.value === '' ? (
                o.label
              ) : (
                <div className="custom-select-road-option">
                  <div className="custom-select-road-option-head">
                    <span className="custom-select-road-id">{o.value}</span>
                    {o.classification && <span className="classification-badge">{o.classification}</span>}
                  </div>
                  <span className="custom-select-road-name">{o.roadName}</span>
                </div>
              )
            }
          />
        </div>
        <div className="filter-field filter-field-surface">
          <span>Surface Type</span>
          <CustomSelect
            size="sm"
            value={filters.surfaceType}
            onChange={(v) => updateFilter('surfaceType', v)}
            options={surfaceOptions}
            ariaLabel="Filter by surface type"
            renderOption={(o) => (o.value === '' ? o.label : renderSurfaceOption(o))}
          />
        </div>

        <button
          type="button"
          className="filter-more-toggle"
          onClick={() => setMoreFiltersOpen((o) => !o)}
          aria-expanded={moreFiltersOpen}
        >
          More filters
          {hiddenActiveFilterCount > 0 && <span className="filter-more-badge">{hiddenActiveFilterCount}</span>}
          <svg
            className={`filter-more-chevron${moreFiltersOpen ? ' filter-more-chevron-open' : ''}`}
            width="10"
            height="10"
            viewBox="0 0 10 10"
            aria-hidden="true"
          >
            <path d="M2 3.5 5 7l3-3.5" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        <div className={`filter-more-fields${moreFiltersOpen ? ' filter-more-fields-open' : ''}`}>
          <div className="filter-field filter-field-narrow" title={filters.sectionId ? "Set by the selected section -- clear Section to choose a different classification" : undefined}>
            <span>Classification</span>
            <CustomSelect
              size="sm"
              value={filters.classification}
              onChange={(v) => updateFilter('classification', v)}
              options={classificationOptions}
              ariaLabel="Filter by classification"
              disabled={!!filters.sectionId}
            />
          </div>
          <div className="filter-field filter-field-narrow">
            <span>Status</span>
            <CustomSelect
              size="sm"
              value={filters.status}
              onChange={(v) => updateFilter('status', v)}
              options={STATUS_OPTIONS}
              ariaLabel="Filter by status"
              renderOption={(o) =>
                o.value === '' ? (
                  o.label
                ) : (
                  <span className={`status-badge ${o.value === 'Complete' ? 'status-badge-good' : 'status-badge-critical'}`}>
                    <span aria-hidden="true">{o.value === 'Complete' ? '✓' : '✕'}</span>
                    {o.label}
                  </span>
                )
              }
            />
          </div>
          <div className="filter-field filter-field-lanes">
            <span>Number of Lanes</span>
            <CustomSelect
              size="sm"
              value={filters.numLanes}
              onChange={(v) => updateFilter('numLanes', v)}
              options={laneOptions}
              ariaLabel="Filter by number of lanes"
              disabled={laneCounts.length === 0}
            />
          </div>
        </div>

        {hasActiveFilters && (
          <div className="filter-action">
            <span className="filter-label-spacer">&nbsp;</span>
            <button className="filter-clear" onClick={clearFilters}>
              Clear filters
            </button>
          </div>
        )}
      </div>

      {summaryDisplay && (
        <div className="table-summary-bar">
          <div className="table-summary-bar-line">
            {summaryDisplay.filteredLine && (
              <span className="table-summary-filtered-line">{summaryDisplay.filteredLine}</span>
            )}
            <span className="completion-label">{summaryDisplay.text}</span>
          </div>
          <ProgressBar pct={summaryDisplay.pct} height={8} className="table-summary-bar-track" />
        </div>
      )}

      {singleSection && (
        <p className="single-section-caption">
          {singleSection.section_id} · {singleSection.road_name}
        </p>
      )}

      <div
        className={`table-scroll thin-scroll${tableScrolledOver ? ' table-scroll-has-overflow' : ''}`}
        ref={tableScrollRef}
        onScroll={handleTableScroll}
      >
        <table className={singleSection ? 'inventory-table-single-section' : ''}>
          <thead>
            <tr>
              {COLUMNS.map((col, i) => (
                <th
                  key={col.label || `col-${i}`}
                  className={`${col.key ? 'sortable-th' : ''}${i === COLUMNS.length - 1 ? ' row-actions-header-cell' : ''}`}
                  aria-sort={col.key ? sortAriaValue(col.key) : undefined}
                >
                  {i === COLUMNS.length - 1 ? null : col.key ? (
                    <button type="button" className="th-sort" onClick={() => onSortChange(col.key)}>
                      <span className="th-label">{col.label}</span>
                      <SortIcon active={sort.sortBy === col.key} dir={sort.sortDir} />
                    </button>
                  ) : (
                    <span className="th-content">
                      <span className="th-label">{col.label}</span>
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {records.length === 0 && (
              <tr>
                <td colSpan={COLUMNS.length} className="empty-row">
                  {roads.length === 0
                    ? 'No road data yet. Upload an Excel file to get started.'
                    : hasActiveFilters
                    ? 'No records match the selected filters.'
                    : 'No data. Upload an Excel file to begin.'}
                </td>
              </tr>
            )}
            {records.map((r) => {
              const isEditing = editingId === r.id
              const isHighlighted = highlightedSegmentId === r.id
              return (
                <tr
                  key={`${r.section_id}-${r.index}`}
                  className={`${isEditing ? 'editing-row' : ''}${isHighlighted ? ' row-highlighted' : ''}`}
                  onKeyDown={isEditing ? (e) => handleRowKeyDown(e, r) : undefined}
                  onClick={(e) => {
                    if (isEditing) return
                    // Clicks on the edit button/inputs/Save/Cancel/any
                    // CustomSelect inside the row are its own interaction,
                    // not a row-select -- only an otherwise-plain click
                    // (station cells, the status badge, blank row space)
                    // highlights the diagram block.
                    if (e.target.closest('button, input, .custom-select-trigger, .custom-select-panel')) return
                    onRowSelect?.(r)
                  }}
                >
                  <td>{r.index}</td>
                  <td title={sectionTooltip(r)}>{r.section_id}</td>
                  <td title={r.road_name}>{r.road_name}</td>
                  <td title="Edit stations via Excel upload.">{r.start_station}</td>
                  <td title="Edit stations via Excel upload.">{r.end_station}</td>
                  <td>
                    {r.irregular_km_post ? (
                      <span className="length-cell-irregular">
                        <IrregularIcon />
                      </span>
                    ) : (
                      formatLengthM(r.length_m)
                    )}
                  </td>
                  <td>
                    {isEditing ? (
                      <input
                        type="number"
                        min={1}
                        max={12}
                        className="inline-edit-number"
                        value={draft.num_lanes}
                        onChange={(e) => setDraft((d) => ({ ...d, num_lanes: Number(e.target.value) }))}
                        autoFocus
                      />
                    ) : (
                      r.num_lanes
                    )}
                  </td>
                  <td>
                    {isEditing ? (
                      <CustomSelect
                        size="sm"
                        value={draft.surface_type}
                        onChange={(v) => setDraft((d) => ({ ...d, surface_type: v }))}
                        options={SURFACE_EDIT_OPTIONS}
                        ariaLabel="Surface type"
                        renderOption={renderSurfaceOption}
                        triggerClassName="inline-edit-select"
                      />
                    ) : (
                      r.surface_type
                    )}
                  </td>
                  <td>
                    {isEditing ? (
                      <CustomSelect
                        size="sm"
                        value={draft.shoulder_left}
                        onChange={(v) => setDraft((d) => ({ ...d, shoulder_left: v }))}
                        options={SHOULDER_EDIT_OPTIONS}
                        ariaLabel="Left shoulder"
                        renderOption={renderShoulderOption}
                        triggerClassName="inline-edit-select"
                      />
                    ) : (
                      r.shoulder_left
                    )}
                  </td>
                  <td>
                    {isEditing ? (
                      <CustomSelect
                        size="sm"
                        value={draft.shoulder_right}
                        onChange={(v) => setDraft((d) => ({ ...d, shoulder_right: v }))}
                        options={SHOULDER_EDIT_OPTIONS}
                        ariaLabel="Right shoulder"
                        renderOption={renderShoulderOption}
                        triggerClassName="inline-edit-select"
                      />
                    ) : (
                      r.shoulder_right
                    )}
                  </td>
                  <td>
                    <span
                      className={`status-badge ${r.status === 'Complete' ? 'status-badge-good' : 'status-badge-critical'}`}
                      title={
                        r.status === 'Complete'
                          ? 'Complete = asphalt surface'
                          : `Incomplete = not yet asphalt (surface is "${r.surface_type}")`
                      }
                    >
                      <span aria-hidden="true">{r.status === 'Complete' ? '✓' : '✕'}</span>
                      {r.status}
                    </span>
                  </td>
                  <td
                    className="row-actions-cell"
                    ref={(el) => {
                      if (el) actionsCellRefs.current.set(r.id, el)
                      else actionsCellRefs.current.delete(r.id)
                    }}
                  >
                    <div className="row-actions-inner">
                      {isEditing ? (
                        <>
                          <button
                            type="button"
                            className="row-action-btn row-action-save"
                            onClick={() => saveEdit(r)}
                            disabled={saving}
                            title={saving ? 'Saving…' : 'Save'}
                            aria-label={saving ? 'Saving…' : 'Save'}
                          >
                            {saving ? <span className="spinner spinner-row-action" /> : '✓'}
                          </button>
                          <button
                            type="button"
                            className="row-action-btn row-action-cancel"
                            onClick={cancelEdit}
                            disabled={saving}
                            title="Cancel"
                            aria-label="Cancel"
                          >
                            ✕
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="row-edit-btn"
                          ref={(el) => {
                            if (el) editBtnRefs.current.set(r.id, el)
                            else editBtnRefs.current.delete(r.id)
                          }}
                          onClick={() => canEdit && startEdit(r)}
                          disabled={!canEdit}
                          title={canEdit ? 'Edit segment' : 'View-only access'}
                          aria-label={canEdit ? 'Edit segment' : 'View-only access'}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {segmentsPage && (
        <Pagination
          page={segmentsPage.page}
          totalPages={segmentsPage.total_pages}
          totalRecords={segmentsPage.total_records}
          onPageChange={onPageChange}
        />
      )}
    </div>
  )
}
