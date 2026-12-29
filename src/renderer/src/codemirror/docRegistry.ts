/**
 * One document per absolute path, refcounted, with language detected on first acquire. The
 * registry holds the latest snapshot the owning view pushes via `syncDoc`, unlike the previous
 * engine's shared models, so live sync between views of one file is out of scope.
 */

import { Text } from '@codemirror/state'
import { normalizePath } from '@renderer/utils/samePath'
import { languageIdFromPath, type LanguageId } from './languages'

export interface DocEntry {
  /** Normalised absolute path this document represents. */
  path: string
  /** Most recent known content. Updated by the owning view via `syncDoc`. */
  doc: Text
  /** Language id resolved when the entry was created. */
  languageId: LanguageId
  /** Number of live holders; the entry is dropped when this hits zero. */
  refCount: number
}

const entries = new Map<string, DocEntry>()

/**
 * Reverse index for `pathForDoc`. Weak so superseded snapshots (one per
 * keystroke) are collectable the moment the view drops them.
 */
const docPaths = new WeakMap<Text, string>()

/**
 * Acquire the document for `filepath`, creating it on first use.
 *
 * `initialContent` seeds the document only at creation; later callers get the
 * existing (possibly edited) doc and the seed is ignored.
 */
export function acquireDoc(
  filepath: string,
  initialContent = '',
  languageId?: LanguageId
): DocEntry {
  const path = normalizePath(filepath)

  let entry = entries.get(path)
  if (!entry) {
    const doc = Text.of(initialContent.split(/\r\n|\r|\n/))
    entry = {
      path,
      doc,
      languageId: languageId ?? languageIdFromPath(path),
      refCount: 0
    }
    entries.set(path, entry)
    docPaths.set(doc, path)
  }

  entry.refCount += 1
  return entry
}

/**
 * Release a previously-acquired document. The entry is dropped once no holders
 * remain. Safe to call with a path that was never acquired (no-op).
 */
export function releaseDoc(filepath: string): void {
  const path = normalizePath(filepath)
  const entry = entries.get(path)
  if (!entry) return

  entry.refCount -= 1
  if (entry.refCount <= 0) entries.delete(path)
}

/** The registered entry for `filepath`, or null when the file is not open. */
export function getDocForPath(filepath: string): DocEntry | null {
  return entries.get(normalizePath(filepath)) ?? null
}

export function hasDocForPath(filepath: string): boolean {
  return entries.has(normalizePath(filepath))
}

/**
 * Reverse lookup: which open file does this document belong to?
 *
 * Returns null for docs that were never registered and for docs whose file has
 * since been released — a stale snapshot must not resolve to a closed file.
 */
export function pathForDoc(doc: Text): string | null {
  const path = docPaths.get(doc)
  return path && entries.has(path) ? path : null
}

/**
 * Push the current document back into the registry. Called by the owning view's
 * update listener on every change; a no-op for unregistered paths.
 */
export function syncDoc(filepath: string, doc: Text): void {
  const path = normalizePath(filepath)
  const entry = entries.get(path)
  if (!entry) return

  entry.doc = doc
  docPaths.set(doc, path)
}

/**
 * `doc` as text for disk, or for comparing with it. The editor holds lines without their endings
 * and `toString()` joins with LF, so CRLF comes back only if `like`, the file's text, uses it.
 */
export function docToFileText(doc: Text, like: string): string {
  return doc.sliceString(0, doc.length, like.includes('\r\n') ? '\r\n' : '\n')
}

/** Every currently registered path. Debug/inspection aid. */
export function registeredPaths(): string[] {
  return [...entries.keys()]
}

/** Drop every entry. Test-only — production code releases by refcount. */
export function _resetDocRegistry(): void {
  entries.clear()
}
