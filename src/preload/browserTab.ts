// ---------------------------------------------------------------------------
// Isolated preload for embedded Browser WebContentsViews (WS66-2 / BR3).
//
// Exposes NOTHING to `window` (never calls contextBridge). Only intercepts
// middle-click on http(s) links so Kleron opens them in a new Browser tab
// instead of spawning a stray Electron popup or triggering OS autoscroll.
// ---------------------------------------------------------------------------
import { ipcRenderer } from 'electron'

function findHttpAnchorHref(event: MouseEvent): string | null {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : []
  for (const node of path) {
    if (!node || typeof node !== 'object') continue
    const el = node as {
      tagName?: string
      href?: unknown
      getAttribute?: (name: string) => string | null
    }
    if (el.tagName?.toUpperCase() !== 'A') continue
    const raw = typeof el.href === 'string' ? el.href : (el.getAttribute?.('href') ?? '')
    if (!raw) return null
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      return raw
    }
    return null
  }
  return null
}

window.addEventListener(
  'mousedown',
  (event) => {
    if (event.button !== 1) return
    if (findHttpAnchorHref(event)) {
      event.preventDefault()
    }
  },
  true
)

window.addEventListener(
  'auxclick',
  (event) => {
    if (event.button !== 1) return
    const href = findHttpAnchorHref(event)
    if (!href) return
    event.preventDefault()
    event.stopPropagation()
    ipcRenderer.send('preview:tab:auxclick-open', { url: href })
  },
  true
)
