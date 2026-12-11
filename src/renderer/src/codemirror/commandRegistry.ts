/**
 * Editor command registry — one declaration, three consumers.
 *
 * The previous engine shipped a command registry of its own: every action had a
 * stable id, a default keybinding, and `getSupportedActions()` to enumerate
 * them, which is what the command palette introspected. CodeMirror has none of
 * that — it has bare functions and keymap arrays — so the registry we used to
 * get for free is written out here instead.
 *
 * Each entry is the single source for:
 *   1. **The keymap.** `editorCommandKeymap()` turns every entry with a
 *      `keybinding` into a `Prec.high` keymap installed by `createEditor`, so
 *      registry bindings win over `defaultKeymap`.
 *   2. **The command palette.** `useEditorCommands` registers every entry as a
 *      palette command in the `Editor` category, with its keybinding rendered
 *      as a shortcut hint. A command added here is palette-searchable for free.
 *   3. **Store dispatch.** `codeStore.runEditorCommand(id)` runs an entry
 *      against the focused view — the path menus and app-level shortcuts take.
 *
 * Bindings that duplicate a `defaultKeymap` / `searchKeymap` / `foldKeymap`
 * default are restated deliberately: the duplication is what makes the binding
 * discoverable in the palette and the settings reference, and re-declaring the
 * same key for the same command is behaviourally inert.
 *
 * `unavailable` marks an entry that resolves but cannot run — it is excluded
 * from the keymap and drawn disabled in the palette. Nothing carries it today;
 * the go-to-definition family that did was filled in by WS15-6.
 */

import { isMac } from '@shared/platform'
import { SHORTCUT_DEFAULTS, parseShortcutSegment, type ShortcutAction } from '@shared/shortcuts'
import { foldAll, foldCode, unfoldAll, unfoldCode } from '@codemirror/language'
import {
  copyLineDown,
  copyLineUp,
  indentLess,
  indentMore,
  moveLineDown,
  moveLineUp,
  toggleComment
} from '@codemirror/commands'
import {
  findNext,
  findPrevious,
  gotoLine,
  openSearchPanel,
  selectNextOccurrence,
  selectSelectionMatches
} from '@codemirror/search'
import { EditorSelection, Facet, Prec, type Extension } from '@codemirror/state'
import { EditorView, keymap, type Command, type KeyBinding } from '@codemirror/view'
import { useSettingsStore } from '@renderer/stores/settings'
import { diffActions, type DiffActions } from './diffActions'
import { goToDefinition, goToReferences, goToSymbol } from './lsp/navigation'
import { openFindOverlay, openGotoLineOverlay, readSearchQuery } from './search'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Grouping for the settings keybinding reference. Every command lands in the
 * palette's single `Editor` category regardless — this is presentation only.
 */
export type EditorCommandCategory =
  'Navigation' | 'Selection' | 'Editing' | 'Folding' | 'Formatting' | 'Diff' | 'View'

export interface EditorCommand {
  /** Stable dispatch id, e.g. `editor.toggleComment`. */
  id: string
  label: string
  category: EditorCommandCategory
  /** CodeMirror key notation (`Mod-Alt-g`). Omit for palette-only commands. */
  keybinding?: string
  /** macOS override, when the platform convention differs. */
  mac?: string
  icon?: string
  /**
   * Declared but not yet implemented — kept so menu/palette ids resolve. These
   * are excluded from the keymap and rendered as disabled in the palette.
   */
  unavailable?: boolean
  /** Returns true when the command consumed the keystroke. */
  run: (view: EditorView) => boolean
}

// ---------------------------------------------------------------------------
// Commands CodeMirror does not ship
// ---------------------------------------------------------------------------

/**
 * Add a cursor on the line above (`dir: -1`) or below (`dir: 1`), anchored to
 * the same column as the outermost existing cursor in that direction and
 * clamped to the target line's length.
 *
 * `EditorSelection.create` re-sorts and merges the ranges, remapping the main
 * index as it goes, so handing it the new cursor's pre-sort index is enough to
 * keep the caret on the range the user just created.
 */
function addCursorVertically(view: EditorView, dir: -1 | 1): boolean {
  const { state } = view
  const ranges = state.selection.ranges
  const seed = dir < 0 ? ranges[0] : ranges[ranges.length - 1]
  const line = state.doc.lineAt(seed.head)
  const targetNumber = line.number + dir
  if (targetNumber < 1 || targetNumber > state.doc.lines) return false

  const column = seed.head - line.from
  const target = state.doc.line(targetNumber)
  const pos = Math.min(target.from + column, target.to)

  view.dispatch({
    selection: EditorSelection.create([...ranges, EditorSelection.cursor(pos)], ranges.length),
    scrollIntoView: true
  })
  return true
}

const TITLE_CASE = /\S+/g

/**
 * Rewrite each selected range through `transform`. An empty range expands to
 * the word under the cursor, which is what makes the command useful without
 * selecting first; ranges that resolve to the same span (two cursors inside one
 * word) collapse to a single change, since overlapping changes are an error.
 */
function transformCase(view: EditorView, transform: (text: string) => string): boolean {
  const { state } = view
  const changes: { from: number; to: number; insert: string }[] = []
  const nextRanges: ReturnType<typeof EditorSelection.range>[] = []
  const seen = new Set<string>()

  for (const range of state.selection.ranges) {
    let { from, to } = range
    if (from === to) {
      const word = state.wordAt(from)
      if (!word) {
        nextRanges.push(range)
        continue
      }
      from = word.from
      to = word.to
    }

    nextRanges.push(EditorSelection.range(from, to))

    const key = `${from}:${to}`
    if (seen.has(key)) continue
    seen.add(key)

    const text = state.sliceDoc(from, to)
    const insert = transform(text)
    if (insert !== text) changes.push({ from, to, insert })
  }

  if (changes.length === 0) return false

  view.dispatch(
    state.update({
      changes,
      selection: EditorSelection.create(nextRanges, state.selection.mainIndex),
      userEvent: 'input.transformCase'
    })
  )
  return true
}

/**
 * Formatting is asynchronous and owned by the editing surface (CodeTab holds
 * the debounce, the in-flight guard and the write-back), so the registry only
 * carries a hook. A view without a provider — a diff pane, a preview — reports
 * the command as not handled rather than silently doing nothing.
 */
export const formatDocumentHandler = Facet.define<() => void, (() => void) | null>({
  combine: (values) => values[0] ?? null
})

function runFormatDocument(view: EditorView): boolean {
  const handler = view.state.facet(formatDocumentHandler)
  if (!handler) return false
  handler()
  return true
}

/**
 * Word wrap is a global setting rather than per-view state, so this ignores the
 * view entirely — every open editor reconfigures its wrap compartment off the
 * settings watcher in `createEditor`.
 */
function toggleWordWrap(): boolean {
  const settings = useSettingsStore()
  void settings.set('editor.wordWrap', settings.get('editor.wordWrap') === 'off' ? 'on' : 'off')
  return true
}

/**
 * Global like word wrap, and for the same reason: a language server is a
 * process shared by every open file, so switching it off from one tab has to
 * mean switching it off everywhere. Each editor's sync plugin watches the
 * setting and opens or closes its document in response.
 */
function toggleLanguageServers(): boolean {
  const settings = useSettingsStore()
  void settings.set('editor.lsp.enabled', !settings.get('editor.lsp.enabled'))
  return true
}

/**
 * Find-next / find-previous with a sane cold start. CodeMirror's own versions
 * fall back to `openSearchPanel` when there is no valid query, which under
 * `headlessSearch` would open a panel that draws nothing — so an empty query
 * opens the widget instead.
 */
function findRelative(direction: 1 | -1): (view: EditorView) => boolean {
  return (view) => {
    if (!readSearchQuery(view).valid) return openFindOverlay(false)(view)
    return direction > 0 ? findNext(view) : findPrevious(view)
  }
}

/**
 * Chunk verbs delegate to whatever diff surface published the `diffActions`
 * facet — see `diffActions.ts` for why they cannot be plain `StateCommand`s.
 * In a view without the facet (any ordinary code tab) they report the keystroke
 * as unhandled.
 */
function runDiffAction(action: keyof DiffActions): (view: EditorView) => boolean {
  return (view) => {
    const actions = view.state.facet(diffActions)
    if (!actions) return false
    const result = actions[action]()
    // `toggleLayout` returns void; treat "it ran" as handled.
    return result === undefined ? true : result
  }
}

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

export const EDITOR_COMMANDS: EditorCommand[] = [
  // ── Navigation ────────────────────────────────────────────────────────────
  {
    id: 'editor.gotoLine',
    label: 'Go to Line…',
    category: 'Navigation',
    // Not CodeMirror's own `Mod-Alt-g`: that collides with the app-level
    // `editor.goToDefinition` shortcut, whose capture-phase handler in `App.vue`
    // swallows the key before the view ever sees it. `Mod-g` is what the Go menu
    // has always advertised, and matches VS Code; `findNext` keeps F3.
    keybinding: 'Mod-g',
    icon: 'i-lucide-corner-down-right',
    run: openGotoLineOverlay
  },
  {
    id: 'editor.find',
    label: 'Find…',
    category: 'Navigation',
    keybinding: 'Mod-f',
    icon: 'i-lucide-search',
    run: openFindOverlay(false)
  },
  {
    id: 'editor.replace',
    label: 'Replace…',
    category: 'Navigation',
    keybinding: 'Mod-h',
    icon: 'i-lucide-replace',
    run: openFindOverlay(true)
  },
  {
    id: 'editor.findNext',
    label: 'Find Next',
    category: 'Navigation',
    keybinding: 'F3',
    icon: 'i-lucide-chevron-down',
    run: findRelative(1)
  },
  {
    id: 'editor.findPrevious',
    label: 'Find Previous',
    category: 'Navigation',
    keybinding: 'Shift-F3',
    icon: 'i-lucide-chevron-up',
    run: findRelative(-1)
  },
  // The three LSP verbs. Each reports the keystroke as unhandled in a view with
  // no language server behind it — a plaintext file, a diff pane — so the key
  // falls through instead of appearing to do nothing.
  //
  // Definition and references carry no `keybinding`: theirs are user-editable
  // app shortcuts (`editor.goToDefinition`, `editor.findReferences` in
  // `shared/shortcuts.ts`) dispatched from `App.vue`'s capture handler, and a
  // second binding declared here would shadow whatever the user had chosen.
  {
    id: 'editor.goToDefinition',
    label: 'Go to Definition',
    category: 'Navigation',
    icon: 'i-lucide-square-arrow-out-up-right',
    run: goToDefinition
  },
  {
    id: 'editor.goToReferences',
    label: 'Find All References',
    category: 'Navigation',
    icon: 'i-lucide-list-tree',
    run: goToReferences
  },
  {
    // The Go menu has advertised Ctrl+Shift+O for this since the menu schema
    // was written, but nothing ever bound it. This is where it becomes real.
    id: 'editor.goToSymbol',
    label: 'Go to Symbol in File…',
    category: 'Navigation',
    keybinding: 'Mod-Shift-o',
    icon: 'i-lucide-braces',
    run: goToSymbol
  },

  // ── Selection ─────────────────────────────────────────────────────────────
  {
    id: 'editor.selectNextOccurrence',
    label: 'Add Selection to Next Occurrence',
    category: 'Selection',
    keybinding: 'Mod-d',
    icon: 'i-lucide-text-cursor',
    run: selectNextOccurrence
  },
  {
    id: 'editor.selectAllOccurrences',
    label: 'Select All Occurrences',
    category: 'Selection',
    keybinding: 'Mod-Shift-l',
    icon: 'i-lucide-text-select',
    run: selectSelectionMatches
  },
  {
    id: 'editor.addCursorAbove',
    label: 'Add Cursor Above',
    category: 'Selection',
    keybinding: 'Mod-Alt-ArrowUp',
    icon: 'i-lucide-chevrons-up',
    run: (view) => addCursorVertically(view, -1)
  },
  {
    id: 'editor.addCursorBelow',
    label: 'Add Cursor Below',
    category: 'Selection',
    keybinding: 'Mod-Alt-ArrowDown',
    icon: 'i-lucide-chevrons-down',
    run: (view) => addCursorVertically(view, 1)
  },

  // ── Editing ───────────────────────────────────────────────────────────────
  {
    id: 'editor.moveLineUp',
    label: 'Move Line Up',
    category: 'Editing',
    keybinding: 'Alt-ArrowUp',
    icon: 'i-lucide-arrow-up',
    run: moveLineUp
  },
  {
    id: 'editor.moveLineDown',
    label: 'Move Line Down',
    category: 'Editing',
    keybinding: 'Alt-ArrowDown',
    icon: 'i-lucide-arrow-down',
    run: moveLineDown
  },
  {
    id: 'editor.copyLineUp',
    label: 'Copy Line Up',
    category: 'Editing',
    keybinding: 'Shift-Alt-ArrowUp',
    icon: 'i-lucide-copy-plus',
    run: copyLineUp
  },
  {
    id: 'editor.copyLineDown',
    label: 'Copy Line Down',
    category: 'Editing',
    keybinding: 'Shift-Alt-ArrowDown',
    icon: 'i-lucide-copy-plus',
    run: copyLineDown
  },
  {
    id: 'editor.toggleComment',
    label: 'Toggle Line Comment',
    category: 'Editing',
    keybinding: 'Mod-/',
    icon: 'i-lucide-message-square-code',
    run: toggleComment
  },
  {
    id: 'editor.indentMore',
    label: 'Indent Line',
    category: 'Editing',
    keybinding: 'Mod-]',
    icon: 'i-lucide-indent-increase',
    run: indentMore
  },
  {
    id: 'editor.indentLess',
    label: 'Outdent Line',
    category: 'Editing',
    keybinding: 'Mod-[',
    icon: 'i-lucide-indent-decrease',
    run: indentLess
  },
  {
    id: 'editor.transformUppercase',
    label: 'Transform to Uppercase',
    category: 'Editing',
    icon: 'i-lucide-case-upper',
    run: (view) => transformCase(view, (text) => text.toUpperCase())
  },
  {
    id: 'editor.transformLowercase',
    label: 'Transform to Lowercase',
    category: 'Editing',
    icon: 'i-lucide-case-lower',
    run: (view) => transformCase(view, (text) => text.toLowerCase())
  },
  {
    id: 'editor.transformTitleCase',
    label: 'Transform to Title Case',
    category: 'Editing',
    icon: 'i-lucide-case-sensitive',
    run: (view) =>
      transformCase(view, (text) =>
        text.replace(TITLE_CASE, (word) => word[0].toUpperCase() + word.slice(1).toLowerCase())
      )
  },

  // ── Folding ───────────────────────────────────────────────────────────────
  {
    id: 'editor.fold',
    label: 'Fold',
    category: 'Folding',
    keybinding: 'Ctrl-Shift-[',
    mac: 'Cmd-Alt-[',
    icon: 'i-lucide-chevron-right',
    run: foldCode
  },
  {
    id: 'editor.unfold',
    label: 'Unfold',
    category: 'Folding',
    keybinding: 'Ctrl-Shift-]',
    mac: 'Cmd-Alt-]',
    icon: 'i-lucide-chevron-down',
    run: unfoldCode
  },
  {
    id: 'editor.foldAll',
    label: 'Fold All',
    category: 'Folding',
    keybinding: 'Ctrl-Alt-[',
    icon: 'i-lucide-fold-vertical',
    run: foldAll
  },
  {
    id: 'editor.unfoldAll',
    label: 'Unfold All',
    category: 'Folding',
    keybinding: 'Ctrl-Alt-]',
    icon: 'i-lucide-unfold-vertical',
    run: unfoldAll
  },

  // ── Formatting ────────────────────────────────────────────────────────────
  {
    id: 'editor.formatDocument',
    label: 'Format Document',
    category: 'Formatting',
    keybinding: 'Shift-Alt-f',
    icon: 'i-lucide-wand-sparkles',
    run: runFormatDocument
  },

  // ── Diff ──────────────────────────────────────────────────────────────────
  // F7 / Shift-F7 match VS Code's "next/previous difference". The chunk verbs
  // get no binding on purpose: there is no cross-editor convention to borrow,
  // and inventing a chord here would collide with something a user already has.
  {
    id: 'editor.nextChange',
    label: 'Next Change',
    category: 'Diff',
    keybinding: 'F7',
    icon: 'i-lucide-chevron-down',
    run: runDiffAction('goToNext')
  },
  {
    id: 'editor.previousChange',
    label: 'Previous Change',
    category: 'Diff',
    keybinding: 'Shift-F7',
    icon: 'i-lucide-chevron-up',
    run: runDiffAction('goToPrev')
  },
  {
    id: 'editor.acceptChange',
    label: 'Accept Change',
    category: 'Diff',
    icon: 'i-lucide-check',
    run: runDiffAction('accept')
  },
  {
    id: 'editor.revertChange',
    label: 'Revert Change',
    category: 'Diff',
    icon: 'i-lucide-undo-2',
    run: runDiffAction('revert')
  },
  {
    id: 'editor.acceptAllChanges',
    label: 'Accept All Changes',
    category: 'Diff',
    icon: 'i-lucide-check-check',
    run: runDiffAction('acceptAll')
  },
  {
    id: 'editor.revertAllChanges',
    label: 'Revert All Changes',
    category: 'Diff',
    icon: 'i-lucide-rotate-ccw',
    run: runDiffAction('revertAll')
  },
  {
    id: 'editor.toggleDiffLayout',
    label: 'Toggle Diff Layout (Inline / Side-by-Side)',
    category: 'Diff',
    icon: 'i-lucide-columns-2',
    run: runDiffAction('toggleLayout')
  },

  // ── View ──────────────────────────────────────────────────────────────────
  {
    id: 'editor.toggleWordWrap',
    label: 'Toggle Word Wrap',
    category: 'View',
    keybinding: 'Alt-z',
    icon: 'i-lucide-wrap-text',
    run: toggleWordWrap
  },
  {
    // No binding: this is a "something is wrong, turn it off" escape hatch
    // rather than a daily verb, and it deserves the deliberation of the palette.
    id: 'editor.toggleLanguageServer',
    label: 'Toggle Language Servers',
    category: 'View',
    icon: 'i-lucide-server-cog',
    run: toggleLanguageServers
  }
]

const COMMANDS_BY_ID = new Map(EDITOR_COMMANDS.map((command) => [command.id, command]))

export function getEditorCommand(id: string): EditorCommand | undefined {
  return COMMANDS_BY_ID.get(id)
}

/** Run a registered command against `view`. False when unknown or not handled. */
export function runEditorCommandOn(view: EditorView, id: string): boolean {
  const command = COMMANDS_BY_ID.get(id)
  if (!command) {
    console.warn('[editor] unknown command:', id)
    return false
  }
  return command.run(view)
}

// ---------------------------------------------------------------------------
// Consumer 1 — the keymap (override-aware via SHORTCUT_DEFAULTS + settings)
// ---------------------------------------------------------------------------

/**
 * Editor commands dispatched by `useAppShortcuts` (capture phase) rather than
 * by CodeMirror's own keymap. Excluded from `editorKeyBindings()` so a single
 * dispatcher owns each shortcut.
 */
const APP_DISPATCHED_EDITOR_COMMANDS = new Set<string>([
  'editor.goToDefinition',
  'editor.goToReferences'
])

/**
 * Stock CodeMirror command handlers already owned by `EDITOR_COMMANDS` (plus
 * the stock `@codemirror/search` handlers our custom overlays wrap). Filtering
 * these out of `defaultKeymap` / `searchKeymap` / `foldKeymap` ensures that
 * rebinding or unbinding an editor shortcut genuinely frees the old key.
 */
const MANAGED_STOCK_RUNNERS = new Set<Command>([
  ...EDITOR_COMMANDS.map((command) => command.run),
  openSearchPanel,
  findNext,
  findPrevious,
  gotoLine
])

/** Drop stock CodeMirror bindings whose handler is owned by `EDITOR_COMMANDS`. */
export function filterUnmanagedStockKeymap(bindings: readonly KeyBinding[]): KeyBinding[] {
  return bindings.filter((binding) => !binding.run || !MANAGED_STOCK_RUNNERS.has(binding.run))
}

const CM_KEY_NAMES: Record<string, string> = {
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  backspace: 'Backspace',
  delete: 'Delete',
  enter: 'Enter',
  return: 'Enter',
  escape: 'Escape',
  esc: 'Escape',
  tab: 'Tab',
  space: 'Space',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  home: 'Home',
  end: 'End',
  insert: 'Insert'
}

/**
 * Kleron underscore shortcut grammar (`ctrl_shift_o`, `raw_ctrl_alt_[`,
 * `ctrl_k ctrl_f`) → CodeMirror key notation (`Mod-Shift-o`, `Ctrl-Alt-[`,
 * `Mod-k Mod-f`). Returns `undefined` when empty or unparseable.
 */
export function bindingToCmKey(binding: string): string | undefined {
  const trimmed = binding.trim()
  if (!trimmed) return undefined
  const segments = trimmed.split(/\s+/).map((segment) => {
    const parsed = parseShortcutSegment(segment)
    if (!parsed) return ''
    const parts: string[] = []
    if (parsed.mods.has('ctrl')) parts.push('Mod')
    if (parsed.mods.has('raw_ctrl')) parts.push('Ctrl')
    if (parsed.mods.has('alt')) parts.push('Alt')
    if (parsed.mods.has('shift')) parts.push('Shift')
    const k = parsed.key
    const keyPart = CM_KEY_NAMES[k] ?? (/^f\d{1,2}$/.test(k) ? k.toUpperCase() : k)
    parts.push(keyPart)
    return parts.join('-')
  })
  if (segments.some((s) => !s)) return undefined
  return segments.join(' ')
}

/** Stable cache key for only the `editor.*` entries in `settings.shortcuts`. */
export function editorShortcutOverridesKey(overrides: Record<string, string>): string {
  return Object.entries(overrides)
    .filter(([action]) => action.startsWith('editor.'))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([action, binding]) => `${action}=${binding}`)
    .join('\n')
}

/**
 * `Prec.high` so registry bindings resolve before `defaultKeymap`, which is
 * what lets an entry here override a CodeMirror default rather than merely
 * restate it. Behaviour bound by `settingsExtensions` sits at `Prec.highest`
 * and still wins — Tab handling stays the user's setting, not ours.
 */
export function editorCommandKeymap(overrides?: Record<string, string>): Extension {
  return Prec.high(keymap.of(editorKeyBindings(overrides)))
}

/** The `KeyBinding[]` behind `editorCommandKeymap`, resolved against optional user overrides. */
export function editorKeyBindings(overrides?: Record<string, string>): KeyBinding[] {
  return EDITOR_COMMANDS.flatMap((command): KeyBinding[] => {
    if (command.unavailable || APP_DISPATCHED_EDITOR_COMMANDS.has(command.id)) return []
    const action = command.id as ShortcutAction
    const hasOverride = overrides != null && Object.prototype.hasOwnProperty.call(overrides, action)
    if (hasOverride) {
      const cmKey = bindingToCmKey(overrides[action])
      return cmKey ? [{ key: cmKey, run: command.run }] : []
    }
    const def = SHORTCUT_DEFAULTS[action]
    if (!def) {
      return command.keybinding
        ? [{ key: command.keybinding, mac: command.mac, run: command.run }]
        : []
    }
    const cmDefault = bindingToCmKey(def.default)
    const cmMac = def.mac ? bindingToCmKey(def.mac) : undefined
    if (!cmDefault && !cmMac) return []
    return [{ key: cmDefault ?? cmMac, ...(cmMac ? { mac: cmMac } : {}), run: command.run }]
  })
}

// ---------------------------------------------------------------------------
// Consumer 2 — display
// ---------------------------------------------------------------------------

/**
 * CodeMirror key notation → the app's underscore binding format, so editor
 * keybindings render through the same `UKbd` path as user-configurable ones.
 * `Mod` becomes `meta`, which Nuxt UI already draws as ⌘ on macOS and Ctrl
 * elsewhere.
 */
const KEY_TOKENS: Record<string, string> = {
  mod: 'meta',
  cmd: 'meta',
  ctrl: 'ctrl',
  alt: 'alt',
  shift: 'shift',
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  escape: 'esc'
}

export function cmKeyToBinding(key: string): string {
  return key
    .split('-')
    .map((part) => KEY_TOKENS[part.toLowerCase()] ?? part.toLowerCase())
    .join('_')
}

/** Platform-correct binding for `command`, in the app's underscore format. */
export function editorCommandBinding(command: EditorCommand): string | undefined {
  const key = (isMac() && command.mac) || command.keybinding
  return key ? cmKeyToBinding(key) : undefined
}
