// ---------------------------------------------------------------------------
// Shared Shortcut Registry — single source of truth for all action bindings
// ---------------------------------------------------------------------------

/** Union of all registered shortcut action IDs. */
export type ShortcutAction =
  | 'terminal.toggle'
  | 'terminal.newPanel'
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
  | 'preset.orchestration'
  | 'preset.minimal'
  | 'preset.writing'
  | 'preset.designer'
  | 'preset.agentic'
  | 'layout.toggleMode'
  | 'chat.permission.allow'
  | 'chat.permission.allowAlways'
  | 'chat.permission.deny'
  | 'chat.permissionMode.cycle'
  | 'chat.agent.select'
  | 'chat.effort.increase'
  | 'chat.effort.decrease'
  | 'chat.fafo.toggle'
  | 'chat.freshMode.toggle'
  | 'chat.speech.speakMessage'
  | 'chat.speech.stop'
  | 'chat.speech.dictate'
  | 'chat.queue.pushNext'
  | 'chat.stopTurn'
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
  | 'artifacts.openLatest'
  | 'artifacts.refine'
  | 'spaces.goToHub'
  | 'spaces.backToLast'
  | 'spaces.toggleStrip'
  | 'spaces.suspendSpace'
  | 'spaces.closeSpace'

/**
 * Default key bindings in Nuxt UI defineShortcuts format (underscore-separated).
 * User overrides are stored in settings.shortcuts.* using the same format.
 * An empty string override means the shortcut is unbound.
 */
export const SHORTCUT_DEFAULTS: Record<ShortcutAction, string> = {
  'terminal.toggle': 'ctrl_`',
  'terminal.newPanel': 'ctrl_k ctrl_t',
  'fileExplorer.toggle': 'ctrl_b',
  'fileExplorer.toggleAlt': 'ctrl_shift_e',
  'explorer.toggleIgnoredFiles': 'ctrl_k ctrl_i',
  // Panel-scoped: only while focus is in the Explorer tree (WS29-7).
  'explorer.rename': 'f2',
  'explorer.delete': 'delete',
  // Root commands (WS29-6) — bindable, unbound by default.
  'explorer.newFile': '',
  'explorer.newFolder': '',
  'explorer.collapseAll': '',
  'explorer.refresh': '',
  // Find in Files (WS29-12). Shares Ctrl+Shift+F with prose.search: a Prose doc
  // with focus keeps it for the navigator search, everywhere else opens this.
  'explorer.findInFiles': 'ctrl_shift_f',
  'explorer.revealActive': '',
  'projectPicker.open': 'ctrl_k ctrl_w',
  'workspace.addFolder': 'ctrl_k ctrl_a',
  'agents.toggle': 'ctrl_shift_t',
  'git.toggle': 'ctrl_shift_g',
  'history.toggle': 'ctrl_shift_h',
  'prose.toggle': 'ctrl_shift_m',
  // Panel-scoped (ProsePanel). Ctrl+E is TipTap's inline code.
  'prose.toggleSource': 'ctrl_alt_s',
  // Panel-scoped too: the navigator's search across pins.
  'prose.search': 'ctrl_shift_f',
  // Panel-scoped: move the caret's block in a WYSIWYG doc. Alt+←/→ are the
  // Wiki's back/forward; nothing else binds Alt+↑/↓.
  'prose.moveBlockUp': 'alt_arrowup',
  'prose.moveBlockDown': 'alt_arrowdown',
  'editor.toggle': 'ctrl_shift_d',
  // Code navigation — F12 / Shift+F12 are reserved by the DevTools toggle
  // (WindowManager), so these default to conflict-free combos instead.
  'editor.goToDefinition': 'ctrl_alt_g',
  'editor.findReferences': 'ctrl_alt_shift_g',
  'preview.toggle': 'ctrl_shift_v',
  'insights.toggle': 'ctrl_shift_i',
  'panel.nextTab': 'ctrl_pagedown',
  'panel.previousTab': 'ctrl_pageup',
  'panel.nextGroup': 'alt_pagedown',
  'panel.previousGroup': 'alt_pageup',
  // Opens the add-panel picker on the target group; chain a digit to quick-pick
  // (e.g. then `2` for a terminal). Sits in the ctrl_k ctrl_t new-terminal family.
  'panel.addToGroup': 'ctrl_k ctrl_n',
  'project.open': 'ctrl_o',
  'project.openAlt': 'ctrl_shift_n',
  'settings.toggle': 'ctrl_,',
  'settings.openMcp': 'ctrl_k ctrl_m',
  'appearance.toggleColorMode': '',
  'appearance.noctaliaSettings': '',
  // Unbound by default; rebindable in Settings → Shortcuts.
  'widgets.install': '',
  'widgets.reload': '',
  'widgets.openFolder': '',
  'widgets.toggleDevMode': '',
  'widgets.restartBackend': '',
  'commandPalette.toggle': 'ctrl_shift_p',
  'commandPalette.fileSearch': 'ctrl_p',
  'commandPalette.terminalRun': 'ctrl_alt_p',
  'commandPalette.chatRun': 'ctrl_i',
  'commandPalette.f1': 'f1',
  'contextCards.clearAll': 'ctrl_shift_backspace',
  'contextCards.pinSelection': 'ctrl_shift_.',
  'preview.reload': 'ctrl_alt_r',
  'preview.togglePicker': 'ctrl_k ctrl_p',
  'preview.toggleCapture': 'ctrl_k ctrl_o',
  // Preview page zoom. Plain Ctrl+= / - / 0 zoom the app UI (View menu); the
  // Alt variants zoom the embedded page from anywhere in the app. While the
  // page itself has focus, main handles both forms directly on the view.
  'preview.zoomIn': 'ctrl_alt_=',
  'preview.zoomOut': 'ctrl_alt_-',
  'preview.zoomReset': 'ctrl_alt_0',
  'preset.orchestration': 'ctrl_alt_1',
  'preset.minimal': 'ctrl_alt_2',
  'preset.writing': 'ctrl_alt_3',
  'preset.designer': 'ctrl_alt_4',
  'preset.agentic': 'ctrl_alt_5',
  // Adjacent to the preset chords (ctrl_alt_1–5). Shift distinguishes it from
  // chat.permissionMode.cycle (ctrl_alt_m).
  'layout.toggleMode': 'ctrl_alt_shift_m',
  'chat.permission.allow': 'ctrl_alt_a',
  'chat.permission.allowAlways': 'ctrl_alt_shift_a',
  'chat.permission.deny': 'ctrl_alt_d',
  'chat.permissionMode.cycle': 'ctrl_alt_m',
  'chat.agent.select': 'ctrl_alt_e',
  'chat.effort.increase': 'ctrl_alt_arrowup',
  'chat.effort.decrease': 'ctrl_alt_arrowdown',
  'chat.fafo.toggle': 'ctrl_alt_f',
  'chat.freshMode.toggle': 'ctrl_alt_shift_f',
  'chat.speech.speakMessage': 'ctrl_alt_s',
  'chat.speech.stop': 'ctrl_alt_shift_s',
  'chat.speech.dictate': 'ctrl_alt_d',
  'chat.queue.pushNext': 'ctrl_alt_p',
  // Scoped to the chat panel, and only consumed while a turn is actually
  // streaming — Escape keeps its normal meaning everywhere else.
  'chat.stopTurn': 'escape',
  // Git — bindable but unbound by default (see KeyboardShortcutsSettings.vue)
  'git.pull': '',
  'git.push': '',
  'git.fetch': '',
  'git.commit': '',
  'git.createBranch': '',
  'git.checkoutBranch': '',
  'git.merge': '',
  'git.rebase': '',
  'git.stash': '',
  'git.stashPop': '',
  'git.discardAll': '',
  // Kanban — bindable but unbound by default
  'kanban.newCard': '',
  // Ctrl+F inside the panel focuses the filter too; this binding works anywhere.
  'kanban.filter': '',
  // Panel-scoped (KanbanPanel): G opens the Scope Deck, [ / ] step through visible cards.
  'kanban.openScopeDeck': 'g',
  'kanban.toggleViewMode': '',
  'kanban.toggleGroupByWorkstream': '',
  'kanban.toggleInspectorMode': '',
  'kanban.prevCard': '[',
  'kanban.nextCard': ']',
  'kanban.manageWorkstreams': '',
  // Panel-scoped: only while a card on the board has focus (WS49-4). Alt+↑/↓
  // reorder within the column, Alt+←/→ move across columns; the same keys are
  // Prose block moves and Wiki back/forward, each scoped to its own panel.
  'kanban.moveCardUp': 'alt_arrowup',
  'kanban.moveCardDown': 'alt_arrowdown',
  'kanban.moveCardLeft': 'alt_arrowleft',
  'kanban.moveCardRight': 'alt_arrowright',
  'kanban.renameCard': 'f2',
  // Run checks (WS43-11): R for run, in the Ctrl+K chord family; nothing else binds it.
  'checks.run': 'ctrl_k ctrl_r',
  // Wiki — browser-style history, active only while the WikiPanel is focused
  'wiki.back': 'alt_arrowleft',
  'wiki.forward': 'alt_arrowright',
  // Artifacts (WS14-3) — bindable; unbound by default
  'artifacts.openLatest': '',
  'artifacts.refine': '',
  // Spaces (WS35-8). Go to Hub returns to the space when pressed in the Hub. J
  // for jump: Ctrl+Alt+H is out, since Cmd+Opt+H is macOS's Hide Others. B pairs
  // the strip with Ctrl+B's sidebar. Neither is bound by the OS on any platform
  // or by the CodeMirror and TipTap keymaps.
  'spaces.goToHub': 'ctrl_alt_j',
  // WS35-17: K sits beside J. In a space it toggles between the two most
  // recently shown spaces; from the Hub it returns to the space behind it.
  'spaces.backToLast': 'ctrl_alt_k',
  'spaces.toggleStrip': 'ctrl_alt_b',
  // WS35-15: bindable but unbound by default. Both end a space, so they get no
  // key until the shortcut audit gives them one an accidental press can't hit.
  'spaces.suspendSpace': '',
  'spaces.closeSpace': ''
}
