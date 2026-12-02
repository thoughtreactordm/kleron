import { EditorView } from '@codemirror/view'
import { bindEditorVerbs } from '@renderer/stores/code'
import { runEditorCommandOn } from './commandRegistry'

/**
 * Resolve a 1-based line / 1-based column into a document offset, clamped to
 * the document. Reveal callers come from git blame, stack traces and the
 * preview picker, so out-of-range positions are routine rather than a bug.
 */
function offsetAt(view: EditorView, line: number, column: number): number {
  const doc = view.state.doc
  const target = doc.line(Math.min(Math.max(line, 1), doc.lines))
  return Math.min(target.from + Math.max(column - 1, 0), target.to)
}

function revealPosition(view: EditorView, line: number, column: number): void {
  const pos = offsetAt(view, line, column)
  view.dispatch({
    selection: { anchor: pos },
    effects: EditorView.scrollIntoView(pos, { y: 'center' })
  })
  view.focus()
}

// Imported by the `codemirror` barrel, which every editor and diff tab loads:
// the code store gets its verbs the moment CodeMirror is on the page, and stays
// out of the boot chunk until then.
bindEditorVerbs({ reveal: revealPosition, run: runEditorCommandOn })
