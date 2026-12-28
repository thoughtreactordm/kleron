/**
 * Chromium keys page zoom by host, so the app and a localhost dev-server preview shared one zoom
 * value. Localhost subdomains resolve to loopback and pass Vite's host check, giving the app its
 * own key. Production loads from the file scheme, which previews never share.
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
