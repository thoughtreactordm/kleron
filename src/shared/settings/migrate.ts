// ---------------------------------------------------------------------------
// WS15-9 key migration — legacy editor.* → CodeMirror-shaped editor.*
// ---------------------------------------------------------------------------
//
// The editor moved to CodeMirror, and the `editor.*` schema moved with it:
// keys CodeMirror has no equivalent for are gone, `autoClosingBrackets`
// and `autoClosingQuotes` merged, and several legacy enums whose states all
// meant the same thing to CodeMirror became booleans.
//
// A settings.json written before that change is still on disk in every existing
// profile. This folds it into the current shape, keeping the user's intent
// wherever the old value expressed one.

import { SETTINGS_METADATA } from './metadata'
import { isStoredSecretValue } from './secrets'

/** Keys the CodeMirror editor has no equivalent for. Dropped on first read. */
const REMOVED_KEYS = [
  // Gated a theme path that died with the previous engine. The CodeMirror theme always derives from
  // the UI palette, so the switch could not turn "match the UI" off.
  'appearance.editorMatchUI',
  'editor.theme',
  'editor.minimap',
  'editor.stickyScroll',
  'editor.mouseWheelZoom',
  'editor.smoothScrolling',
  'editor.cursorStyle',
  'editor.bracketPairColorization',
  'editor.guides.bracketPairs',
  'editor.linkedEditing',
  'editor.formatOnType',
  'editor.snippetSuggestions',
  'editor.parameterHints',
  'editor.inlayHints'
] as const

/**
 * Rewrite a stored value that no longer matches its key's type, keeping the
 * user's intent. Returns `undefined` when the stored value needs no rewrite (or
 * is unrecognisable, in which case the caller's validation drops it).
 */
function migrateValue(key: string, value: unknown): unknown | undefined {
  switch (key) {
    // Legacy tri/quad-states whose only meaningful distinction in CodeMirror is
    // on-vs-off. Anything but the explicit "off" state means on.
    case 'editor.matchBrackets':
      return typeof value === 'string' ? value !== 'never' : undefined
    case 'editor.acceptSuggestionOnEnter':
    case 'editor.tabCompletion':
    case 'editor.wordBasedSuggestions':
      return typeof value === 'string' ? value !== 'off' : undefined

    // `bounded` wrap has no CodeMirror equivalent; it wrapped, so it becomes on.
    case 'editor.wordWrap':
      return value === 'bounded' ? 'on' : undefined

    // CodeMirror highlights trailing whitespace, not "boundary" whitespace.
    case 'editor.renderWhitespace':
      return value === 'boundary' ? 'trailing' : undefined

    // Only blink-vs-solid survives; every animated legacy style was a blink.
    case 'editor.cursorBlinking':
      return typeof value === 'string' && value !== 'blink' && value !== 'solid'
        ? 'blink'
        : undefined

    // WS17-4: the second workspace mode shipped as Editor Mode, not Agent Mode.
    case 'layout.defaultMode':
      return value === 'agent' ? 'editor' : undefined

    default:
      return undefined
  }
}

/**
 * Fold a pre-WS15-9 settings.json into the current schema, in place: drop keys
 * the CodeMirror editor cannot honour, merge `autoClosingBrackets`/`Quotes`
 * into `autoClosingPairs`, and coerce the enums that became booleans.
 *
 * Returns true when anything changed, so the caller can persist the result and
 * stop paying for the migration on every launch.
 */
export function migrateStoredSettings(raw: Record<string, unknown>): boolean {
  let changed = false

  // Merge before the cut, so the old pair still has values to read.
  const brackets = raw['editor.autoClosingBrackets']
  const quotes = raw['editor.autoClosingQuotes']
  if (brackets !== undefined || quotes !== undefined) {
    if (raw['editor.autoClosingPairs'] === undefined) {
      // Either half being enabled means the user wanted auto-closing. An absent
      // half is at its old default, `languageDefined`, which was enabled.
      raw['editor.autoClosingPairs'] = brackets !== 'never' || quotes !== 'never'
    }
    delete raw['editor.autoClosingBrackets']
    delete raw['editor.autoClosingQuotes']
    changed = true
  }

  // WS15-11: the three per-language LSP booleans became one list of disabled
  // *server ids*. A `false` meant "don't run this server", so it maps to the
  // server's id in `editor.lsp.disabled`; the keys themselves are then dropped by
  // the unrecognised-key sweep below (they left the schema). Read before that cut.
  const LEGACY_LSP_SERVER_IDS: Record<string, string> = {
    'editor.lsp.typescript': 'typescript',
    'editor.lsp.vue': 'vue',
    'editor.lsp.rust': 'rust-analyzer'
  }
  const hasLegacyLsp = Object.keys(LEGACY_LSP_SERVER_IDS).some((key) => key in raw)
  if (hasLegacyLsp && raw['editor.lsp.disabled'] === undefined) {
    const disabled: string[] = []
    for (const [key, serverId] of Object.entries(LEGACY_LSP_SERVER_IDS)) {
      if (raw[key] === false) disabled.push(serverId)
    }
    if (disabled.length > 0) {
      raw['editor.lsp.disabled'] = disabled
      changed = true
    }
  }

  // WS17-4: custom layouts for the second workspace moved off the draft key.
  if (raw['layout.agentCustomLayouts'] !== undefined) {
    if (raw['layout.editorCustomLayouts'] === undefined) {
      raw['layout.editorCustomLayouts'] = raw['layout.agentCustomLayouts']
    }
    delete raw['layout.agentCustomLayouts']
    changed = true
  }

  for (const key of REMOVED_KEYS) {
    if (key in raw) {
      delete raw[key]
      changed = true
    }
  }

  for (const key of Object.keys(raw)) {
    const migrated = migrateValue(key, raw[key])
    if (migrated !== undefined) {
      raw[key] = migrated
      changed = true
    }
  }

  // Anything still unrecognised (a hand-typed typo, a key from a newer build)
  // would fail validation on write anyway — drop it rather than round-trip it.
  // Except stored secrets: settings.json is shared by every build (branches,
  // worktrees), so an older build must not wipe an API key a newer one saved.
  for (const key of Object.keys(raw)) {
    if (isStoredSecretValue(raw[key])) continue
    if (!SETTINGS_METADATA.some((m) => m.key === key)) {
      delete raw[key]
      changed = true
    }
  }

  return changed
}
