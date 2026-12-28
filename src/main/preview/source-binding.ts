// The `Rect` shape the CDP wrappers share, and the parser for the `data-kleron-source` attribute that
// `@kleron/vite-plugin-source-map` emits. The resolver and the picker don't belong here.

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
 * Parses `data-kleron-source="<version>:<absPath>:<line>:<column>[:<componentName>]"`, emitted by
 * `@kleron/vite-plugin-source-map`. An unknown version returns null, so a half-upgraded project is
 * unbindable rather than crashing. Callers must not raise `no_source_binding`; the resolver owns it.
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
