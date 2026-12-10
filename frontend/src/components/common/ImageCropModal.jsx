import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useModalLayer } from './useModalLayer'
import { getFullscreenPortalRoot } from '../../utils/fullscreenPortal'

const FRAME_SIZE = 280
const MIN_ZOOM = 1
const MAX_ZOOM = 4

/**
 * Custom canvas-based cropper (no external library) -- shared by the admin
 * "App Logo" upload (SettingsSection) and the self-service profile-picture
 * upload (MyProfileModal). Drag to pan, the range input to zoom, "Crop and
 * Save" rasterizes exactly the framed region onto an outputSize x
 * outputSize canvas and hands the resulting PNG Blob back via onCropped --
 * the caller does the actual upload, this component only produces the
 * cropped image.
 *
 * `shape="circle"` only changes the visual guide (a dark mask with a
 * circular cutout) so the user can see how it'll look once displayed in a
 * circular avatar frame -- the exported crop itself is always a plain
 * square PNG; circular masking happens via CSS (`border-radius: 50%`)
 * wherever the image is actually rendered, same as every other avatar/logo
 * chip in this app.
 */
export default function ImageCropModal({
  file,
  onCancel,
  onCropped,
  saving = false,
  shape = 'square',
  outputSize = 512,
  title = 'Crop Image',
  description = 'Drag to reposition, zoom to frame it exactly how you want.',
}) {
  const [imageUrl, setImageUrl] = useState(null)
  const [naturalSize, setNaturalSize] = useState(null) // { w, h }
  const [zoom, setZoom] = useState(MIN_ZOOM)
  const [pan, setPan] = useState({ x: 0, y: 0 })

  const imgRef = useRef(null)
  const dragRef = useRef(null) // { startX, startY, panX, panY } while dragging
  const cardRef = useRef(null)
  const { zIndex, isTop } = useModalLayer()

  useEffect(() => {
    const url = URL.createObjectURL(file)
    setImageUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    function handleKeyDown(e) {
      if (!isTop()) return
      if (e.key === 'Escape') {
        e.preventDefault()
        onCancel()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = prevOverflow
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function baseScaleFor(size) {
    // "Cover" scale at zoom=1 -- the smaller natural dimension exactly fills
    // the crop frame, same as CSS object-fit: cover, so there's never an
    // empty gap inside the frame before the zoom is even touched.
    return FRAME_SIZE / Math.min(size.w, size.h)
  }

  function clampPan(nextPan, z, size) {
    const effectiveScale = baseScaleFor(size) * z
    const dw = size.w * effectiveScale
    const dh = size.h * effectiveScale
    const maxX = Math.max(0, (dw - FRAME_SIZE) / 2)
    const maxY = Math.max(0, (dh - FRAME_SIZE) / 2)
    return {
      x: Math.min(maxX, Math.max(-maxX, nextPan.x)),
      y: Math.min(maxY, Math.max(-maxY, nextPan.y)),
    }
  }

  function handleImageLoad(e) {
    const size = { w: e.target.naturalWidth, h: e.target.naturalHeight }
    setNaturalSize(size)
    setZoom(MIN_ZOOM)
    setPan({ x: 0, y: 0 })
  }

  function handleZoomChange(nextZoom) {
    setZoom(nextZoom)
    if (naturalSize) setPan((p) => clampPan(p, nextZoom, naturalSize))
  }

  function startDrag(clientX, clientY) {
    dragRef.current = { startX: clientX, startY: clientY, panX: pan.x, panY: pan.y }
  }

  function moveDrag(clientX, clientY) {
    if (!dragRef.current || !naturalSize) return
    const { startX, startY, panX, panY } = dragRef.current
    const next = { x: panX + (clientX - startX), y: panY + (clientY - startY) }
    setPan(clampPan(next, zoom, naturalSize))
  }

  function endDrag() {
    dragRef.current = null
  }

  function handleCropAndSave() {
    if (!naturalSize || !imgRef.current) return
    const effectiveScale = baseScaleFor(naturalSize) * zoom
    const dw = naturalSize.w * effectiveScale
    const dh = naturalSize.h * effectiveScale
    const left = FRAME_SIZE / 2 + pan.x - dw / 2
    const top = FRAME_SIZE / 2 + pan.y - dh / 2
    const sSize = FRAME_SIZE / effectiveScale
    const sx = Math.max(0, Math.min(-left / effectiveScale, naturalSize.w - sSize))
    const sy = Math.max(0, Math.min(-top / effectiveScale, naturalSize.h - sSize))

    const canvas = document.createElement('canvas')
    canvas.width = outputSize
    canvas.height = outputSize
    const ctx = canvas.getContext('2d')
    ctx.drawImage(imgRef.current, sx, sy, sSize, sSize, 0, 0, outputSize, outputSize)
    canvas.toBlob((blob) => {
      if (blob) onCropped(blob)
    }, 'image/png')
  }

  const effectiveScale = naturalSize ? baseScaleFor(naturalSize) * zoom : 1
  const dw = naturalSize ? naturalSize.w * effectiveScale : 0
  const dh = naturalSize ? naturalSize.h * effectiveScale : 0

  if (zIndex == null) return null

  return createPortal(
    <div className="modal-backdrop no-print" style={{ zIndex }} onMouseDown={(e) => e.stopPropagation()}>
      <div className="modal-card logo-crop-modal-card" ref={cardRef} role="dialog" aria-modal="true" aria-labelledby="image-crop-title">
        <div className="modal-header">
          <h3 id="image-crop-title" className="modal-title">
            {title}
          </h3>
          <button type="button" className="history-modal-close" onClick={onCancel} aria-label="Close" title="Close">
            ×
          </button>
        </div>

        <p className="admin-temp-password-notice">{description}</p>

        <div
          className="logo-crop-frame"
          style={{ width: FRAME_SIZE, height: FRAME_SIZE }}
          onMouseDown={(e) => startDrag(e.clientX, e.clientY)}
          onMouseMove={(e) => dragRef.current && moveDrag(e.clientX, e.clientY)}
          onMouseUp={endDrag}
          onMouseLeave={endDrag}
          onTouchStart={(e) => startDrag(e.touches[0].clientX, e.touches[0].clientY)}
          onTouchMove={(e) => {
            if (dragRef.current) {
              e.preventDefault()
              moveDrag(e.touches[0].clientX, e.touches[0].clientY)
            }
          }}
          onTouchEnd={endDrag}
        >
          {imageUrl && (
            <img
              ref={imgRef}
              src={imageUrl}
              alt=""
              draggable={false}
              onLoad={handleImageLoad}
              className="logo-crop-image"
              style={{
                left: FRAME_SIZE / 2 + pan.x - dw / 2,
                top: FRAME_SIZE / 2 + pan.y - dh / 2,
                width: dw,
                height: dh,
              }}
            />
          )}
          {shape === 'circle' && <div className="logo-crop-circle-mask" aria-hidden="true" />}
        </div>

        <div className="logo-crop-zoom-row">
          <span className="logo-crop-zoom-label">Zoom</span>
          <input
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step="0.01"
            value={zoom}
            onChange={(e) => handleZoomChange(Number(e.target.value))}
            disabled={!naturalSize}
            className="logo-crop-zoom-slider"
          />
        </div>

        <div className="admin-form-modal-actions">
          <button type="button" className="modal-btn modal-btn-cancel" onClick={onCancel} disabled={saving}>
            Cancel
          </button>
          <button
            type="button"
            className="modal-btn modal-btn-confirm"
            onClick={handleCropAndSave}
            disabled={!naturalSize || saving}
          >
            {saving ? 'Saving…' : 'Crop and Save'}
          </button>
        </div>
      </div>
    </div>,
    getFullscreenPortalRoot()
  )
}
