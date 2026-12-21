// =============================================================================
// Phase X — Preview Mode — Source Binding Helpers (WS-C)
// =============================================================================
// Tiny shared helpers used by the CDP wrappers. Scoped deliberately small:
//
//   1. `Rect` — the content-quad bounding box shape shared between the
//      screenshot and inspect wrappers.
//   2. `parseSourceBinding` — parse the `data-kleron-source` attribute
//      emitted by `@kleron/vite-plugin-source-map` into the shape the
//      charter §3.4 `SelectedElement.source` field expects.
//
// The resolver (editable-ancestor walk) and the picker are separate cards and
// do NOT live here. This file exists only so the wrappers don't have to carry
// the parse inline.
//
// Reference: WS-C — CDP Bridge & Selection Store §CDP wrapper functions.
// =============================================================================

import path from 'node:path'
import { PREVIEW_SOURCE_BINDING_VERSION, type SelectedElement } from '@shared/preview/types'
import type { BrowserAnnotationSourceBinding } from '@shared/preview/annotations'

/**
 * Axis-aligned bounding box in CSS pixels, (x, y) = top-left. Matches the
 * charter §3.4 `SelectedElement.boundingBox` shape so it can be passed
 * through without a rewrap.
 */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Source-binding attribute format emitted by `@kleron/vite-plugin-source-map`:
 *
 *   data-kleron-source="<version>:<absPath>:<line>:<column>[:<componentName>]"
 *
 * The leading version is bumped in lockstep with
 * `PREVIEW_SOURCE_BINDING_VERSION` (resolved OQ#6 — one format version at a
 * time, no per-attribute tag). Unknown versions are treated as "no binding"
 * so a half-upgraded project surfaces as unbindable rather than crashing.
 *
 * Returns `null` on any parse failure — the charter contract is
 * `SelectedElement.source: … | null`, and callers must NOT raise
 * `no_source_binding` from the inspect path (per WS-C §Error handling, the
 * resolver owns that code).
 */
export function parseSourceBinding(
  raw: string | null | undefined
): NonNullable<SelectedElement['source']> | null {
  if (!raw) return null
  // Windows absolute paths (e.g. `C:\foo\bar.vue`) contain a colon in the
  // drive segment, so we can't blindly split on ':'. Peel the leading
  // version, then the trailing `:line:column[:componentName]` suffix, and
  // treat whatever's left as the file path.
  const firstColon = raw.indexOf(':')
  if (firstColon < 0) return null
  const versionRaw = raw.slice(0, firstColon)
  const rest = raw.slice(firstColon + 1)
  const version = Number(versionRaw)
  if (!Number.isFinite(version) || version !== PREVIEW_SOURCE_BINDING_VERSION) {
    return null
  }

  // Split the remainder on ':' and peel from the right. The minimum trailing
  // shape is `:<line>:<column>`; an optional `:<componentName>` may follow.
  const segments = rest.split(':')
  if (segments.length < 3) return null

  // Detect whether the last segment is a component name (non-numeric) or a
  // column (numeric). If it's a name, the shape is [...file, line, col, name];
  // otherwise it's [...file, line, col].
  const last = segments[segments.length - 1]
  const lastIsNumeric = /^\d+$/.test(last)
  let componentName: string | undefined
  let lineStr: string
  let columnStr: string
  let fileSegments: string[]
  if (lastIsNumeric) {
    columnStr = last
    lineStr = segments[segments.length - 2]
    fileSegments = segments.slice(0, -2)
  } else {
    componentName = last
    columnStr = segments[segments.length - 2]
    lineStr = segments[segments.length - 3]
    fileSegments = segments.slice(0, -3)
  }

  const line = Number(lineStr)
  const column = Number(columnStr)
  if (!Number.isFinite(line) || !Number.isFinite(column)) return null
  const file = fileSegments.join(':')
  if (!file) return null

  return componentName ? { file, line, column, componentName } : { file, line, column }
}

function toPosixSlashes(p: string): string {
  return p.replace(/\\/g, '/')
}

/**
 * Normalise a source-binding file path to a workspace-relative POSIX path
 * when it lies under `projectRoot`, leaving external paths POSIX-normalised.
 */
export function normalizeSourcePath(filePath: string, projectRoot?: string | null): string {
  if (!filePath) return filePath
  if (projectRoot) {
    const rel = path.relative(projectRoot, filePath)
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return toPosixSlashes(rel)
    }
  }
  return toPosixSlashes(filePath)
}

/**
 * Parse a `data-kleron-source` attribute and normalise its file path against
 * `projectRoot` for durable Review Tray annotations.
 */
export function parseAndNormalizeSourceBinding(
  raw: string | null | undefined,
  projectRoot?: string | null
): BrowserAnnotationSourceBinding | null {
  const parsed = parseSourceBinding(raw)
  if (!parsed) return null
  return {
    file: normalizeSourcePath(parsed.file, projectRoot),
    line: parsed.line,
    column: parsed.column,
    ...(parsed.componentName ? { componentName: parsed.componentName } : {})
  }
}
