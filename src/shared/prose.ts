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

import { DETACHED_TASK_OWNER_PREFIX } from './streamEvents'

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

/** What the navigator's file operations return (WS27-6). Paths are absolute. */
export interface ProseEntryResult {
  state: ProseState
  /** The created, moved or deleted entry. */
  path: string
}

export interface ProseMoveResult extends ProseEntryResult {
  /** Where the entry was before the move. */
  from: string
}

/** One doc found by `prose:search` (WS27-7). */
export interface ProseSearchResult {
  /** The innermost pin holding the doc; the breadcrumb starts at its label. */
  pinId: string
  ref: ProseRef
  /** Absolute. */
  path: string
  /** Front-matter `title`, else the first heading, else the file name. */
  title: string
  score: number
  excerpt: string
}

/** How many hits `prose:search` returns, best first. */
export const PROSE_SEARCH_LIMIT = 50

/** Docs bigger than this are logs or exports, not prose: search and chat context skip them. */
export const PROSE_MAX_DOC_BYTES = 1024 * 1024

/** How many docs a folder context card lists (WS27-9). */
export const PROSE_CONTEXT_DOC_LIMIT = 200

/** What `prose:list-docs` returns for a folder (WS27-9). */
export interface ProseDocListing {
  /** Absolute, `/`-separated, in walk order; at most the requested limit. */
  paths: string[]
  /** Docs found that fit the size cap, listed or not. */
  total: number
  /** Docs left out for exceeding {@link PROSE_MAX_DOC_BYTES}. */
  oversized: number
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

/** The folder holding `ref`, and its own name within that folder. */
export function splitProseRef(ref: ProseRef): { folder: ProseRef; name: string } {
  const i = ref.relPath.lastIndexOf('/')
  return {
    folder: { rootId: ref.rootId, relPath: i < 0 ? '' : ref.relPath.slice(0, i) },
    name: ref.relPath.slice(i + 1)
  }
}

/** True when `ref` is `base` itself or lies inside it. */
export function isProseRefWithin(ref: ProseRef, base: ProseRef): boolean {
  if (ref.rootId !== base.rootId) return false
  return (
    base.relPath === '' ||
    ref.relPath === base.relPath ||
    ref.relPath.startsWith(`${base.relPath}/`)
  )
}

/**
 * Check a single file or folder name typed by the user. Returns the trimmed
 * name, or throws a message that says what to change.
 */
export function validateProseEntryName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('The name is empty. Type a name, then press Enter.')
  if (trimmed === '.' || trimmed === '..') throw new Error(`"${trimmed}" isn't a usable name.`)
  if (/[/\\]/.test(trimmed)) {
    throw new Error(`"${trimmed}" contains a slash. Use a plain name; drag the entry to move it.`)
  }
  // eslint-disable-next-line no-control-regex
  if (/[<>:"|?*\u0000-\u001f]/.test(trimmed)) {
    throw new Error(`"${trimmed}" contains a character that isn't allowed in file names.`)
  }
  return trimmed
}

/** Lowercase, hyphenated slug of a title; `''` when nothing usable is left. */
export function slugifyProseTitle(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

export const PROSE_MARKDOWN_RE = /\.mdx?$/i

/**
 * File name and `# Title` seed for "New doc". A name typed with a markdown
 * extension is taken as-is and starts empty; anything else is a title, which
 * names the file by its slug and seeds the doc's heading.
 */
export function proseNewDocName(input: string): { name: string; title: string | null } {
  const typed = input.trim()
  if (PROSE_MARKDOWN_RE.test(typed)) return { name: validateProseEntryName(typed), title: null }
  if (!typed) throw new Error('The title is empty. Type a title, then press Enter.')
  const slug = slugifyProseTitle(typed)
  return { name: `${slug || 'untitled'}.md`, title: typed }
}

// ── Images (WS27-13) ─────────────────────────────────────────────────────────
// Pasted and dropped images land in an `assets/` folder beside the doc and are
// linked relatively (spec D16), so the folder stays portable.

/** The folder beside a doc that its pasted and dropped images go into. */
export const PROSE_ASSETS_DIR = 'assets'

/** Images bigger than this are refused rather than copied into the project. */
export const PROSE_MAX_IMAGE_BYTES = 10 * 1024 * 1024

/** An image to store beside a doc: bytes from the clipboard or an OS file, or a dragged web image's URL. */
export type ProseImageSource = { bytes: Uint8Array; mime: string; name?: string } | { url: string }

/** What `prose:save-image` returns. */
export interface ProseImageResult {
  /** Absolute path of the stored image. */
  path: string
  /** The image relative to the doc, for its markdown link: `assets/<name>`. */
  link: string
}

const IMAGE_EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/avif': 'avif'
}
const IMAGE_EXTS = new Set([...Object.values(IMAGE_EXT_BY_MIME), 'jpeg'])

/** MIME type for a stored image extension, for building a blob URL. */
export function proseImageMime(ext: string): string {
  const e = ext.toLowerCase()
  if (e === 'jpeg') return 'image/jpeg'
  return Object.keys(IMAGE_EXT_BY_MIME).find((m) => IMAGE_EXT_BY_MIME[m] === e) ?? ''
}

/** Extension for an image from its MIME type, else its file name; null when Prose doesn't store that type. */
export function proseImageExt(mime: string, name = ''): string | null {
  const fromMime = IMAGE_EXT_BY_MIME[mime.toLowerCase().split(';')[0].trim()]
  if (fromMime) return fromMime
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : ''
  return IMAGE_EXTS.has(ext) ? ext : null
}

/** `<doc-slug>-<hash>.<ext>` for an image stored beside `docName`. */
export function proseImageName(docName: string, hash: string, ext: string): string {
  const slug = slugifyProseTitle(docName.replace(PROSE_MARKDOWN_RE, '')) || 'image'
  return `${slug}-${hash}.${ext}`
}

/**
 * Absolute path of an image `src` written in the doc at `docPath`, or null
 * when the src isn't a local relative path (a URL, data URI or absolute path).
 */
export function resolveProseImageSrc(docPath: string, src: string): string | null {
  if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('/') || src.startsWith('#')) {
    return null
  }
  let rel: string
  try {
    rel = decodeURI(src.split(/[?#]/)[0])
  } catch {
    rel = src
  }
  const doc = docPath.replace(/\\/g, '/')
  const parts = doc.slice(0, doc.lastIndexOf('/')).split('/')
  for (const segment of rel.split('/')) {
    if (segment === '..') parts.pop()
    else if (segment && segment !== '.') parts.push(segment)
  }
  return parts.join('/')
}

/**
 * Place `name` in a folder's display order, before or after `anchor`. The
 * order is the full list as shown, so the result pins every sibling's place.
 */
export function placeInProseOrder(
  shown: readonly string[],
  name: string,
  anchor: string,
  position: 'before' | 'after'
): string[] {
  const rest = shown.filter((n) => n !== name)
  const at = rest.indexOf(anchor)
  if (at < 0) return [...rest, name]
  rest.splice(position === 'before' ? at : at + 1, 0, name)
  return rest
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

/** Where `ref` ends up when `from` is renamed or moved to `to`; null when it isn't affected. */
export function relocateProseRef(ref: ProseRef, from: ProseRef, to: ProseRef): ProseRef | null {
  if (!isProseRefWithin(ref, from)) return null
  return { rootId: to.rootId, relPath: to.relPath + ref.relPath.slice(from.relPath.length) }
}

/**
 * Follow a rename or move of `from` to `to` (D12): pins, favorites and the
 * order maps of moved folders point at the new place. A rename inside one
 * folder keeps the entry's slot in that folder's order; a move drops it from
 * the old folder's order, and the caller places it in the new one.
 */
export function moveProseRefs(config: ProseConfig, from: ProseRef, to: ProseRef): ProseConfig {
  const follow = <T extends ProseRef>(ref: T): T => {
    const moved = relocateProseRef(ref, from, to)
    return moved ? { ...ref, ...moved } : ref
  }
  const oldKey = proseOrderKey(from.rootId, from.relPath)
  const newKey = proseOrderKey(to.rootId, to.relPath)
  const order: Record<string, string[]> = {}
  for (const [key, names] of Object.entries(config.order)) {
    const moved = key === oldKey || key.startsWith(`${oldKey}/`)
    order[moved ? newKey + key.slice(oldKey.length) : key] = names
  }

  const src = splitProseRef(from)
  const dst = splitProseRef(to)
  const srcKey = proseOrderKey(src.folder.rootId, src.folder.relPath)
  const siblings = order[srcKey]
  if (siblings) {
    const sameFolder = sameProseRef(src.folder, dst.folder)
    const next = sameFolder
      ? siblings.map((n) => (n === src.name ? dst.name : n))
      : siblings.filter((n) => n !== src.name)
    if (next.length > 0) order[srcKey] = [...new Set(next)]
    else delete order[srcKey]
  }

  return {
    ...config,
    pins: config.pins.map(follow),
    favorites: config.favorites.map(follow),
    order
  }
}

/** Drop pins, favorites and order entries at or under a deleted path. */
export function forgetProseRef(config: ProseConfig, ref: ProseRef): ProseConfig {
  const key = proseOrderKey(ref.rootId, ref.relPath)
  const order: Record<string, string[]> = {}
  for (const [k, names] of Object.entries(config.order)) {
    if (k !== key && !k.startsWith(`${key}/`)) order[k] = names
  }
  const { folder, name } = splitProseRef(ref)
  const parentKey = proseOrderKey(folder.rootId, folder.relPath)
  if (order[parentKey]) {
    const kept = order[parentKey].filter((n) => n !== name)
    if (kept.length > 0) order[parentKey] = kept
    else delete order[parentKey]
  }
  return {
    ...config,
    pins: config.pins.filter((p) => !isProseRefWithin(p, ref)),
    favorites: config.favorites.filter((f) => !isProseRefWithin(f, ref)),
    order
  }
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

// ── Relative links on move ────────────────────────────────────────────────────
// Moving a doc rewrites only its own relative links (images, `./other.md`) so
// they keep pointing at the same files. Inbound links from other docs are left
// alone (spec: backlog wikilinks card). Paths here are absolute and use `/`.

/** Resolve `.` and `..` segments of an absolute `/` path. */
function normalizeAbs(p: string): string {
  const out: string[] = []
  for (const seg of p.split('/')) {
    if (seg === '.' || (seg === '' && out.length > 0)) continue
    if (seg === '..') {
      if (out.length > 1) out.pop()
    } else out.push(seg)
  }
  return out.join('/') || '/'
}

function dirOf(p: string): string {
  const i = p.lastIndexOf('/')
  return i <= 0 ? '/' : p.slice(0, i)
}

function relativeAbs(fromDir: string, to: string): string {
  const a = fromDir.split('/').filter(Boolean)
  const b = to.split('/').filter(Boolean)
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const rel = [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/')
  return rel || '.'
}

/** Old and new absolute paths of whatever moved: the doc itself, or a folder holding it. */
export interface ProseMove {
  from: string
  to: string
}

/** Where a link target ends up after `move`; unchanged when it wasn't moved. */
function followMove(target: string, move: ProseMove): string {
  if (target === move.from) return move.to
  return target.startsWith(`${move.from}/`) ? move.to + target.slice(move.from.length) : target
}

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i

/** A link destination's path, when it is a relative one: not a URL, absolute path or bare anchor. */
function parseRelativeDest(
  dest: string,
  html: boolean
): { bracketed: boolean; pathPart: string; suffix: string; decoded: string } | null {
  const bracketed = !html && dest.startsWith('<') && dest.endsWith('>')
  const raw = bracketed ? dest.slice(1, -1) : dest
  if (!raw || SCHEME_RE.test(raw) || /^[/#?~]/.test(raw)) return null

  const cut = raw.search(/[?#]/)
  const pathPart = cut < 0 ? raw : raw.slice(0, cut)
  const suffix = cut < 0 ? '' : raw.slice(cut)
  if (!pathPart) return null
  let decoded = pathPart
  try {
    decoded = decodeURI(pathPart)
  } catch {
    // Malformed escapes: treat the text literally.
  }
  return { bracketed, pathPart, suffix, decoded }
}

/**
 * Rewrite one link destination for a doc moving from `docFrom` to `docTo`.
 * `html` destinations sit in quotes, so they never need `<…>`.
 */
function rewriteDest(
  dest: string,
  docFrom: string,
  docTo: string,
  move: ProseMove,
  html: boolean
): string {
  const parsed = parseRelativeDest(dest, html)
  if (!parsed) return dest
  const { bracketed, pathPart, suffix, decoded } = parsed

  const before = normalizeAbs(`${dirOf(docFrom)}/${decoded}`)
  const target = followMove(before, move)
  if (target === before && dirOf(docFrom) === dirOf(docTo)) return dest
  let next = relativeAbs(dirOf(docTo), target)
  if (pathPart.startsWith('./') && !next.startsWith('../')) next = `./${next}`
  if (next === decoded) return dest

  if (decoded !== pathPart) next = encodeURI(next)
  const out = next + suffix
  if (bracketed || (!html && /\s/.test(out))) return `<${out}>`
  return out
}

const INLINE_LINK_RE = /(\]\(\s*)(<[^>\n]*>|[^\s)]+)/g
const REF_DEF_RE = /^(\s{0,3}\[[^\]\n]+\]:\s*)(<[^>\n]*>|\S+)/
const HTML_ATTR_RE = /(\b(?:src|href)\s*=\s*)(["'])([^"'\n]*)\2/gi
const CODE_SPAN_RE = /(`+)[\s\S]*?\1/g
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/

/**
 * Rewrite a doc's relative links after a move so they still reach their
 * targets: links into whatever moved alongside it (`move`) follow it, links
 * to anything else are re-based on the doc's new folder. Code blocks and code
 * spans are untouched. Returns the input unchanged when nothing needs to move.
 */
export function rewriteProseLinks(
  markdown: string,
  docFrom: string,
  docTo: string,
  move: ProseMove
): string {
  return mapProseLinks(markdown, (dest, html) => rewriteDest(dest, docFrom, docTo, move, html))
}

/** A relative link or image in a doc: as written, and the absolute `/` path it reaches. */
export interface ProseRelativeLink {
  dest: string
  target: string
}

/** Every relative link and image in a doc at `docPath`, in order; code is skipped. */
export function listProseRelativeLinks(markdown: string, docPath: string): ProseRelativeLink[] {
  const links: ProseRelativeLink[] = []
  mapProseLinks(markdown, (dest, html) => {
    const parsed = parseRelativeDest(dest, html)
    if (parsed) links.push({ dest, target: normalizeAbs(`${dirOf(docPath)}/${parsed.decoded}`) })
    return dest
  })
  return links
}

/** Replace each link destination outside code blocks and code spans with `map(dest, html)`. */
function mapProseLinks(markdown: string, map: (dest: string, html: boolean) => string): string {
  const rewrite = (text: string): string =>
    text
      .replace(INLINE_LINK_RE, (_m, lead: string, dest: string) => lead + map(dest, false))
      .replace(
        HTML_ATTR_RE,
        (_m, lead: string, quote: string, dest: string) => lead + quote + map(dest, true) + quote
      )
  const outsideCode = (line: string): string => {
    let out = ''
    let last = 0
    for (const span of line.matchAll(CODE_SPAN_RE)) {
      out += rewrite(line.slice(last, span.index)) + span[0]
      last = span.index! + span[0].length
    }
    return out + rewrite(line.slice(last))
  }

  let fence: string | null = null
  return markdown
    .split('\n')
    .map((line) => {
      const opener = FENCE_RE.exec(line)?.[1]
      if (fence) {
        if (opener && opener[0] === fence[0] && opener.length >= fence.length) fence = null
        return line
      }
      if (opener) {
        fence = opener
        return line
      }
      const def = REF_DEF_RE.exec(line)
      if (def) {
        return def[1] + map(def[2], false) + outsideCode(line.slice(def[0].length))
      }
      return outsideCode(line)
    })
    .join('\n')
}

// ── Promote to Wiki (WS27-15) ───────────────────────────────────────────────
// A doc moves into `.kleron/wiki/` through the wiki's own create path. Images
// in the `assets/` folder beside it go along, into an `assets/` folder beside
// the wiki doc, so their links stay `assets/<name>`. Other relative links are
// re-based so they still reach their files, but those files stay outside the
// vault; the confirm dialog lists them.

/** One front-matter key the promoted doc will carry. */
export interface ProsePromoteKey {
  key: string
  /** As shown in the dialog. */
  value: string
  /** Promote adds or sets this key; the rest come from the doc unchanged. */
  added: boolean
}

/** What `prose:promote-plan` returns: what promoting the doc will do. */
export interface ProsePromotePlan {
  title: string
  /** Suggested vault name, without `.md`. */
  name: string
  frontmatter: ProsePromoteKey[]
  /** Images from the doc's `assets/` folder that move along, as linked. */
  assets: string[]
  /** Relative links and images that will point outside the vault, as written. */
  external: string[]
}

export interface ProsePromoteResult {
  state: ProseState
  /** Absolute path of the doc before the move. */
  from: string
  /** Absolute path of the new wiki doc. */
  path: string
  /** Leftovers that couldn't be cleaned up after the doc was promoted. */
  warnings: string[]
}

/**
 * Check a vault name typed for a promoted doc: lowercase slug segments,
 * optionally nested with `/`. Returns it trimmed, or throws what to change.
 */
export function validateProseWikiName(name: string): string {
  const trimmed = name.trim().replace(/\.md$/i, '')
  if (!trimmed) throw new Error('The wiki name is empty. Type a name, such as my-notes.')
  const segments = trimmed.split('/')
  if (segments.some((s) => !s || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s))) {
    throw new Error(
      `"${trimmed}" isn't a wiki name. Use lowercase letters, digits and hyphens, with / between folders.`
    )
  }
  return trimmed
}

// ── Inline AI actions (WS27-14) ─────────────────────────────────────────────

export const PROSE_AI_ACTIONS = ['rewrite', 'expand', 'summarize', 'continue'] as const
export type ProseAiAction = (typeof PROSE_AI_ACTIONS)[number]

/**
 * The delegate-job owner Prose AI runs are filed under. It stands in for a
 * conversation id, and rides the jobs' task events as their `agentId`.
 */
export const PROSE_AI_OWNER = `${DETACHED_TASK_OWNER_PREFIX}prose`

/** `prose:ai-start`: the job, or why none started (`unconfigured`: no model to route to). */
export type ProseAiStart =
  | { jobId: string; model: string }
  | { error: string; unconfigured?: boolean }

/** `prose:ai-await`: a finished job; `text` is the markdown the model wrote. */
export interface ProseAiResult {
  success: boolean
  text: string
  model: string
  error?: string
}
