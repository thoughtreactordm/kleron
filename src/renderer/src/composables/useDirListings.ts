import { reactive } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'

/** A file or a folder, as a file tree lists it. */
export interface DirEntry {
  name: string
  /** Absolute, `/`-separated. */
  path: string
  type: 'file' | 'directory'
}

export type DirListing = { state: 'loaded'; entries: DirEntry[] } | { state: 'missing' }

export interface DirListingsOptions {
  /** Entries to keep when a folder is read. Defaults to everything. */
  keep?: (entry: DirEntry) => boolean
  /** Entries to hide at read time, without a re-read (for settings that toggle visibility). */
  hide?: (entry: DirEntry) => boolean
}

export function toPosixDir(p: string): string {
  return p.replace(/\\/g, '/').replace(/(.)\/$/, '$1')
}

function parentOf(p: string): string {
  const i = p.lastIndexOf('/')
  return i <= 0 ? '/' : p.slice(0, i)
}

/**
 * Lazy, watcher-refreshed folder listings for a file tree. A listing is
 * fetched the first time it's asked for and re-read whenever the file watcher
 * reports a change in that folder (or in its parent, so a root folder that's
 * deleted or re-created shows up).
 */
export function useDirListings(options: DirListingsOptions = {}): {
  listing: (absDir: string) => DirListing | undefined
  ensure: (absDir: string) => void
  refresh: (absDir: string) => void
} {
  const { keep, hide } = options
  const listings = reactive(new Map<string, DirListing>())
  const inflight = new Set<string>()

  async function load(dir: string): Promise<void> {
    inflight.add(dir)
    try {
      const raw = await window.api.readDirectory(dir)
      const entries = raw.map((e): DirEntry => ({
        name: e.name,
        path: toPosixDir(e.path),
        type: e.type
      }))
      listings.set(dir, { state: 'loaded', entries: keep ? entries.filter(keep) : entries })
    } catch {
      // Gone, or not a folder: the tree shows it as missing.
      listings.set(dir, { state: 'missing' })
    } finally {
      inflight.delete(dir)
    }
  }

  function ensure(absDir: string): void {
    const dir = toPosixDir(absDir)
    if (!listings.has(dir) && !inflight.has(dir)) void load(dir)
  }

  /** Re-read a listed folder now, ahead of the watcher (after a file operation). */
  function refresh(absDir: string): void {
    const dir = toPosixDir(absDir)
    if (listings.has(dir)) void load(dir)
  }

  function listing(absDir: string): DirListing | undefined {
    const found = listings.get(toPosixDir(absDir))
    if (found?.state !== 'loaded' || !hide) return found
    const entries = found.entries.filter((e) => !hide(e))
    return entries.length === found.entries.length ? found : { state: 'loaded', entries }
  }

  useIpcListener(window.api.onFsChanged, ({ dirs }) => {
    const changed = new Set(dirs.map(toPosixDir))
    for (const key of listings.keys()) {
      if (changed.has(key) || changed.has(parentOf(key))) void load(key)
    }
  })

  return { listing, ensure, refresh }
}
