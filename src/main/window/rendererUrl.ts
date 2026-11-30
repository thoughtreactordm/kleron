/**
 * The dev renderer's URL, moved onto a host of its own.
 *
 * Chromium keys page zoom by *host* — not origin — within a session, and the
 * key survives navigations and relaunches. electron-vite serves the renderer
 * from `localhost:<port>`, and a dev-server preview (a `WebContentsView` in the
 * same default session) is almost always `localhost:<other port>`, so the app's
 * UI scale and the preview's own zoom would be one shared value: scaling the
 * app zoomed the previewed page, and zooming the preview rescaled the app.
 *
 * `*.localhost` resolves to loopback natively in Chromium and passes Vite's
 * host check, so `kleron.localhost` reaches the same dev server under a key no
 * preview uses. Production loads from `file://`, which previews never share.
 */

import { is } from '@electron-toolkit/utils'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export const DEV_RENDERER_HOST = 'kleron.localhost'

/** The dev server URL to load the renderer from, or null outside dev. */
export function devRendererUrl(): string | null {
  const raw = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (LOOPBACK_HOSTS.has(url.hostname)) url.hostname = DEV_RENDERER_HOST
    return url.toString().replace(/\/$/, '')
  } catch {
    // dev URL does not parse as a URL: use it unchanged
    return raw
  }
}
