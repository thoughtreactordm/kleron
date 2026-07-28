/**
 * Document registry — single owner of file-backed editor documents.
 *
 * Why this exists
 * ---------------
 * This is the CodeMirror port of the previous engine's model registry, and it
 * keeps the same contract the store already relies on:
 *
 *   - **One document per absolute path.** A file opened twice resolves to the
 *     same `Text`, so an open buffer with unsaved edits is never clobbered by a
 *     second, staler `initialContent` seed ("unchanged cross-instance dedup").
 *   - **Reference counted lifetime.** The entry is created on first `acquire`
 *     and dropped when the last holder `release`s it. The store dedups tabs by
 *     path, so counts stay at 0/1 in practice, but the counter keeps us honest
 *     if a file is ever shown in two places.
 *   - **Language detection on first acquire**, from the path, unless the caller
 *     names one explicitly.
 *
 * What is deliberately different from the previous engine
 * -------------------------------------------------------
 * Its models were mutable, shared, and *were* the editing state, so two views
 * on one model stayed in sync for free. CodeMirror state is immutable and lives
 * in the view. The registry therefore holds the most recent doc snapshot, which
 * the owning view pushes back via `syncDoc` on every change. That is enough for
 * dedup, reopen-without-reload, and save flows; live multi-view sync of one file
 * is explicitly out of scope (see spec §6 — a file focuses its existing tab
 * rather than opening twice).
 *
 * The module is engine-agnostic apart from `Text`, which is a pure data
 * structure from `@codemirror/state` — no DOM, no Electron, so it unit-tests in
 * a plain node environment.
 */

import { Text } from '@codemirror/state'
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
 * Canonical key for a path — mirrors what the previous engine's file URIs did
 * for us:
 * back-slashes become forward slashes and a Windows drive letter is
 * lower-cased, so `C:\src\a.ts` and `c:/src/a.ts` are one document.
 */
export function normalizePath(filepath: string): string {
  const slashed = filepath.replace(/\\/g, '/')
  return /^[A-Za-z]:/.test(slashed) ? slashed[0].toLowerCase() + slashed.slice(1) : slashed
}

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

/** True when a document is currently registered for `filepath`. */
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

/** Every currently registered path. Debug/inspection aid. */
export function registeredPaths(): string[] {
  return [...entries.keys()]
}

/** Drop every entry. Test-only — production code releases by refcount. */
export function _resetDocRegistry(): void {
  entries.clear()
}
