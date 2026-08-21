// =============================================================================
// Wiki scroll memory
// =============================================================================
// Per-project, per-doc scroll offsets for the wiki reader, backed by
// localStorage. Scroll positions are transient view state, not user settings —
// they belong here rather than in the settings schema (mirrors the wiki
// "recently visited" list, which is keyed the same way).
//
// The map is bounded to the MAX_DOCS most-recently-touched docs per project so
// it can never grow without limit. Cleared on project close by the wiki store
// so one project's offsets never leak into another.
// =============================================================================

/** localStorage key prefix; one entry per project path. */
const KEY_PREFIX = 'kleron-wiki-scroll'

/** Max remembered docs per project before the oldest are evicted. */
const MAX_DOCS = 100

interface ScrollEntry {
  /** Saved scrollTop, in pixels. */
  top: number
  /** Last-touched epoch ms, used for LRU eviction. */
  at: number
}

type ScrollMap = Record<string, ScrollEntry>

function storageKey(projectPath: string): string {
  return `${KEY_PREFIX}:${projectPath}`
}

function read(projectPath: string): ScrollMap {
  try {
    const raw = localStorage.getItem(storageKey(projectPath))
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? (parsed as ScrollMap) : {}
  } catch {
    return {}
  }
}

function write(projectPath: string, map: ScrollMap): void {
  try {
    localStorage.setItem(storageKey(projectPath), JSON.stringify(map))
  } catch {
    /* quota exceeded or storage disabled — offsets are non-critical, ignore */
  }
}

/** Saved scroll offset for a doc, or 0 when nothing is remembered. */
export function getWikiScroll(projectPath: string, docPath: string): number {
  if (!projectPath || !docPath) return 0
  const entry = read(projectPath)[docPath]
  return entry && typeof entry.top === 'number' ? entry.top : 0
}

/** Remember a doc's scroll offset, evicting the oldest beyond MAX_DOCS. */
export function saveWikiScroll(projectPath: string, docPath: string, top: number): void {
  if (!projectPath || !docPath) return
  const map = read(projectPath)
  map[docPath] = { top, at: Date.now() }

  const keys = Object.keys(map)
  if (keys.length > MAX_DOCS) {
    keys
      .sort((a, b) => (map[a].at ?? 0) - (map[b].at ?? 0))
      .slice(0, keys.length - MAX_DOCS)
      .forEach((k) => delete map[k])
  }
  write(projectPath, map)
}

/**
 * Drop remembered offsets. With a project path, clears just that project; with
 * no argument, clears every project's wiki scroll memory (used when the closing
 * project is unknown).
 */
export function clearWikiScroll(projectPath?: string): void {
  try {
    if (projectPath) {
      localStorage.removeItem(storageKey(projectPath))
      return
    }
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k && k.startsWith(`${KEY_PREFIX}:`)) localStorage.removeItem(k)
    }
  } catch {
    /* storage disabled — nothing to clear */
  }
}
