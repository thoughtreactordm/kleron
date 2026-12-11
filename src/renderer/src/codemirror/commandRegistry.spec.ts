import { describe, expect, it } from 'vitest'
import { defaultKeymap, historyKeymap } from '@codemirror/commands'
import { foldKeymap } from '@codemirror/language'
import { searchKeymap } from '@codemirror/search'
import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import {
  EDITOR_COMMANDS,
  bindingToCmKey,
  cmKeyToBinding,
  editorKeyBindings,
  editorShortcutOverridesKey,
  filterUnmanagedStockKeymap,
  getEditorCommand,
  runEditorCommandOn
} from './commandRegistry'

/**
 * A view stand-in: the commands under test read `state` and push transactions
 * through `dispatch`, which is all a headless assertion needs. The real
 * `EditorView` wants a DOM, and this suite runs in node.
 */
function fakeView(doc: string, selection?: EditorSelection | SelectionRange): { view: EditorView } {
  // `allowMultipleSelections` mirrors `createEditor` — without it every
  // transaction collapses back to one range and the multi-cursor commands look
  // like no-ops.
  let state = EditorState.create({
    doc,
    selection,
    extensions: EditorState.allowMultipleSelections.of(true)
  })
  const view = {
    get state() {
      return state
    },
    dispatch(spec: Parameters<EditorState['update']>[0]) {
      state = (spec as { state?: EditorState }).state ?? state.update(spec).state
    }
  }
  return { view: view as unknown as EditorView }
}

function currentState(view: EditorView): EditorState {
  return view.state
}

describe('registry integrity', () => {
  it('has unique ids', () => {
    const ids = EDITOR_COMMANDS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('namespaces every id under editor.', () => {
    for (const command of EDITOR_COMMANDS) expect(command.id.startsWith('editor.')).toBe(true)
  })

  it('binds each key to exactly one command', () => {
    const keys = EDITOR_COMMANDS.filter((c) => c.keybinding).map((c) => c.keybinding)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('resolves commands by id and reports unknown ones', () => {
    expect(getEditorCommand('editor.toggleComment')?.label).toBe('Toggle Line Comment')
    expect(getEditorCommand('editor.nope')).toBeUndefined()
    expect(runEditorCommandOn(fakeView('x').view, 'editor.nope')).toBe(false)
  })
})

describe('editorKeyBindings', () => {
  it('emits one binding per bound, available command from SHORTCUT_DEFAULTS', () => {
    const bindings = editorKeyBindings()
    const expected = EDITOR_COMMANDS.filter((c) => c.keybinding && !c.unavailable)
    expect(bindings).toHaveLength(expected.length)
  })

  it('leaves unimplemented commands out of the keymap', () => {
    const keys = editorKeyBindings().map((b) => b.key)
    for (const command of EDITOR_COMMANDS.filter((c) => c.unavailable)) {
      expect(keys).not.toContain(command.keybinding)
    }
  })

  it('carries macOS overrides through from SHORTCUT_DEFAULTS', () => {
    const fold = editorKeyBindings().find((b) => b.run === getEditorCommand('editor.fold')?.run)
    expect(fold?.key).toBe('Mod-Shift-[')
    expect(fold?.mac).toBe('Mod-Alt-[')

    const foldAll = editorKeyBindings().find(
      (b) => b.run === getEditorCommand('editor.foldAll')?.run
    )
    expect(foldAll?.key).toBe('Mod-Alt-[')
    expect(foldAll?.mac).toBe('Ctrl-Alt-[')
  })

  it('applies user overrides, unbinds empty overrides, and binds previously unbound commands', () => {
    const toggleCommentRun = getEditorCommand('editor.toggleComment')!.run
    const uppercaseRun = getEditorCommand('editor.transformUppercase')!.run
    const findRun = getEditorCommand('editor.find')!.run

    const bindings = editorKeyBindings({
      'editor.toggleComment': 'ctrl_shift_/',
      'editor.find': '',
      'editor.transformUppercase': 'ctrl_k ctrl_u'
    })

    const commentBinding = bindings.find((b) => b.run === toggleCommentRun)
    expect(commentBinding?.key).toBe('Mod-Shift-/')
    expect(commentBinding?.mac).toBeUndefined()

    expect(bindings.find((b) => b.run === findRun)).toBeUndefined()

    const upperBinding = bindings.find((b) => b.run === uppercaseRun)
    expect(upperBinding?.key).toBe('Mod-k Mod-u')
  })
})

describe('bindingToCmKey', () => {
  it('converts underscore grammar, raw_ctrl, punctuation, special keys, and chords', () => {
    expect(bindingToCmKey('ctrl_shift_o')).toBe('Mod-Shift-o')
    expect(bindingToCmKey('raw_ctrl_alt_[')).toBe('Ctrl-Alt-[')
    expect(bindingToCmKey('alt_shift_arrowup')).toBe('Alt-Shift-ArrowUp')
    expect(bindingToCmKey('ctrl_-')).toBe('Mod--')
    expect(bindingToCmKey('ctrl_space')).toBe('Mod-Space')
    expect(bindingToCmKey('ctrl_k ctrl_u')).toBe('Mod-k Mod-u')
    expect(bindingToCmKey('f3')).toBe('F3')
    expect(bindingToCmKey('')).toBeUndefined()
  })
})

describe('filterUnmanagedStockKeymap & editorShortcutOverridesKey', () => {
  it('strips stock bindings owned by EDITOR_COMMANDS while keeping unmanaged editing keys', () => {
    const stock = [...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap]
    const filtered = filterUnmanagedStockKeymap(stock)
    expect(filtered.length).toBeLessThan(stock.length)
    // Managed: toggleComment (Mod-/) and foldCode are owned by EDITOR_COMMANDS
    expect(filtered.some((b) => b.run === getEditorCommand('editor.toggleComment')!.run)).toBe(
      false
    )
    expect(filtered.some((b) => b.run === getEditorCommand('editor.fold')!.run)).toBe(false)
    // Unmanaged: history undo/redo stay intact
    expect(filtered.some((b) => b.key === 'Mod-z')).toBe(true)
  })

  it('keys editor override changes independently of non-editor shortcuts', () => {
    const a = editorShortcutOverridesKey({ 'git.pull': 'ctrl_alt_u', 'editor.find': 'ctrl_k' })
    const b = editorShortcutOverridesKey({ 'git.pull': 'ctrl_alt_z', 'editor.find': 'ctrl_k' })
    const c = editorShortcutOverridesKey({ 'git.pull': 'ctrl_alt_z', 'editor.find': 'ctrl_j' })
    expect(a).toBe(b)
    expect(b).not.toBe(c)
  })
})

describe('cmKeyToBinding', () => {
  it('maps Mod to meta so the platform renders it', () => {
    expect(cmKeyToBinding('Mod-Alt-g')).toBe('meta_alt_g')
    expect(cmKeyToBinding('Cmd-Alt-[')).toBe('meta_alt_[')
  })

  it('lowercases plain modifiers and keys', () => {
    expect(cmKeyToBinding('Shift-Alt-f')).toBe('shift_alt_f')
    expect(cmKeyToBinding('Ctrl-Alt-]')).toBe('ctrl_alt_]')
  })

  it('symbolises arrow keys', () => {
    expect(cmKeyToBinding('Alt-ArrowUp')).toBe('alt_↑')
    expect(cmKeyToBinding('Mod-Alt-ArrowDown')).toBe('meta_alt_↓')
  })
})

describe('add cursor above/below', () => {
  it('adds a cursor on the line below at the same column', () => {
    const { view } = fakeView('alpha\nbravo\ncharlie', EditorSelection.cursor(2))
    expect(runEditorCommandOn(view, 'editor.addCursorBelow')).toBe(true)

    const selection = currentState(view).selection
    expect(selection.ranges.map((r) => r.head)).toEqual([2, 8])
    // The new cursor is the main one, so typing continues from there.
    expect(selection.main.head).toBe(8)
  })

  it('clamps to the end of a shorter target line', () => {
    const { view } = fakeView('alpha\nab', EditorSelection.cursor(5))
    expect(runEditorCommandOn(view, 'editor.addCursorBelow')).toBe(true)
    expect(currentState(view).selection.ranges.map((r) => r.head)).toEqual([5, 8])
  })

  it('declines at the document edges', () => {
    const { view: top } = fakeView('alpha\nbravo', EditorSelection.cursor(0))
    expect(runEditorCommandOn(top, 'editor.addCursorAbove')).toBe(false)

    const { view: bottom } = fakeView('alpha\nbravo', EditorSelection.cursor(8))
    expect(runEditorCommandOn(bottom, 'editor.addCursorBelow')).toBe(false)
  })

  it('grows upward from the topmost cursor', () => {
    const { view } = fakeView(
      'one\ntwo\nsix',
      EditorSelection.create([EditorSelection.cursor(5), EditorSelection.cursor(9)], 1)
    )
    expect(runEditorCommandOn(view, 'editor.addCursorAbove')).toBe(true)
    expect(currentState(view).selection.ranges.map((r) => r.head)).toEqual([1, 5, 9])
  })
})

describe('transform case', () => {
  it('transforms the selected range', () => {
    const { view } = fakeView('hello world', EditorSelection.range(0, 5))
    expect(runEditorCommandOn(view, 'editor.transformUppercase')).toBe(true)
    expect(currentState(view).doc.toString()).toBe('HELLO world')
  })

  it('expands an empty selection to the word under the cursor', () => {
    const { view } = fakeView('hello world', EditorSelection.cursor(8))
    expect(runEditorCommandOn(view, 'editor.transformUppercase')).toBe(true)
    expect(currentState(view).doc.toString()).toBe('hello WORLD')
    // The transformed word ends up selected, so a second run is visible.
    expect(currentState(view).selection.main).toMatchObject({ from: 6, to: 11 })
  })

  it('collapses two cursors inside one word into a single change', () => {
    const { view } = fakeView(
      'hello world',
      EditorSelection.create([EditorSelection.cursor(7), EditorSelection.cursor(9)], 0)
    )
    expect(runEditorCommandOn(view, 'editor.transformUppercase')).toBe(true)
    expect(currentState(view).doc.toString()).toBe('hello WORLD')
  })

  it('title-cases each word and normalises the rest', () => {
    const { view } = fakeView('hELLO bIG world', EditorSelection.range(0, 15))
    expect(runEditorCommandOn(view, 'editor.transformTitleCase')).toBe(true)
    expect(currentState(view).doc.toString()).toBe('Hello Big World')
  })

  it('is a no-op when nothing would change', () => {
    const { view } = fakeView('HELLO', EditorSelection.range(0, 5))
    expect(runEditorCommandOn(view, 'editor.transformUppercase')).toBe(false)
  })

  it('declines when the cursor sits outside any word', () => {
    const { view } = fakeView('   ', EditorSelection.cursor(1))
    expect(runEditorCommandOn(view, 'editor.transformLowercase')).toBe(false)
  })
})

describe('format document', () => {
  it('reports unhandled when the view provides no format hook', () => {
    const { view } = fakeView('const a=1')
    expect(runEditorCommandOn(view, 'editor.formatDocument')).toBe(false)
  })
})
