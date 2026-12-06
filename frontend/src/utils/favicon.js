// Updates the browser tab icon (<link rel="icon">) at runtime -- no full
// page reload needed. Admin-uploaded logos are stored as a base64 data: URI
// (see backend's SystemSettings.logo_url), which has no caching problem the
// way a fixed filename would: the URL itself is the image bytes, so a new
// upload is always a different string the browser has never seen, with no
// cache-busting query param required.
//
// CSS border-radius has no effect on a favicon -- the browser just paints
// whatever pixels the image file has in the tab's icon slot. To get the same
// rounded-square look the sidebar/header logo chips have, a custom logo is
// redrawn onto an offscreen canvas, clipped to a rounded-rect path, and
// re-encoded as a PNG data URL before being applied.
const FAVICON_CANVAS_SIZE = 128
// ~25% of the canvas size -- matches the squircle rounding of the app's own
// logo chips (.app-logo-wrap/.admin-sidebar-logo-wrap border-radius, which
// are roughly a quarter of their box size too).
const FAVICON_CORNER_RADIUS = 32

function roundedRectPath(ctx, size, radius) {
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(0, 0, size, size, radius)
  } else {
    // Fallback for browsers without CanvasRenderingContext2D.roundRect.
    ctx.moveTo(radius, 0)
    ctx.arcTo(size, 0, size, size, radius)
    ctx.arcTo(size, size, 0, size, radius)
    ctx.arcTo(0, size, 0, 0, radius)
    ctx.arcTo(0, 0, size, 0, radius)
  }
  ctx.closePath()
}

function roundedFaviconDataUrl(img) {
  const canvas = document.createElement('canvas')
  canvas.width = FAVICON_CANVAS_SIZE
  canvas.height = FAVICON_CANVAS_SIZE
  const ctx = canvas.getContext('2d')
  ctx.save()
  roundedRectPath(ctx, FAVICON_CANVAS_SIZE, FAVICON_CORNER_RADIUS)
  ctx.clip() // everything outside the rounded rect stays transparent
  ctx.drawImage(img, 0, 0, FAVICON_CANVAS_SIZE, FAVICON_CANVAS_SIZE)
  ctx.restore()
  return canvas.toDataURL('image/png')
}

function setFaviconHref(href) {
  let link = document.querySelector('link[rel="icon"]')
  if (!link) {
    link = document.createElement('link')
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  link.href = href
}

export function applyFavicon(url) {
  if (!url) {
    // The default /favicon.svg is already drawn with its own rounded
    // corners baked into the path data -- no canvas processing needed.
    setFaviconHref('/favicon.svg')
    return
  }
  const img = new Image()
  img.onload = () => setFaviconHref(roundedFaviconDataUrl(img))
  img.onerror = () => setFaviconHref('/favicon.svg') // corrupt/unsupported source -- don't leave a broken tab icon
  img.src = url
}
