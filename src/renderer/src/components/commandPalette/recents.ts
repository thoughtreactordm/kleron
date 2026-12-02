import type { PaletteMode } from './types'

// Per-project recents — localStorage keyed by project path + mode.

const MAX_RECENTS = 10

function recentsKey(projectPath: string, mode: PaletteMode): string {
  return `aub-recents-${mode}:${projectPath}`
}

export function getRecents(projectPath: string | undefined, mode: PaletteMode): string[] {
  if (!projectPath) return []
  try {
    const raw = localStorage.getItem(recentsKey(projectPath, mode))
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    // Unreadable or corrupt entry: treat as no recents; the next push rewrites it.
    return []
  }
}

export function pushRecent(projectPath: string | undefined, mode: PaletteMode, id: string): void {
  if (!projectPath) return
  const key = recentsKey(projectPath, mode)
  const list = getRecents(projectPath, mode).filter((x) => x !== id)
  list.unshift(id)
  localStorage.setItem(key, JSON.stringify(list.slice(0, MAX_RECENTS)))
}
