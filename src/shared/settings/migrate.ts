// Folds a settings.json from before the CodeMirror editor into the current shape, keeping the
// user's intent. Keys CodeMirror cannot honour are dropped; `autoClosingBrackets` and
// `autoClosingQuotes` merge; several legacy enums become booleans.

import { DEFAULT_ROUTING_PROFILE_ID, normalizeRoutingProfile } from '../delegate/route'
import { migrateLegacyCardDensity } from '../kanban'
import { renameLegacyPanels } from '../panelId'
import { SETTINGS_METADATA } from './metadata'
import { SECRET_PLAIN_PREFIX, isStoredSecretValue } from './secrets'
import type { RampSpec, ThemeOverrides } from '../theme'

/** The pre-profile smart-routing keys, folded into the Default profile. */
const LEGACY_ROUTER_KEYS = {
  ladder: 'agents.delegator.router.ladder',
  confidenceThreshold: 'agents.delegator.router.confidenceThreshold',
  preferLocal: 'agents.delegator.router.preferLocal',
  peerCap: 'agents.delegator.router.peerCap',
  escalateOnFailure: 'agents.delegator.router.escalateOnFailure'
} as const

/** Keys no longer in the schema (most the CodeMirror editor has no equivalent for). Dropped on first read. */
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
  'editor.inlayHints',
  // The Inspector panel, removed with the declared project model (2026-12-06).
  'panels.enabled.inspector',
  // Experience modes (Lite / Nimble / Advanced) retired in Hub 2.0; user overrides survive.
  'experience.mode'
] as const

/**
 * The appearance keys the theme token layer replaced, with the value each had
 * by default. A value at its default carries no intent, so it migrates to
 * nothing and the override map stays empty for a user who never customised.
 */
const LEGACY_THEME_DEFAULTS = {
  'appearance.primaryColor': 'amber',
  'appearance.secondaryColor': 'sky',
  'appearance.neutralColor': 'stone',
  'appearance.uiFont': '',
  'appearance.uiFontScale': 1,
  'appearance.uiRadius': 0.25,
  'appearance.oledMode': false,
  'appearance.dimMode': false
} as const

/** Marks a settings.json that has already been through `keepLocalModelsOn`. */
export const LOCAL_MODELS_DECIDED_KEY = 'ollama.defaultDecided'

/**
 * Kept on disk after migration. The theme keys stay because every build shares settings.json, and
 * one without the token layer would lose its appearance. Drop them once none is supported.
 */
const PRESERVED_LEGACY_KEYS: ReadonlySet<string> = new Set([
  ...Object.keys(LEGACY_THEME_DEFAULTS),
  LOCAL_MODELS_DECIDED_KEY
])

/**
 * Local models are off by default, but stay on for a settings.json written while they were on.
 * The marker makes this happen once, so a later "reset to default" turns them off for good.
 */
export function keepLocalModelsOn(raw: Record<string, unknown>): boolean {
  if (raw[LOCAL_MODELS_DECIDED_KEY] === true) return false
  if (Object.keys(raw).length > 0 && raw['ollama.enabled'] === undefined) {
    raw['ollama.enabled'] = true
  }
  raw[LOCAL_MODELS_DECIDED_KEY] = true
  return true
}

/** The body font the old `appearance.uiFont` override fell back to. */
const LEGACY_FONT_FALLBACK = '"Nunito Sans Variable", sans-serif'

/**
 * Fold the pre-token-layer appearance picks into `theme.overrides` and
 * `theme.darkSurface`. Palette names become palette ramp specs; the font,
 * scale and radius become literal token values in the units the tokens use.
 */
function legacyThemeOverrides(raw: Record<string, unknown>): ThemeOverrides {
  const overrides: Record<string, string | RampSpec> = {}
  const changed = (key: keyof typeof LEGACY_THEME_DEFAULTS): unknown => {
    const value = raw[key]
    return value !== undefined && value !== LEGACY_THEME_DEFAULTS[key] ? value : undefined
  }

  const ramps = {
    'color.primary': changed('appearance.primaryColor'),
    'color.secondary': changed('appearance.secondaryColor'),
    'color.neutral': changed('appearance.neutralColor')
  }
  for (const [id, palette] of Object.entries(ramps)) {
    if (typeof palette === 'string') overrides[id] = { mode: 'palette', palette }
  }

  const font = changed('appearance.uiFont')
  if (typeof font === 'string' && font.trim()) {
    // The old override set the root font, so it reached headings too.
    const family = `${font.trim()}, ${LEGACY_FONT_FALLBACK}`
    overrides['type.body.family'] = family
    overrides['type.heading.family'] = family
  }
  const scale = changed('appearance.uiFontScale')
  if (typeof scale === 'number' && scale > 0) overrides['type.baseSize'] = `${scale}rem`
  const radius = changed('appearance.uiRadius')
  if (typeof radius === 'number' && radius >= 0) overrides['shape.radius'] = `${radius}rem`

  return overrides
}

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

    // The Orchestration layout preset was renamed to Standard.
    case 'layout.activePreset':
      return value === 'Orchestration' ? 'Standard' : undefined

    // The second workspace mode shipped as Editor Mode, not Agent Mode.
    case 'layout.defaultMode':
      return value === 'agent' ? 'editor' : undefined

    // Streams view became the fluid grouped List view.
    case 'kanban.viewMode':
      return value === 'streams' ? 'list' : undefined

    default:
      return undefined
  }
}

/**
 * The old Familiar's limits the squad has one of, each with how its value converts. Its other keys
 * leave with it: the unrecognised-key sweep drops them.
 */
const RETIRED_FAMILIAR_LIMITS: ReadonlyArray<
  [from: string, to: string, convert: (n: number) => number]
> = [
  ['familiar.maxConcurrentRuns', 'familiar.squad.maxConcurrent', (n) => n],
  // Per access per day became the whole squad's per week.
  ['familiar.defaultDailyCapUsd', 'familiar.squad.allowanceUsdPerWeek', (n) => n * 7],
  // Retries counted the attempts after the first; tries count them all.
  ['familiar.chain.retries', 'familiar.squad.maxTries', (n) => n + 1]
]

/** The old Familiar's shortcut actions, gone with its panel. */
const RETIRED_SHORTCUTS: ReadonlySet<string> = new Set([
  'familiar.openInbox',
  'familiar.tell',
  'familiar.handSelection'
])

/**
 * The squad replaced the old Familiar. Carry its limits and the chat app's Answer Asks over, only
 * where the squad key is unset. The brief's schedule moves to Orin's file via
 * `legacyBriefSchedule`. The old event switches aren't carried; the sweep drops them.
 */
function migrateRetiredFamiliar(raw: Record<string, unknown>): boolean {
  let changed = false
  for (const [from, to, convert] of RETIRED_FAMILIAR_LIMITS) {
    const value = raw[from]
    if (typeof value === 'number' && Number.isFinite(value) && raw[to] === undefined) {
      raw[to] = convert(value)
      changed = true
    }
  }

  const allowApprove = raw['familiar.connector.allowApprove']
  if (typeof allowApprove === 'boolean' && raw['familiar.connector.answerAsks'] === undefined) {
    raw['familiar.connector.answerAsks'] = allowApprove
    changed = true
  }
  return changed
}

const BRIEF_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

/**
 * Converts the old brief's schedule into a squad schedule trigger (`weekdays 08:00`, `mon,wed
 * 07:30`) when settings.json holds one other than the old default. Read it before
 * `migrateStoredSettings` drops the brief's keys.
 */
export function legacyBriefSchedule(raw: Record<string, unknown>): string | null {
  const time = raw['familiar.brief.time']
  const days = raw['familiar.brief.weekdays']
  if (time === undefined && days === undefined) return null
  const at = typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : '08:00'
  const picked = Array.isArray(days)
    ? BRIEF_DAYS.filter((d) => days.includes(d))
    : BRIEF_DAYS.slice(0, 5)
  if (picked.length === 0) return null
  const spelled =
    picked.length === 7
      ? 'daily'
      : picked.join(',') === 'mon,tue,wed,thu,fri'
        ? 'weekdays'
        : picked.join(',')
  const schedule = `${spelled} ${at}`
  return schedule === 'weekdays 08:00' ? null : schedule
}

/**
 * Folds a settings.json from before the CodeMirror editor into the current schema, in place: drops
 * keys the editor cannot honour, merges `autoClosingBrackets`/`Quotes` into `autoClosingPairs`,
 * and coerces enums that became booleans. Returns true when anything changed, so the caller
 * persists once.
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

  // The three per-language LSP booleans became one list of disabled server ids. A `false` maps to
  // that server's id in `editor.lsp.disabled`; the keys are then dropped by the sweep below, so
  // read them before that cut.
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

  // Custom layouts for the second workspace moved off the draft key.
  if (raw['layout.agentCustomLayouts'] !== undefined) {
    if (raw['layout.editorCustomLayouts'] === undefined) {
      raw['layout.editorCustomLayouts'] = raw['layout.agentCustomLayouts']
    }
    delete raw['layout.agentCustomLayouts']
    changed = true
  }

  // Ouro was removed. Artifact Refine still dispatches to Codex cloud, so the
  // env id it shared moves to the Artifacts group. The other ouro.* keys and
  // panels.enabled.ouro are dropped by the unrecognised-key sweep below.
  if (raw['ouro.codexCloudEnvId'] !== undefined) {
    if (raw['artifacts.codexCloudEnvId'] === undefined) {
      raw['artifacts.codexCloudEnvId'] = raw['ouro.codexCloudEnvId']
    }
    delete raw['ouro.codexCloudEnvId']
    changed = true
  }

  // The one CLI-login switch for plan usage became one per brand. A user who turned it off keeps
  // every brand off, so nothing starts reading.
  if (raw['usage.readCliLogins'] !== undefined) {
    if (raw['usage.readCliLogins'] === false) {
      for (const key of [
        'usage.readLogin.claude',
        'usage.readLogin.codex',
        'usage.readLogin.antigravity'
      ]) {
        if (raw[key] === undefined) raw[key] = false
      }
    }
    delete raw['usage.readCliLogins']
    changed = true
  }

  // Familiar's switch becomes the `familiar` notification type's, and the toast position leaves
  // Wellbeing. Familiar's ntfy relay becomes the ntfy channel; its secrets move as raw `enc:v1:` /
  // `plain:v1:` values, since SecretsService encrypts plaintext alone. Read the push switches
  // before the moves delete them.
  const pushOn = raw['familiar.push.enabled']
  const pushEither = (a: string, b: string): boolean | undefined =>
    raw[a] === undefined && raw[b] === undefined
      ? undefined
      : // An absent half was at its old default, on.
        raw[a] !== false || raw[b] !== false
  const ntfyAttention = pushEither('familiar.push.approval', 'familiar.push.parked')
  const ntfyFamiliar = pushEither('familiar.push.finished', 'familiar.push.brief')
  if (pushOn === true && raw['notifications.ntfy.when'] === undefined) {
    // Familiar pushed whatever the window showed; keep that for existing users.
    raw['notifications.ntfy.when'] = 'always'
  }
  if (ntfyAttention !== undefined && raw['notifications.ntfy.attention'] === undefined) {
    raw['notifications.ntfy.attention'] = ntfyAttention
  }
  if (ntfyFamiliar !== undefined && raw['notifications.ntfy.familiar'] === undefined) {
    raw['notifications.ntfy.familiar'] = ntfyFamiliar
  }
  const NOTIFICATION_MOVES = {
    'familiar.desktopNotifications': 'notifications.os.familiar',
    'wellbeing.toastPosition': 'notifications.toastPosition',
    'familiar.push.enabled': 'notifications.ntfy.enabled',
    'familiar.push.server': 'notifications.ntfy.server',
    'familiar.push.topic': 'notifications.ntfy.topic',
    'familiar.push.token': 'notifications.ntfy.token',
    // Folded into ntfy.attention / ntfy.familiar above; moved to nowhere.
    'familiar.push.approval': null,
    'familiar.push.parked': null,
    'familiar.push.finished': null,
    'familiar.push.brief': null
  } as const
  for (const [from, to] of Object.entries(NOTIFICATION_MOVES)) {
    if (raw[from] === undefined) continue
    if (to && raw[to] === undefined) raw[to] = raw[from]
    delete raw[from]
    changed = true
  }

  if (migrateRetiredFamiliar(raw)) changed = true

  // `antigravity.apiAuth` gained Google sign-in, which replaced 'off' as the default. The Cascade
  // transport was removed: `antigravity.chatTransport` and Cascade's own keys fall to the sweep
  // below, so a saved 'cascade' chat transport reads as `agy acp`, the only one left.
  if (raw['antigravity.apiAuth'] === 'off') {
    delete raw['antigravity.apiAuth']
    changed = true
  }

  // The Explorer's AI filter was removed, and its model override with it.
  const ollamaModels = raw['ollama.models']
  if (ollamaModels && typeof ollamaModels === 'object' && 'insights' in ollamaModels) {
    const rest = { ...(ollamaModels as Record<string, unknown>) }
    delete rest.insights
    raw['ollama.models'] = rest
    changed = true
  }

  // Smart routing profiles: the single ladder and its knobs became the Default
  // profile. The legacy keys are then dropped by the unrecognised-key sweep.
  const legacyRouter = Object.entries(LEGACY_ROUTER_KEYS).filter(([, key]) => key in raw)
  if (legacyRouter.length && raw['agents.delegator.router.profiles'] === undefined) {
    const legacy = Object.fromEntries(legacyRouter.map(([field, key]) => [field, raw[key]]))
    raw['agents.delegator.router.profiles'] = {
      [DEFAULT_ROUTING_PROFILE_ID]: normalizeRoutingProfile(
        { ...legacy, name: 'Default' },
        'Default'
      )
    }
    changed = true
  }

  // The theme token layer: the eight appearance keys became one override map
  // and a dark-surface choice. Only when the new keys are absent, so a user who
  // has since authored a theme does not have it replaced by stale picks.
  const hasLegacyTheme = Object.keys(LEGACY_THEME_DEFAULTS).some((key) => key in raw)
  if (hasLegacyTheme && raw['theme.overrides'] === undefined) {
    raw['theme.overrides'] = legacyThemeOverrides(raw)
    changed = true
  }
  if (hasLegacyTheme && raw['theme.darkSurface'] === undefined) {
    // Dim won over OLED when both were on.
    const surface =
      raw['appearance.dimMode'] === true
        ? 'dim'
        : raw['appearance.oledMode'] === true
          ? 'oled'
          : undefined
    if (surface) {
      raw['theme.darkSurface'] = surface
      changed = true
    }
  }

  // Split legacy `chat.densityMode` (which conflated spacing and tool/thinking
  // visibility) into independent `chat.verbosityMode` and `chat.density` keys.
  if (raw['chat.densityMode'] !== undefined) {
    const legacy = raw['chat.densityMode']
    const verbosityMap: Record<string, string> = {
      quiet: 'quiet',
      compact: 'compact',
      default: 'default',
      spacious: 'default',
      verbose: 'verbose'
    }
    const densityMap: Record<string, string> = {
      quiet: 'tight',
      compact: 'tight',
      default: 'cozy',
      verbose: 'cozy',
      spacious: 'spacious'
    }
    if (typeof legacy === 'string') {
      if (raw['chat.verbosityMode'] === undefined && legacy in verbosityMap) {
        raw['chat.verbosityMode'] = verbosityMap[legacy]
      }
      if (raw['chat.density'] === undefined && legacy in densityMap) {
        raw['chat.density'] = densityMap[legacy]
      }
    }
    delete raw['chat.densityMode']
    changed = true
  }

  // Notion-style card properties replace the 3-step `kanban.cardDensity` enum. Keep the user's
  // density intent when `kanban.cardProperties` is not yet customised, then drop the legacy key.
  if (raw['kanban.cardDensity'] !== undefined) {
    if (raw['kanban.cardProperties'] === undefined) {
      const migrated = migrateLegacyCardDensity(raw['kanban.cardDensity'])
      if (migrated) raw['kanban.cardProperties'] = migrated
    }
    delete raw['kanban.cardDensity']
    changed = true
  }

  // The Markdown panel became Prose. Custom presets name panels by id, and shortcut overrides key
  // off the panel's toggle action.
  for (const key of ['layout.customLayouts', 'layout.editorCustomLayouts']) {
    const presets = raw[key]
    if (!presets || typeof presets !== 'object') continue
    const renamed = renameLegacyPanels(presets)
    if (renamed !== presets) {
      raw[key] = renamed
      changed = true
    }
  }
  const shortcuts = raw['shortcuts'] as Record<string, unknown> | undefined
  if (shortcuts && 'markdown.toggle' in shortcuts) {
    const { 'markdown.toggle': binding, ...rest } = shortcuts
    raw['shortcuts'] = { 'prose.toggle': binding, ...rest }
    changed = true
  }
  // `kanban.toggleStreamsView` became `kanban.toggleViewMode`.
  const kanbanShortcuts = raw['shortcuts'] as Record<string, unknown> | undefined
  if (kanbanShortcuts && 'kanban.toggleStreamsView' in kanbanShortcuts) {
    const { 'kanban.toggleStreamsView': binding, ...rest } = kanbanShortcuts
    raw['shortcuts'] =
      'kanban.toggleViewMode' in rest ? rest : { 'kanban.toggleViewMode': binding, ...rest }
    changed = true
  }
  // `preset.orchestration` became `preset.standard`.
  const presetShortcuts = raw['shortcuts'] as Record<string, unknown> | undefined
  if (presetShortcuts && 'preset.orchestration' in presetShortcuts) {
    const { 'preset.orchestration': binding, ...rest } = presetShortcuts
    raw['shortcuts'] = 'preset.standard' in rest ? rest : { 'preset.standard': binding, ...rest }
    changed = true
  }
  // The Ouro checkpoint shortcuts left with Ouro, and the old Familiar's with it.
  const current = raw['shortcuts'] as Record<string, unknown> | undefined
  const retired = (id: string): boolean => id.startsWith('ouro.') || RETIRED_SHORTCUTS.has(id)
  if (current && Object.keys(current).some(retired)) {
    raw['shortcuts'] = Object.fromEntries(Object.entries(current).filter(([id]) => !retired(id)))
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

  // The plaintext fallback now defaults off. An install that already saved keys under it keeps it
  // on, so re-saving them still works and the Providers tab keeps warning that they sit in
  // plaintext.
  if (
    raw['secrets.allowPlaintextFallback'] === undefined &&
    Object.values(raw).some((v) => typeof v === 'string' && v.startsWith(SECRET_PLAIN_PREFIX))
  ) {
    raw['secrets.allowPlaintextFallback'] = true
    changed = true
  }

  // Drop anything still unrecognised, since validation would reject it on write. Stored secrets
  // are kept: settings.json is shared by every build, and an older build must not wipe an API key
  // a newer one saved.
  for (const key of Object.keys(raw)) {
    if (isStoredSecretValue(raw[key])) continue
    if (PRESERVED_LEGACY_KEYS.has(key)) continue
    if (!SETTINGS_METADATA.some((m) => m.key === key)) {
      delete raw[key]
      changed = true
    }
  }

  return changed
}
