// =============================================================================
// Prose navigator state — `.kleron/prose.json` (WS27-2)
// =============================================================================
// Pins, favorites and per-folder manual order for the Prose navigator. The file
// lives in the PM root and is git-tracked (spec D9, D10, D12). Recent docs are
// local app state and never land here.
//
// Workspace folder ids are minted fresh every session (projectState), so they
// can't be committed. On disk `rootId` is a portable root key: the folder's
// path relative to the PM root, `.` for the PM root itself. The main process
// translates keys to the session's folder ids before the renderer sees them,
// so renderer code only ever deals in real workspace folder ids.
//
// Everything in this module is pure (no fs, no electron) so it stays testable.
// =============================================================================

export const PROSE_CONFIG_FILE = 'prose.json'
export const PROSE_CHANGED_CHANNEL = 'prose:config-changed'
/** How many Recent docs are kept per project. */
export const PROSE_RECENT_LIMIT = 20
/** Root key of the PM root inside `prose.json`. */
export const PROSE_PM_ROOT_KEY = '.'

/** A file or folder inside a workspace root. `relPath` uses `/`; `''` is the root. */
export interface ProseRef {
  rootId: string
  relPath: string
}

export interface ProsePin extends ProseRef {
  /** Stable ULID. */
  id: string
  /** Optional display override. */
  label?: string
}

export interface ProseConfig {
  version: 1
  pins: ProsePin[]
  favorites: ProseRef[]
  /** `proseOrderKey(rootId, folderRelPath)` → child names, in order. */
  order: Record<string, string[]>
}

/** What `prose:get-config` returns and `prose:config-changed` carries. */
export interface ProseState {
  config: ProseConfig
  /** Most recent first, capped at {@link PROSE_RECENT_LIMIT}. Local only. */
  recent: ProseRef[]
  /** Set while `prose.json` can't be parsed; `config` is empty and writes are refused. */
  error: string | null
}

export function proseOrderKey(rootId: string, folderRelPath: string): string {
  return `${rootId}:${folderRelPath}`
}

export function emptyProseConfig(): ProseConfig {
  return { version: 1, pins: [], favorites: [], order: {} }
}

export function sameProseRef(a: ProseRef, b: ProseRef): boolean {
  return a.rootId === b.rootId && a.relPath === b.relPath
}

/**
 * Normalize a root-relative path to `/`-separated segments, `''` for the root.
 * Throws on absolute paths and `..` segments: pins stay inside their root (D10).
 */
export function normalizeProseRelPath(relPath: string): string {
  const unified = relPath.replace(/\\/g, '/')
  if (unified.startsWith('/') || /^[a-zA-Z]:/.test(unified)) {
    throw new Error(`Path must be relative to a workspace folder: ${relPath}`)
  }
  const segments = unified.split('/').filter((s) => s !== '' && s !== '.')
  if (segments.includes('..')) {
    throw new Error(`Path escapes its workspace folder: ${relPath}`)
  }
  return segments.join('/')
}

/** Join a folder's root-relative path with a child name. */
export function joinProseRelPath(folderRelPath: string, name: string): string {
  return folderRelPath ? `${folderRelPath}/${name}` : name
}

/**
 * Sort a folder's children for display (D12): names listed in `order` come
 * first, in that order; the rest follow alphabetically. Order entries naming
 * missing children are ignored.
 */
export function sortByProseOrder<T>(
  items: readonly T[],
  nameOf: (item: T) => string,
  order: readonly string[] = []
): T[] {
  const rank = new Map<string, number>()
  order.forEach((name, i) => {
    if (!rank.has(name)) rank.set(name, i)
  })
  return [...items].sort((a, b) => {
    const nameA = nameOf(a)
    const nameB = nameOf(b)
    const ra = rank.get(nameA)
    const rb = rank.get(nameB)
    if (ra !== undefined && rb !== undefined) return ra - rb
    if (ra !== undefined) return -1
    if (rb !== undefined) return 1
    return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' })
  })
}

// ── Parse / serialize ─────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseRef(value: unknown, where: string): ProseRef {
  if (!isRecord(value) || typeof value.rootId !== 'string' || typeof value.relPath !== 'string') {
    throw new Error(`${where} needs string "rootId" and "relPath"`)
  }
  return { rootId: value.rootId, relPath: normalizeProseRelPath(value.relPath) }
}

/** Parse `prose.json` text. Throws a readable error on anything malformed. */
export function parseProseConfig(text: string): ProseConfig {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    throw new Error(`invalid JSON: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (!isRecord(raw)) throw new Error('expected a JSON object')
  if (raw.version !== 1) throw new Error(`unsupported version ${JSON.stringify(raw.version)}`)

  const pins = raw.pins ?? []
  const favorites = raw.favorites ?? []
  const order = raw.order ?? {}
  if (!Array.isArray(pins)) throw new Error('"pins" must be an array')
  if (!Array.isArray(favorites)) throw new Error('"favorites" must be an array')
  if (!isRecord(order)) throw new Error('"order" must be an object')

  const config = emptyProseConfig()
  pins.forEach((value, i) => {
    const ref = parseRef(value, `pins[${i}]`)
    const { id, label } = value as Record<string, unknown>
    if (typeof id !== 'string' || !id) throw new Error(`pins[${i}] needs a string "id"`)
    if (label !== undefined && typeof label !== 'string') {
      throw new Error(`pins[${i}].label must be a string`)
    }
    config.pins.push(label ? { id, ...ref, label } : { id, ...ref })
  })
  favorites.forEach((value, i) => config.favorites.push(parseRef(value, `favorites[${i}]`)))
  for (const [key, names] of Object.entries(order)) {
    if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) {
      throw new Error(`order[${JSON.stringify(key)}] must be an array of names`)
    }
    config.order[key] = names as string[]
  }
  return config
}

/**
 * Canonical file text. Order keys are sorted so the output is stable, which
 * makes the text itself the content signature for idempotent writes.
 */
export function serializeProseConfig(config: ProseConfig): string {
  const order: Record<string, string[]> = {}
  for (const key of Object.keys(config.order).sort()) order[key] = config.order[key]
  const out = {
    version: 1,
    pins: config.pins.map(({ id, rootId, relPath, label }) =>
      label ? { id, rootId, relPath, label } : { id, rootId, relPath }
    ),
    favorites: config.favorites.map(({ rootId, relPath }) => ({ rootId, relPath })),
    order
  }
  return JSON.stringify(out, null, 2) + '\n'
}

// ── Root translation ──────────────────────────────────────────────────────────

/** Split an order key into root and folder by matching a known root id. */
function splitOrderKey(key: string, rootIds: Iterable<string>): ProseRef | null {
  let best: string | null = null
  for (const rootId of rootIds) {
    if (key.startsWith(`${rootId}:`) && (best === null || rootId.length > best.length)) {
      best = rootId
    }
  }
  return best === null ? null : { rootId: best, relPath: key.slice(best.length + 1) }
}

/**
 * Rename root ids through `map` (old → new). Entries whose root isn't in the
 * map are dropped, so translating disk keys to session folder ids hides roots
 * that aren't in this workspace without losing them on disk.
 */
export function translateProseRoots(
  config: ProseConfig,
  map: ReadonlyMap<string, string>
): ProseConfig {
  const out = emptyProseConfig()
  for (const pin of config.pins) {
    const rootId = map.get(pin.rootId)
    if (rootId !== undefined) out.pins.push({ ...pin, rootId })
  }
  for (const fav of config.favorites) {
    const rootId = map.get(fav.rootId)
    if (rootId !== undefined) out.favorites.push({ ...fav, rootId })
  }
  for (const [key, names] of Object.entries(config.order)) {
    const ref = splitOrderKey(key, map.keys())
    if (ref) out.order[proseOrderKey(map.get(ref.rootId)!, ref.relPath)] = [...names]
  }
  return out
}

// ── Pruning ───────────────────────────────────────────────────────────────────

export interface ProsePruneContext {
  /** Roots whose contents can be checked. Entries under any other root are kept as-is. */
  rootIds: readonly string[]
  exists: (ref: ProseRef) => boolean
}

/**
 * Drop stale order entries and favorites (D12). Only entries under a checkable
 * root are touched: a folder that's claimed by another window, or absent from
 * this workspace, keeps its entries. Pins are never pruned — a missing pinned
 * folder is something the navigator should show, not silently forget.
 */
export function pruneProseConfig(config: ProseConfig, ctx: ProsePruneContext): ProseConfig {
  const checkable = new Set(ctx.rootIds)
  const out: ProseConfig = { ...config, pins: [...config.pins], favorites: [], order: {} }

  out.favorites = config.favorites.filter((fav) => !checkable.has(fav.rootId) || ctx.exists(fav))

  for (const [key, names] of Object.entries(config.order)) {
    const folder = splitOrderKey(key, checkable)
    if (!folder) {
      out.order[key] = names
      continue
    }
    if (!ctx.exists(folder)) continue
    const seen = new Set<string>()
    const kept = names.filter((name) => {
      if (seen.has(name)) return false
      seen.add(name)
      return ctx.exists({ rootId: folder.rootId, relPath: joinProseRelPath(folder.relPath, name) })
    })
    if (kept.length > 0) out.order[key] = kept
  }
  return out
}

// ── Mutations ─────────────────────────────────────────────────────────────────
// Each returns a new config; an unchanged result serializes identically, which
// is how the writer recognizes a no-op.

/** Pin a folder. Pinning an already-pinned folder returns the existing pin. */
export function addProsePin(
  config: ProseConfig,
  ref: ProseRef,
  id: string,
  label?: string
): { config: ProseConfig; pin: ProsePin } {
  const existing = config.pins.find((p) => sameProseRef(p, ref))
  if (existing) return { config, pin: existing }
  const trimmed = label?.trim()
  const pin: ProsePin = trimmed ? { id, ...ref, label: trimmed } : { id, ...ref }
  return { config: { ...config, pins: [...config.pins, pin] }, pin }
}

export function removeProsePin(config: ProseConfig, pinId: string): ProseConfig {
  return { ...config, pins: config.pins.filter((p) => p.id !== pinId) }
}

/** Set or clear a pin's display label. */
export function setProsePinLabel(
  config: ProseConfig,
  pinId: string,
  label: string | null
): ProseConfig {
  const trimmed = label?.trim()
  return {
    ...config,
    pins: config.pins.map((p) => {
      if (p.id !== pinId) return p
      const rest: ProsePin = { id: p.id, rootId: p.rootId, relPath: p.relPath }
      return trimmed ? { ...rest, label: trimmed } : rest
    })
  }
}

export function setProseFavorite(
  config: ProseConfig,
  ref: ProseRef,
  favorite: boolean
): ProseConfig {
  const has = config.favorites.some((f) => sameProseRef(f, ref))
  if (favorite === has) return config
  return {
    ...config,
    favorites: favorite
      ? [...config.favorites, { rootId: ref.rootId, relPath: ref.relPath }]
      : config.favorites.filter((f) => !sameProseRef(f, ref))
  }
}

/** Replace a folder's manual order. An empty list removes the entry. */
export function setProseOrder(
  config: ProseConfig,
  folder: ProseRef,
  names: readonly string[]
): ProseConfig {
  for (const name of names) {
    if (!name || name === '.' || name === '..' || /[/\\]/.test(name)) {
      throw new Error(`Invalid entry name in order: ${JSON.stringify(name)}`)
    }
  }
  const key = proseOrderKey(folder.rootId, folder.relPath)
  const order = { ...config.order }
  const unique = [...new Set(names)]
  if (unique.length > 0) order[key] = unique
  else delete order[key]
  return { ...config, order }
}

/** Move `ref` to the front of a Recent list, de-duplicated and capped. */
export function pushProseRecent(
  recent: readonly ProseRef[],
  ref: ProseRef,
  limit = PROSE_RECENT_LIMIT
): ProseRef[] {
  const entry = { rootId: ref.rootId, relPath: ref.relPath }
  return [entry, ...recent.filter((r) => !sameProseRef(r, ref))].slice(0, limit)
}
