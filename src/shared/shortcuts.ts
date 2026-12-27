// ---------------------------------------------------------------------------
// Shared Shortcut Registry — single source of truth for all action bindings
// ---------------------------------------------------------------------------

import { currentPlatform } from './platform'

/** Union of all registered shortcut action IDs. */
export type ShortcutAction =
  | 'terminal.toggle'
  | 'terminal.newPanel'
  | 'checks.toggle'
  | 'fileExplorer.toggle'
  | 'fileExplorer.toggleAlt'
  | 'explorer.toggleIgnoredFiles'
  | 'explorer.rename'
  | 'explorer.delete'
  | 'explorer.newFile'
  | 'explorer.newFolder'
  | 'explorer.collapseAll'
  | 'explorer.refresh'
  | 'explorer.findInFiles'
  | 'explorer.revealActive'
  | 'projectPicker.open'
  | 'workspace.addFolder'
  | 'agents.toggle'
  | 'git.toggle'
  | 'history.toggle'
  | 'prose.toggle'
  | 'prose.toggleSource'
  | 'prose.search'
  | 'prose.moveBlockUp'
  | 'prose.moveBlockDown'
  | 'editor.toggle'
  | 'editor.goToDefinition'
  | 'editor.findReferences'
  | 'editor.gotoLine'
  | 'editor.find'
  | 'editor.replace'
  | 'editor.findNext'
  | 'editor.findPrevious'
  | 'editor.goToSymbol'
  | 'editor.selectNextOccurrence'
  | 'editor.selectAllOccurrences'
  | 'editor.addCursorAbove'
  | 'editor.addCursorBelow'
  | 'editor.moveLineUp'
  | 'editor.moveLineDown'
  | 'editor.copyLineUp'
  | 'editor.copyLineDown'
  | 'editor.toggleComment'
  | 'editor.indentMore'
  | 'editor.indentLess'
  | 'editor.transformUppercase'
  | 'editor.transformLowercase'
  | 'editor.transformTitleCase'
  | 'editor.fold'
  | 'editor.unfold'
  | 'editor.foldAll'
  | 'editor.unfoldAll'
  | 'editor.formatDocument'
  | 'editor.nextChange'
  | 'editor.previousChange'
  | 'editor.acceptChange'
  | 'editor.revertChange'
  | 'editor.acceptAllChanges'
  | 'editor.revertAllChanges'
  | 'editor.toggleDiffLayout'
  | 'editor.toggleWordWrap'
  | 'editor.toggleLanguageServer'
  | 'editor.openScopeDeck'
  | 'preview.toggle'
  | 'insights.toggle'
  | 'panel.nextTab'
  | 'panel.previousTab'
  | 'panel.nextGroup'
  | 'panel.previousGroup'
  | 'panel.addToGroup'
  | 'project.open'
  | 'project.openAlt'
  | 'settings.toggle'
  | 'settings.openMcp'
  | 'bugReport.open'
  | 'appearance.toggleColorMode'
  | 'appearance.noctaliaSettings'
  | 'widgets.install'
  | 'widgets.reload'
  | 'widgets.openFolder'
  | 'widgets.toggleDevMode'
  | 'widgets.restartBackend'
  | 'commandPalette.toggle'
  | 'commandPalette.fileSearch'
  | 'commandPalette.terminalRun'
  | 'commandPalette.chatRun'
  | 'commandPalette.f1'
  | 'contextCards.clearAll'
  | 'contextCards.pinSelection'
  | 'preview.reload'
  | 'preview.togglePicker'
  | 'preview.toggleCapture'
  | 'preview.zoomIn'
  | 'preview.zoomOut'
  | 'preview.zoomReset'
  | 'browser.newTab'
  | 'browser.closeTab'
  | 'browser.toggleAnnotateMode'
  | 'preset.orchestration'
  | 'preset.minimal'
  | 'preset.writing'
  | 'preset.designer'
  | 'preset.agentic'
  | 'preset.reset'
  | 'layout.toggleMode'
  | 'chat.permission.allow'
  | 'chat.permission.allowAlways'
  | 'chat.permission.deny'
  | 'chat.permissionMode.cycle'
  | 'chat.agent.select'
  | 'chat.attach'
  | 'chat.spinOff'
  | 'chat.effort.increase'
  | 'chat.effort.decrease'
  | 'chat.fafo.toggle'
  | 'chat.speech.speakMessage'
  | 'chat.speech.stop'
  | 'chat.speech.dictate'
  | 'chat.queue.pushNext'
  | 'chat.stopTurn'
  | 'chat.stopDelegates'
  | 'chat.runDelegatesAgain'
  | 'chat.continueTurn'
  | 'chat.rolodex.next'
  | 'chat.rolodex.previous'
  | 'git.pull'
  | 'git.push'
  | 'git.fetch'
  | 'git.commit'
  | 'git.createBranch'
  | 'git.checkoutBranch'
  | 'git.merge'
  | 'git.rebase'
  | 'git.stash'
  | 'git.stashPop'
  | 'git.discardAll'
  | 'kanban.newCard'
  | 'kanban.filter'
  | 'kanban.openScopeDeck'
  | 'kanban.toggleViewMode'
  | 'kanban.toggleGroupByWorkstream'
  | 'kanban.toggleInspectorMode'
  | 'kanban.prevCard'
  | 'kanban.nextCard'
  | 'kanban.manageWorkstreams'
  | 'kanban.moveCardUp'
  | 'kanban.moveCardDown'
  | 'kanban.moveCardLeft'
  | 'kanban.moveCardRight'
  | 'kanban.renameCard'
  | 'checks.run'
  | 'wiki.back'
  | 'wiki.forward'
  | 'wiki.openScopeDeck'
  | 'artifacts.openLatest'
  | 'artifacts.refine'
  | 'artifacts.openScopeDeck'
  | 'media.openScopeDeck'
  | 'spaces.goToHub'
  | 'spaces.backToLast'
  | 'spaces.toggleStrip'
  | 'spaces.suspendSpace'
  | 'spaces.closeSpace'

/** Platform-aware default binding for a single action (single binding per platform). */
export interface PlatformShortcutDefault {
  /** Linux / Windows default (uses `'ctrl'` as the primary modifier). */
  default: string
  /** macOS override when `'ctrl'` → Cmd collides with macOS or fails on compact/Magic Keyboards. */
  mac?: string
}

/**
 * Scope where a shortcut is active. Two actions only conflict when they share
 * the same scope and normalized binding.
 */
export type ShortcutScope =
  'global' | 'explorer' | 'editor' | 'prose' | 'chat' | 'kanban' | 'wiki' | 'artifacts' | 'media'

export const SHORTCUT_SCOPE_LABELS: Record<ShortcutScope, string> = {
  global: 'Global',
  explorer: 'Explorer',
  editor: 'Editor',
  prose: 'Prose',
  chat: 'Chat',
  kanban: 'Kanban',
  wiki: 'Wiki',
  artifacts: 'Artifacts',
  media: 'Media'
}

/**
 * Panel- or surface-scoped actions. Anything omitted here is `'global'`.
 * Keep in sync with panel-level keydown dispatchers (verified by CI test).
 */
export const SHORTCUT_SCOPES: Partial<Record<ShortcutAction, ShortcutScope>> = {
  'explorer.rename': 'explorer',
  'explorer.delete': 'explorer',
  'editor.goToDefinition': 'editor',
  'editor.findReferences': 'editor',
  'editor.gotoLine': 'editor',
  'editor.find': 'editor',
  'editor.replace': 'editor',
  'editor.findNext': 'editor',
  'editor.findPrevious': 'editor',
  'editor.goToSymbol': 'editor',
  'editor.selectNextOccurrence': 'editor',
  'editor.selectAllOccurrences': 'editor',
  'editor.addCursorAbove': 'editor',
  'editor.addCursorBelow': 'editor',
  'editor.moveLineUp': 'editor',
  'editor.moveLineDown': 'editor',
  'editor.copyLineUp': 'editor',
  'editor.copyLineDown': 'editor',
  'editor.toggleComment': 'editor',
  'editor.indentMore': 'editor',
  'editor.indentLess': 'editor',
  'editor.transformUppercase': 'editor',
  'editor.transformLowercase': 'editor',
  'editor.transformTitleCase': 'editor',
  'editor.fold': 'editor',
  'editor.unfold': 'editor',
  'editor.foldAll': 'editor',
  'editor.unfoldAll': 'editor',
  'editor.formatDocument': 'editor',
  'editor.nextChange': 'editor',
  'editor.previousChange': 'editor',
  'editor.acceptChange': 'editor',
  'editor.revertChange': 'editor',
  'editor.acceptAllChanges': 'editor',
  'editor.revertAllChanges': 'editor',
  'editor.toggleDiffLayout': 'editor',
  'editor.toggleWordWrap': 'editor',
  'editor.toggleLanguageServer': 'editor',
  'prose.toggleSource': 'prose',
  'prose.search': 'prose',
  'prose.moveBlockUp': 'prose',
  'prose.moveBlockDown': 'prose',
  'chat.stopTurn': 'chat',
  'chat.rolodex.next': 'chat',
  'chat.rolodex.previous': 'chat',
  'kanban.openScopeDeck': 'kanban',
  'kanban.toggleInspectorMode': 'kanban',
  'kanban.prevCard': 'kanban',
  'kanban.nextCard': 'kanban',
  'kanban.moveCardUp': 'kanban',
  'kanban.moveCardDown': 'kanban',
  'kanban.moveCardLeft': 'kanban',
  'kanban.moveCardRight': 'kanban',
  'kanban.renameCard': 'kanban',
  'wiki.back': 'wiki',
  'wiki.forward': 'wiki',
  'artifacts.openScopeDeck': 'artifacts',
  'media.openScopeDeck': 'media'
}

export function getShortcutScope(action: ShortcutAction): ShortcutScope {
  return SHORTCUT_SCOPES[action] ?? 'global'
}

/**
 * Default key bindings in underscore-separated grammar (`ctrl`, `raw_ctrl`,
 * `alt`, `shift`, plus a trailing key; space-separated for 2-key chords).
 *
 * `'ctrl'` is the platform's primary modifier (`Cmd` on macOS, `Ctrl` on
 * Windows/Linux). `'raw_ctrl'` explicitly targets physical `Control` on macOS
 * (and `Ctrl` elsewhere) for chords like `Control+\`` where `Cmd+\`` is
 * reserved by macOS.
 *
 * User overrides live in `settings.shortcuts` using the same format.
 * An empty string override means the shortcut is explicitly unbound.
 */
export const SHORTCUT_DEFAULTS: Record<ShortcutAction, PlatformShortcutDefault> = {
  // On macOS, Cmd+` switches OS windows; match VS Code with physical Control+`.
  'terminal.toggle': { default: 'ctrl_`', mac: 'raw_ctrl_`' },
  'terminal.newPanel': { default: 'ctrl_k ctrl_t' },
  'checks.toggle': { default: 'ctrl_shift_y' },
  'fileExplorer.toggle': { default: 'ctrl_b' },
  'fileExplorer.toggleAlt': { default: 'ctrl_shift_e' },
  'explorer.toggleIgnoredFiles': { default: 'ctrl_k ctrl_i' },
  // Panel-scoped: only while focus is in the Explorer tree (WS29-7).
  // macOS Magic Keyboard lacks dedicated F2 / forward-Delete without Fn.
  'explorer.rename': { default: 'f2', mac: 'ctrl_shift_r' },
  'explorer.delete': { default: 'delete', mac: 'ctrl_backspace' },
  // Root commands (WS29-6) — bindable, unbound by default.
  'explorer.newFile': { default: '' },
  'explorer.newFolder': { default: '' },
  'explorer.collapseAll': { default: '' },
  'explorer.refresh': { default: '' },
  // Find in Files (WS29-12). Shares Ctrl+Shift+F with prose.search: a Prose doc
  // with focus keeps it for the navigator search, everywhere else opens this.
  'explorer.findInFiles': { default: 'ctrl_shift_f' },
  'explorer.revealActive': { default: '' },
  'projectPicker.open': { default: 'ctrl_k ctrl_w' },
  'workspace.addFolder': { default: 'ctrl_k ctrl_a' },
  'agents.toggle': { default: 'ctrl_shift_t' },
  'git.toggle': { default: 'ctrl_shift_g' },
  'history.toggle': { default: 'ctrl_shift_h' },
  'prose.toggle': { default: 'ctrl_shift_m' },
  // Panel-scoped (ProsePanel). Ctrl+E is TipTap's inline code.
  'prose.toggleSource': { default: 'ctrl_alt_s' },
  // Panel-scoped too: the navigator's search across pins.
  'prose.search': { default: 'ctrl_shift_f' },
  // Panel-scoped: move the caret's block in a WYSIWYG doc. Alt+←/→ are the
  // Wiki's back/forward; nothing else binds Alt+↑/↓.
  'prose.moveBlockUp': { default: 'alt_arrowup' },
  'prose.moveBlockDown': { default: 'alt_arrowdown' },
  'editor.toggle': { default: 'ctrl_shift_d' },
  // Code navigation — F12 / Shift+F12 are reserved by the DevTools toggle
  // (WindowManager), so these default to conflict-free combos instead.
  'editor.goToDefinition': { default: 'ctrl_alt_g' },
  'editor.findReferences': { default: 'ctrl_alt_shift_g' },
  // CodeMirror editor commands — active while an editor view has focus,
  // reconfigured live via `keymapCompartment` in `createEditor.ts`.
  'editor.gotoLine': { default: 'ctrl_g' },
  'editor.find': { default: 'ctrl_f' },
  'editor.replace': { default: 'ctrl_h' },
  'editor.findNext': { default: 'f3', mac: 'ctrl_alt_n' },
  'editor.findPrevious': { default: 'shift_f3', mac: 'ctrl_alt_shift_n' },
  'editor.goToSymbol': { default: 'ctrl_shift_o' },
  'editor.selectNextOccurrence': { default: 'ctrl_d' },
  'editor.selectAllOccurrences': { default: 'ctrl_shift_l' },
  'editor.addCursorAbove': { default: 'ctrl_alt_arrowup' },
  'editor.addCursorBelow': { default: 'ctrl_alt_arrowdown' },
  'editor.moveLineUp': { default: 'alt_arrowup' },
  'editor.moveLineDown': { default: 'alt_arrowdown' },
  'editor.copyLineUp': { default: 'alt_shift_arrowup' },
  'editor.copyLineDown': { default: 'alt_shift_arrowdown' },
  'editor.toggleComment': { default: 'ctrl_/' },
  'editor.indentMore': { default: 'ctrl_]' },
  'editor.indentLess': { default: 'ctrl_[' },
  'editor.transformUppercase': { default: '' },
  'editor.transformLowercase': { default: '' },
  'editor.transformTitleCase': { default: '' },
  'editor.fold': { default: 'ctrl_shift_[', mac: 'ctrl_alt_[' },
  'editor.unfold': { default: 'ctrl_shift_]', mac: 'ctrl_alt_]' },
  'editor.foldAll': { default: 'ctrl_alt_[', mac: 'raw_ctrl_alt_[' },
  'editor.unfoldAll': { default: 'ctrl_alt_]', mac: 'raw_ctrl_alt_]' },
  'editor.formatDocument': { default: 'alt_shift_f' },
  'editor.nextChange': { default: 'f7', mac: 'alt_shift_]' },
  'editor.previousChange': { default: 'shift_f7', mac: 'alt_shift_[' },
  'editor.acceptChange': { default: '' },
  'editor.revertChange': { default: '' },
  'editor.acceptAllChanges': { default: '' },
  'editor.revertAllChanges': { default: '' },
  'editor.toggleDiffLayout': { default: '' },
  'editor.toggleWordWrap': { default: 'alt_z' },
  'editor.toggleLanguageServer': { default: '' },
  // Scope Decks for panels you type in: palette command, unbound by default (a
  // bare key would type into the document).
  'editor.openScopeDeck': { default: '' },
  'preview.toggle': { default: 'ctrl_shift_v' },
  'insights.toggle': { default: 'ctrl_shift_i' },
  // Compact / 86% / Magic Keyboard safe (no PageUp/PageDown) and native macOS tab switching.
  'panel.nextTab': { default: 'ctrl_shift_]' },
  'panel.previousTab': { default: 'ctrl_shift_[' },
  'panel.nextGroup': { default: 'ctrl_alt_]' },
  'panel.previousGroup': { default: 'ctrl_alt_[' },
  // Opens the add-panel picker on the target group; chain a digit to quick-pick
  // (e.g. then `2` for a terminal). Sits in the ctrl_k ctrl_t new-terminal family.
  'panel.addToGroup': { default: 'ctrl_k ctrl_n' },
  'project.open': { default: 'ctrl_o' },
  'project.openAlt': { default: 'ctrl_shift_n' },
  'settings.toggle': { default: 'ctrl_,' },
  'settings.openMcp': { default: 'ctrl_k ctrl_m' },
  'appearance.toggleColorMode': { default: '' },
  'appearance.noctaliaSettings': { default: '' },
  // Unbound by default; rebindable in Settings → Shortcuts.
  'widgets.install': { default: '' },
  'widgets.reload': { default: '' },
  'widgets.openFolder': { default: '' },
  'widgets.toggleDevMode': { default: '' },
  'widgets.restartBackend': { default: '' },
  'commandPalette.toggle': { default: 'ctrl_shift_p' },
  'commandPalette.fileSearch': { default: 'ctrl_p' },
  'commandPalette.terminalRun': { default: 'ctrl_alt_p' },
  'commandPalette.chatRun': { default: 'ctrl_i' },
  'commandPalette.f1': { default: 'f1' },
  'contextCards.clearAll': { default: 'ctrl_shift_backspace' },
  'contextCards.pinSelection': { default: 'ctrl_shift_.' },
  'preview.reload': { default: 'ctrl_alt_r' },
  'preview.togglePicker': { default: 'ctrl_k ctrl_p' },
  'preview.toggleCapture': { default: 'ctrl_k ctrl_o' },
  // Preview page zoom. Plain Ctrl+= / - / 0 zoom the app UI (View menu); the
  // Alt variants zoom the embedded page from anywhere in the app. While the
  // page itself has focus, main handles both forms directly on the view.
  'preview.zoomIn': { default: 'ctrl_alt_=' },
  'preview.zoomOut': { default: 'ctrl_alt_-' },
  'preview.zoomReset': { default: 'ctrl_alt_0' },
  'browser.newTab': { default: 'ctrl_alt_t' },
  'browser.closeTab': { default: 'ctrl_alt_w' },
  'browser.toggleAnnotateMode': { default: 'ctrl_k ctrl_b' },
  'preset.orchestration': { default: 'ctrl_alt_1' },
  'preset.minimal': { default: 'ctrl_alt_2' },
  'preset.writing': { default: 'ctrl_alt_3' },
  'preset.designer': { default: 'ctrl_alt_4' },
  'preset.agentic': { default: 'ctrl_alt_5' },
  // Unbound: it discards an arrangement, and the preset chords are one key away.
  'preset.reset': { default: '' },
  // Adjacent to the preset chords (ctrl_alt_1–5). Shift distinguishes it from
  // chat.permissionMode.cycle (ctrl_alt_m).
  'layout.toggleMode': { default: 'ctrl_alt_shift_m' },
  'chat.permission.allow': { default: 'ctrl_alt_a' },
  'chat.permission.allowAlways': { default: 'ctrl_alt_shift_a' },
  // X for deny/reject; avoids macOS Dock toggle (Cmd+Opt+D) and speech dictate.
  'chat.permission.deny': { default: 'ctrl_alt_x' },
  'chat.permissionMode.cycle': { default: 'ctrl_alt_m' },
  'chat.agent.select': { default: 'ctrl_alt_e' },
  // U for upload; Cmd+Opt+I would collide with Electron's devtools toggle.
  'chat.attach': { default: 'ctrl_alt_u' },
  // Unbound by default: bind it in Settings → Keyboard Shortcuts (WS65-3).
  'chat.spinOff': { default: '' },
  'chat.effort.increase': { default: 'ctrl_alt_arrowup' },
  'chat.effort.decrease': { default: 'ctrl_alt_arrowdown' },
  'chat.fafo.toggle': { default: 'ctrl_alt_f' },
  'chat.speech.speakMessage': { default: 'ctrl_alt_s' },
  'chat.speech.stop': { default: 'ctrl_alt_shift_s' },
  // Shift separates Dictate from macOS Dock toggle (Cmd+Opt+D).
  'chat.speech.dictate': { default: 'ctrl_alt_shift_d' },
  // Distinct from commandPalette.terminalRun (ctrl_alt_p).
  'chat.queue.pushNext': { default: 'ctrl_shift_enter' },
  // Scoped to the chat panel, and only consumed while a turn is actually
  // streaming — Escape keeps its normal meaning everywhere else.
  'chat.stopTurn': { default: 'escape' },
  'chat.stopDelegates': { default: '' },
  'chat.runDelegatesAgain': { default: '' },
  'chat.continueTurn': { default: '' },
  // Chat Rolodex: step to the next/previous mark in the panel's thread.
  'chat.rolodex.next': { default: 'alt_arrowdown' },
  'chat.rolodex.previous': { default: 'alt_arrowup' },
  // Git — bindable but unbound by default (see KeyboardShortcutsSettings.vue)
  'git.pull': { default: '' },
  'git.push': { default: '' },
  'git.fetch': { default: '' },
  'git.commit': { default: '' },
  'git.createBranch': { default: '' },
  'git.checkoutBranch': { default: '' },
  'git.merge': { default: '' },
  'git.rebase': { default: '' },
  'git.stash': { default: '' },
  'git.stashPop': { default: '' },
  'git.discardAll': { default: '' },
  // Kanban — bindable but unbound by default
  'kanban.newCard': { default: '' },
  // Ctrl+F inside the panel focuses the filter too; this binding works anywhere.
  'kanban.filter': { default: '' },
  // Panel-scoped (KanbanPanel): G opens the Scope Deck, [ / ] step through visible cards.
  'kanban.openScopeDeck': { default: 'g' },
  'kanban.toggleViewMode': { default: '' },
  'kanban.toggleGroupByWorkstream': { default: '' },
  'kanban.toggleInspectorMode': { default: '' },
  'kanban.prevCard': { default: '[' },
  'kanban.nextCard': { default: ']' },
  'kanban.manageWorkstreams': { default: '' },
  // Panel-scoped: only while a card on the board has focus (WS49-4). Alt+↑/↓
  // reorder within the column, Alt+←/→ move across columns; the same keys are
  // Prose block moves and Wiki back/forward, each scoped to its own panel.
  'kanban.moveCardUp': { default: 'alt_arrowup' },
  'kanban.moveCardDown': { default: 'alt_arrowdown' },
  'kanban.moveCardLeft': { default: 'alt_arrowleft' },
  'kanban.moveCardRight': { default: 'alt_arrowright' },
  'kanban.renameCard': { default: 'f2', mac: 'ctrl_shift_r' },
  // Run checks (WS43-11): R for run, in the Ctrl+K chord family; nothing else binds it.
  'checks.run': { default: 'ctrl_k ctrl_r' },
  // Wiki — browser-style history, active only while the WikiPanel is focused
  'wiki.back': { default: 'alt_arrowleft' },
  'wiki.forward': { default: 'alt_arrowright' },
  'wiki.openScopeDeck': { default: '' },
  // Artifacts (WS14-3) — bindable; unbound by default
  'artifacts.openLatest': { default: '' },
  'artifacts.refine': { default: '' },
  // Panel-scoped, as on the Kanban: G opens the panel's Scope Deck. Neither
  // panel takes typing, and the handler stands down in any text field.
  'artifacts.openScopeDeck': { default: 'g' },
  'media.openScopeDeck': { default: 'g' },
  // Spaces (WS35-8). Go to Hub returns to the space when pressed in the Hub. J
  // for jump: Ctrl+Alt+H is out, since Cmd+Opt+H is macOS's Hide Others. B pairs
  // the strip with Ctrl+B's sidebar. Neither is bound by the OS on any platform
  // or by the CodeMirror and TipTap keymaps.
  'spaces.goToHub': { default: 'ctrl_alt_j' },
  // WS35-17: K sits beside J. In a space it toggles between the two most
  // recently shown spaces; from the Hub it returns to the space behind it.
  'spaces.backToLast': { default: 'ctrl_alt_k' },
  'spaces.toggleStrip': { default: 'ctrl_alt_b' },
  // WS35-15: bindable but unbound by default. Both end a space, so they get no
  // key until the shortcut audit gives them one an accidental press can't hit.
  'spaces.suspendSpace': { default: '' },
  'spaces.closeSpace': { default: '' },
  // Bug reporting (WS56-9) — bindable; unbound by default
  'bugReport.open': { default: '' }
}

/** Resolve the default binding for `action` on `platform` (`mac ?? default` on darwin). */
export function getDefaultShortcut(
  action: ShortcutAction,
  platform: NodeJS.Platform = currentPlatform()
): string {
  const entry = SHORTCUT_DEFAULTS[action]
  return platform === 'darwin' ? (entry.mac ?? entry.default) : entry.default
}

// ---------------------------------------------------------------------------
// Grammar parsing, normalization, display keycaps, and Electron accelerators
// ---------------------------------------------------------------------------

export type ShortcutModifier = 'ctrl' | 'raw_ctrl' | 'alt' | 'shift'

export interface ParsedShortcutSegment {
  mods: Set<ShortcutModifier>
  key: string
}

/** Canonical modifier order for serialization and conflict comparison. */
const MODIFIER_ORDER: readonly ShortcutModifier[] = ['ctrl', 'raw_ctrl', 'alt', 'shift']

/**
 * Modifier prefixes peeled from the left of a binding segment.
 * `'raw_ctrl_'` MUST precede `'ctrl_'` so it is never split on its internal `_`.
 * `'meta_'` is accepted as an alias for primary `'ctrl'` (rescues pre-fix macOS
 * overrides and lets CodeMirror display bindings share the formatter).
 */
const MODIFIER_PREFIXES: ReadonlyArray<readonly [string, ShortcutModifier]> = [
  ['raw_ctrl_', 'raw_ctrl'],
  ['ctrl_', 'ctrl'],
  ['meta_', 'ctrl'],
  ['alt_', 'alt'],
  ['shift_', 'shift']
]

/**
 * Parse one underscore-delimited binding segment (e.g. `'raw_ctrl_\`'`,
 * `'ctrl_alt_shift_m'`, `'ctrl__'`). Returns `null` for empty/invalid segments.
 */
export function parseShortcutSegment(segment: string): ParsedShortcutSegment | null {
  const trimmed = segment.trim().toLowerCase()
  if (!trimmed) return null

  const mods = new Set<ShortcutModifier>()
  let rest = trimmed

  let matched = true
  while (matched) {
    matched = false
    for (const [prefix, mod] of MODIFIER_PREFIXES) {
      if (rest.startsWith(prefix) && rest.length > prefix.length) {
        mods.add(mod)
        rest = rest.slice(prefix.length)
        matched = true
        break
      }
    }
  }

  if (!rest) return null
  return { mods, key: rest }
}

/** Normalize a single segment to canonical modifier order (`ctrl`, `raw_ctrl`, `alt`, `shift`, key). */
export function normalizeShortcutSegment(segment: string): string {
  const parsed = parseShortcutSegment(segment)
  if (!parsed) return ''
  const parts: string[] = []
  for (const mod of MODIFIER_ORDER) {
    if (parsed.mods.has(mod)) parts.push(mod)
  }
  parts.push(parsed.key)
  return parts.join('_')
}

/** Normalize a full binding (single key or space-separated chord) for comparison. */
export function normalizeShortcut(binding: string): string {
  const trimmed = binding.trim()
  if (!trimmed) return ''
  return trimmed.split(/\s+/).map(normalizeShortcutSegment).filter(Boolean).join(' ')
}

const MAC_KEY_LABELS: Record<string, string> = {
  backspace: '⌫',
  delete: '⌦',
  enter: '↵',
  return: '↵',
  escape: 'Esc',
  esc: 'Esc',
  tab: '⇥',
  space: 'Space',
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  pageup: '⇞',
  pagedown: '⇟',
  home: '↖',
  end: '↘'
}

const OTHER_KEY_LABELS: Record<string, string> = {
  backspace: 'Backspace',
  delete: 'Del',
  enter: 'Enter',
  return: 'Enter',
  escape: 'Esc',
  esc: 'Esc',
  tab: 'Tab',
  space: 'Space',
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  home: 'Home',
  end: 'End'
}

function formatKeyCap(key: string, darwin: boolean): string {
  const table = darwin ? MAC_KEY_LABELS : OTHER_KEY_LABELS
  if (table[key]) return table[key]
  if (/^f\d{1,2}$/.test(key)) return key.toUpperCase()
  if (key.length === 1) return key.toUpperCase()
  return key.charAt(0).toUpperCase() + key.slice(1)
}

/**
 * Convert a binding string into platform-appropriate keycap groups (one array
 * per chord segment). On macOS, renders `⌘`, `⌃`, `⌥`, `⇧` (plus `⌫`, `↵`, …);
 * on Windows/Linux, renders `Ctrl`, `Alt`, `Shift`.
 */
export function formatShortcutKeycaps(
  binding: string,
  platform: NodeJS.Platform = currentPlatform()
): string[][] {
  const trimmed = binding.trim()
  if (!trimmed) return []
  const darwin = platform === 'darwin'

  return trimmed
    .split(/\s+/)
    .map((segment) => {
      const parsed = parseShortcutSegment(segment)
      if (!parsed) return []
      const caps: string[] = []
      if (parsed.mods.has('ctrl')) caps.push(darwin ? '⌘' : 'Ctrl')
      if (parsed.mods.has('raw_ctrl')) {
        if (darwin) caps.push('⌃')
        else if (!parsed.mods.has('ctrl')) caps.push('Ctrl')
      }
      if (parsed.mods.has('alt')) caps.push(darwin ? '⌥' : 'Alt')
      if (parsed.mods.has('shift')) caps.push(darwin ? '⇧' : 'Shift')
      caps.push(formatKeyCap(parsed.key, darwin))
      return caps
    })
    .filter((seg) => seg.length > 0)
}

/** Human-readable platform string for a binding (e.g. `⌘⇧P` / `⌃\`` on macOS, `Ctrl+Shift+P` elsewhere). */
export function formatShortcut(
  binding: string,
  platform: NodeJS.Platform = currentPlatform()
): string {
  const groups = formatShortcutKeycaps(binding, platform)
  if (!groups.length) return ''
  const joiner = platform === 'darwin' ? '' : '+'
  return groups.map((seg) => seg.join(joiner)).join(' ')
}

const ACCELERATOR_KEY_MAP: Record<string, string> = {
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  backspace: 'Backspace',
  delete: 'Delete',
  enter: 'Return',
  return: 'Return',
  escape: 'Escape',
  esc: 'Escape',
  space: 'Space',
  tab: 'Tab',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  home: 'Home',
  end: 'End'
}

/**
 * Convert a single-key binding string to an Electron native menu accelerator.
 * Returns `undefined` for empty bindings or multi-key chords (Electron menus
 * only accept single-stroke accelerators).
 */
export function shortcutToAccelerator(binding: string): string | undefined {
  const trimmed = binding.trim()
  if (!trimmed || trimmed.includes(' ')) return undefined
  const parsed = parseShortcutSegment(trimmed)
  if (!parsed) return undefined

  const parts: string[] = []
  if (parsed.mods.has('ctrl')) {
    parts.push(parsed.mods.has('raw_ctrl') ? 'Command' : 'CommandOrControl')
  }
  if (parsed.mods.has('raw_ctrl')) parts.push('Control')
  if (parsed.mods.has('alt')) parts.push('Alt')
  if (parsed.mods.has('shift')) parts.push('Shift')

  const k = parsed.key
  const keyPart =
    ACCELERATOR_KEY_MAP[k] ??
    (/^f\d{1,2}$/.test(k) ? k.toUpperCase() : k.length === 1 ? k.toUpperCase() : k)
  parts.push(keyPart)
  return parts.join('+')
}
