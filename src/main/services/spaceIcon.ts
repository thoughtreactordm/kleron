/**
 * A space's own app icon, for its Spaces strip tile (spec-hub, Navigation).
 *
 * Checks a fixed list of conventional locations inside the space's folder and
 * returns the first hit as a data URL. Only these names are ever read, so the
 * renderer can't use this to read arbitrary files. Svg wins over raster, app
 * icons over favicons, and .ico comes last because it's usually low-res.
 *
 * WS35 strip proof: keyed by folder path for now; the real one resolves the
 * folder from the space registry by id and caches the result.
 */
import { promises as fs } from 'fs'
import path from 'path'

export const SPACE_ICON_CANDIDATES = [
  // Electron (electron-vite, electron-builder) and Tauri app icons
  'resources/icon.svg',
  'resources/icon.png',
  'build/icon.svg',
  'build/icon.png',
  'src-tauri/icons/icon.png',
  'src-tauri/icons/128x128.png',
  // Web app icons and favicons (Vite/Nuxt public, SvelteKit static, Next app)
  'public/icon.svg',
  'public/logo.svg',
  'public/favicon.svg',
  'public/apple-touch-icon.png',
  'public/favicon.png',
  'static/favicon.svg',
  'static/favicon.png',
  'app/icon.svg',
  'app/icon.png',
  'src/app/icon.svg',
  'src/app/icon.png',
  // Repo-level logos
  'assets/icon.svg',
  'assets/icon.png',
  'assets/logo.svg',
  'assets/logo.png',
  '.github/logo.svg',
  '.github/logo.png',
  'icon.svg',
  'icon.png',
  'logo.svg',
  'logo.png',
  'favicon.svg',
  'public/favicon.ico',
  'favicon.ico'
] as const

const MAX_BYTES = 512 * 1024

const MIME: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
}

export async function findSpaceIcon(dir: string): Promise<string | null> {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) return null
  for (const rel of SPACE_ICON_CANDIDATES) {
    const file = path.join(dir, rel)
    try {
      const stat = await fs.stat(file)
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_BYTES) continue
      const bytes = await fs.readFile(file)
      return `data:${MIME[path.extname(file)]};base64,${bytes.toString('base64')}`
    } catch {
      // Not there (the common case): try the next location
    }
  }
  return null
}
