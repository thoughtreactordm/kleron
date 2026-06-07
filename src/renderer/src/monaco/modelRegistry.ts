/**
 * Monaco model registry — single owner of file-backed text models.
 *
 * Why this exists
 * ---------------
 * Previously the editor was driven through `@guolao/vue-monaco-editor`'s
 * controlled `:value` prop, which created *anonymous* in-memory models
 * (`inmemory://model/1`). That had two consequences:
 *
 *   1. The model had no file identity, so Monaco's TypeScript worker could not
 *      resolve cross-file go-to-definition / find-references to a real URI, and
 *      the reactive `:value` ↔ `@change` round-trip desynced the dirty flag
 *      (the "can't save after saving" bug).
 *   2. Type information for open files was injected separately via
 *      `addExtraLib(file:///…)`, a parallel universe of URIs the editor itself
 *      could never navigate to.
 *
 * This registry makes the **model** the single source of truth. Each open file
 * gets exactly one model keyed by `monaco.Uri.file(path)`. Because the model
 * carries a real `file://` URI and Monaco's TS defaults use eager model sync,
 * the language worker sees open files directly — no extra-lib mirror needed —
 * and navigation resolves to URIs the editor can open.
 *
 * Lifetime is reference-counted: a model is created on first `acquire` and
 * disposed when the last holder `release`s it. The store dedups tabs by
 * filepath (one editor tab per path), so in practice ref counts stay at 0/1,
 * but the counter keeps us correct if a file is ever shown in two places.
 */

import * as monaco from 'monaco-editor'
import { languageFromExt } from '@renderer/utils/languageFromExt'

interface ModelEntry {
  model: monaco.editor.ITextModel
  refCount: number
}

const entries = new Map<string, ModelEntry>()

/** Build the canonical `file://` URI for an absolute OS path (Windows-safe). */
export function uriForPath(filepath: string): monaco.Uri {
  // monaco.Uri.file normalises drive letters and back-slashes for us.
  return monaco.Uri.file(filepath.replace(/\\/g, '/'))
}

/** Map a model URI back to the absolute OS path it represents. */
export function pathForUri(uri: monaco.Uri): string {
  return uri.fsPath
}

/**
 * Acquire the file-backed model for `filepath`, creating it on first use.
 * `initialContent` seeds the model only when it is created; subsequent callers
 * get the existing (possibly edited) model and the seed is ignored, so an open
 * buffer with unsaved edits is never clobbered.
 */
export function acquireModel(
  filepath: string,
  initialContent: string,
  language?: string
): monaco.editor.ITextModel {
  const uri = uriForPath(filepath)
  const key = uri.toString()

  let entry = entries.get(key)
  if (!entry) {
    // A model may already exist at this URI if a previous holder disposed it
    // between frames or if Monaco created one elsewhere — reuse if so.
    const existing = monaco.editor.getModel(uri)
    const model = existing ?? monaco.editor.createModel(initialContent, language, uri)
    if (!language) monaco.editor.setModelLanguage(model, languageFromExt(filepath))
    entry = { model, refCount: 0 }
    entries.set(key, entry)
  }

  entry.refCount += 1
  return entry.model
}

/**
 * Release a previously-acquired model. The model is disposed once no holders
 * remain. Safe to call with a path that was never acquired (no-op).
 */
export function releaseModel(filepath: string): void {
  const key = uriForPath(filepath).toString()
  const entry = entries.get(key)
  if (!entry) return

  entry.refCount -= 1
  if (entry.refCount <= 0) {
    entry.model.dispose()
    entries.delete(key)
  }
}

/** Return the registered model for `filepath`, or null if none is open. */
export function getModelForPath(filepath: string): monaco.editor.ITextModel | null {
  return entries.get(uriForPath(filepath).toString())?.model ?? null
}

/** True if a file-backed model is currently registered for `filepath`. */
export function hasModelForPath(filepath: string): boolean {
  return entries.has(uriForPath(filepath).toString())
}
