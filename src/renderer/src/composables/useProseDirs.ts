import { onUnmounted, reactive } from 'vue'
import { PROSE_ASSETS_DIR } from '@shared/prose'
import { useSettingsStore } from '@renderer/stores/settings'

/** A markdown file or a folder, as the navigator lists it. */
export interface ProseDirEntry {
  name: string
  /** Absolute, `/`-separated. */
  path: string
  type: 'file' | 'directory'
}

export type ProseDirListing = { state: 'loaded'; entries: ProseDirEntry[] } | { state: 'missing' }

const MARKDOWN_RE = /\.mdx?$/i
const HIDDEN_DIRS = new Set(['node_modules'])

function toPosix(p: string): string {
  return p.replace(/\\/g, '/').replace(/(.)\/$/, '$1')
}

function parentOf(p: string): string {
  const i = p.lastIndexOf('/')
  return i <= 0 ? '/' : p.slice(0, i)
}

function keep(entry: { name: string; type: 'file' | 'directory' }): boolean {
  if (entry.type === 'directory') return !entry.name.startsWith('.') && !HIDDEN_DIRS.has(entry.name)
  return MARKDOWN_RE.test(entry.name)
}

/**
 * Lazy, watcher-refreshed folder listings for the Prose navigator: markdown
 * files and subfolders only. A listing is fetched the first time it's asked
 * for and re-read whenever the file watcher reports a change in that folder
 * (or in its parent, so a pinned folder that's deleted or re-created shows up).
 * Image `assets/` folders are listed but hidden unless the setting shows them.
 */
export function useProseDirs(): {
  listing: (absDir: string) => ProseDirListing | undefined
  ensure: (absDir: string) => void
  refresh: (absDir: string) => void
} {
  const settingsStore = useSettingsStore()
  const listings = reactive(new Map<string, ProseDirListing>())
  const inflight = new Set<string>()

  async function load(dir: string): Promise<void> {
    inflight.add(dir)
    try {
      const entries = await window.api.readDirectory(dir)
      listings.set(dir, {
        state: 'loaded',
        entries: entries
          .filter(keep)
          .map((e) => ({ name: e.name, path: toPosix(e.path), type: e.type }))
      })
    } catch {
      // Gone, or not a folder: the navigator shows it as missing.
      listings.set(dir, { state: 'missing' })
    } finally {
      inflight.delete(dir)
    }
  }

  function ensure(absDir: string): void {
    const dir = toPosix(absDir)
    if (!listings.has(dir) && !inflight.has(dir)) void load(dir)
  }

  /** Re-read a listed folder now, ahead of the watcher (after a navigator file operation). */
  function refresh(absDir: string): void {
    const dir = toPosix(absDir)
    if (listings.has(dir)) void load(dir)
  }

  function listing(absDir: string): ProseDirListing | undefined {
    const found = listings.get(toPosix(absDir))
    if (found?.state !== 'loaded' || settingsStore.get('prose.navigator.showAssets')) return found
    const entries = found.entries.filter(
      (e) => !(e.type === 'directory' && e.name === PROSE_ASSETS_DIR)
    )
    return entries.length === found.entries.length ? found : { state: 'loaded', entries }
  }

  const unsubscribe = window.api.onFsChanged(({ dir }) => {
    const changed = toPosix(dir)
    for (const key of listings.keys()) {
      if (key === changed || parentOf(key) === changed) void load(key)
    }
  })
  onUnmounted(unsubscribe)

  return { listing, ensure, refresh }
}
