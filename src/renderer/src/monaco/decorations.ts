/**
 * Monaco inline decoration utility.
 *
 * Provides a clear API for programmatically marking lines in a Monaco editor
 * instance — gutter icons, background tints, and inline text decorations.
 *
 * Intended use: "agent modified these lines" indicators surfaced by M2 context
 * data flow. The utility is created and wired here; actual data integration is
 * deferred to M2.
 *
 * Usage:
 *   const dec = createDecorationManager(editor)
 *   const ids = dec.markLines([10, 11, 12], 'agent-modified')
 *   dec.clearLines(ids)
 *   dec.clearAll()
 */

import type * as monaco from 'monaco-editor'

// ── Decoration option presets ──────────────────────────────────────────────

/**
 * Named decoration styles available to callers. Extend this union and the
 * DECORATION_OPTIONS map when new visual treatments are needed.
 */
export type DecorationKind = 'agent-modified' | 'agent-added' | 'agent-removed' | 'highlight'

/**
 * Monaco decoration options for each named kind.
 * All styles use className hooks so actual colors are controlled via CSS —
 * this keeps the utility dark-mode-safe without hard-coding color values.
 */
const DECORATION_OPTIONS: Record<DecorationKind, monaco.editor.IModelDecorationOptions> = {
  'agent-modified': {
    isWholeLine: true,
    className: 'monaco-dec--agent-modified',
    glyphMarginClassName: 'monaco-dec-gutter--agent-modified',
    glyphMarginHoverMessage: { value: 'Modified by agent' },
    overviewRuler: {
      color: 'rgba(251,191,36,0.5)', // amber-400 @ 50%
      position: 1 // monaco.editor.OverviewRulerLane.Left
    }
  },
  'agent-added': {
    isWholeLine: true,
    className: 'monaco-dec--agent-added',
    glyphMarginClassName: 'monaco-dec-gutter--agent-added',
    glyphMarginHoverMessage: { value: 'Added by agent' },
    overviewRuler: {
      color: 'rgba(34,197,94,0.5)', // green-500 @ 50%
      position: 1
    }
  },
  'agent-removed': {
    isWholeLine: true,
    className: 'monaco-dec--agent-removed',
    glyphMarginClassName: 'monaco-dec-gutter--agent-removed',
    glyphMarginHoverMessage: { value: 'Removed by agent' },
    overviewRuler: {
      color: 'rgba(239,68,68,0.5)', // red-500 @ 50%
      position: 1
    }
  },
  highlight: {
    isWholeLine: true,
    className: 'monaco-dec--highlight',
    overviewRuler: {
      color: 'rgba(99,102,241,0.5)', // indigo-500 @ 50%
      position: 2 // monaco.editor.OverviewRulerLane.Center
    }
  }
}

// ── DecorationManager ──────────────────────────────────────────────────────

export interface DecorationManager {
  /**
   * Mark one or more 1-based line numbers with the given decoration kind.
   * Returns the decoration IDs so they can be cleared selectively.
   */
  markLines(lines: number[], kind: DecorationKind): string[]

  /**
   * Mark a range of lines (inclusive, 1-based) with the given decoration kind.
   * Returns the decoration IDs.
   */
  markRange(startLine: number, endLine: number, kind: DecorationKind): string[]

  /**
   * Remove specific decorations by their IDs (as returned by markLines/markRange).
   */
  clearLines(ids: string[]): void

  /**
   * Remove all decorations managed by this instance.
   */
  clearAll(): void

  /**
   * Dispose the manager and release all decorations.
   * Call this when the editor instance is destroyed.
   */
  dispose(): void
}

/**
 * Create a DecorationManager bound to a specific Monaco editor instance.
 *
 * @param editor - The Monaco standalone editor to decorate.
 * @returns A DecorationManager with a clear add/remove/clear API.
 */
export function createDecorationManager(
  editor: monaco.editor.IStandaloneCodeEditor
): DecorationManager {
  // Track all active decoration IDs so clearAll() can remove them without
  // callers needing to track IDs themselves.
  let activeIds: string[] = []

  function markLines(lines: number[], kind: DecorationKind): string[] {
    const model = editor.getModel()
    if (!model) return []

    const options = DECORATION_OPTIONS[kind]
    const deltaDecorations = lines.map(
      (line): monaco.editor.IModelDeltaDecoration => ({
        range: {
          startLineNumber: line,
          startColumn: 1,
          endLineNumber: line,
          endColumn: model.getLineMaxColumn(line)
        },
        options
      })
    )

    const ids = editor.deltaDecorations([], deltaDecorations)
    activeIds = [...activeIds, ...ids]
    return ids
  }

  function markRange(startLine: number, endLine: number, kind: DecorationKind): string[] {
    const lines: number[] = []
    for (let l = startLine; l <= endLine; l++) lines.push(l)
    return markLines(lines, kind)
  }

  function clearLines(ids: string[]): void {
    editor.deltaDecorations(ids, [])
    activeIds = activeIds.filter((id) => !ids.includes(id))
  }

  function clearAll(): void {
    if (activeIds.length > 0) {
      editor.deltaDecorations(activeIds, [])
      activeIds = []
    }
  }

  function dispose(): void {
    clearAll()
  }

  return { markLines, markRange, clearLines, clearAll, dispose }
}
