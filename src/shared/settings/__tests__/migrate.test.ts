import { describe, it, expect } from 'vitest'
import {
  SETTINGS_DEFAULTS,
  SETTINGS_METADATA,
  legacyBriefSchedule,
  migrateStoredSettings,
  redactSecrets
} from '@shared/settings'

// A settings.json written against the legacy editor schema must keep booting. These cover a key
// that no longer exists, a pair merged into one key, an enum that became a boolean, and that
// whatever comes out stays writable.

/** A settings.json as an pre-WS15-9 profile would have had it on disk. */
function legacyProfile(): Record<string, unknown> {
  return {
    'appearance.editorMatchUI': true,
    'editor.fontSize': 15,
    'editor.theme': 'monokai',
    'editor.minimap': false,
    'editor.stickyScroll': false,
    'editor.cursorStyle': 'block',
    'editor.bracketPairColorization': false,
    'editor.guides.bracketPairs': false,
    'editor.linkedEditing': true,
    'editor.formatOnType': true,
    'editor.mouseWheelZoom': true,
    'editor.smoothScrolling': true,
    'editor.snippetSuggestions': 'top',
    'editor.parameterHints': false,
    'editor.inlayHints': 'offUnlessPressed',
    'editor.autoClosingBrackets': 'always',
    'editor.autoClosingQuotes': 'always',
    'editor.matchBrackets': 'near',
    'editor.wordWrap': 'bounded',
    'editor.renderWhitespace': 'boundary',
    'editor.cursorBlinking': 'phase',
    'editor.acceptSuggestionOnEnter': 'smart',
    'editor.tabCompletion': 'onlySnippets',
    'editor.wordBasedSuggestions': 'allDocuments',
    'terminal.fontSize': 13
  }
}

describe('migrateStoredSettings', () => {
  it('reports no change for a profile already on the current schema', () => {
    const raw: Record<string, unknown> = { 'editor.fontSize': 15, 'editor.wordWrap': 'on' }
    expect(migrateStoredSettings(raw)).toBe(false)
    expect(raw).toEqual({ 'editor.fontSize': 15, 'editor.wordWrap': 'on' })
  })

  it('turns every plan-usage login switch off for a user who had the old one off', () => {
    const raw: Record<string, unknown> = {
      'usage.readCliLogins': false,
      'usage.readLogin.codex': true
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    // An explicit per-brand choice already saved wins over the migrated off.
    expect(raw).toEqual({
      'usage.readLogin.claude': false,
      'usage.readLogin.codex': true,
      'usage.readLogin.antigravity': false
    })
  })

  it('drops the old plan-usage login switch when it was on, leaving the defaults', () => {
    const raw: Record<string, unknown> = { 'usage.readCliLogins': true }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw).toEqual({})
  })

  it('reports no change for an empty (fresh) profile', () => {
    const raw: Record<string, unknown> = {}
    expect(migrateStoredSettings(raw)).toBe(false)
    expect(raw).toEqual({})
  })

  it('drops every key the CodeMirror editor cannot honour', () => {
    const raw = legacyProfile()
    expect(migrateStoredSettings(raw)).toBe(true)

    for (const key of [
      'appearance.editorMatchUI',
      'editor.theme',
      'editor.minimap',
      'editor.stickyScroll',
      'editor.cursorStyle',
      'editor.bracketPairColorization',
      'editor.guides.bracketPairs',
      'editor.linkedEditing',
      'editor.formatOnType',
      'editor.mouseWheelZoom',
      'editor.smoothScrolling',
      'editor.snippetSuggestions',
      'editor.parameterHints',
      'editor.inlayHints'
    ]) {
      expect(raw, key).not.toHaveProperty(key)
    }
  })

  it('keeps settings that were never part of the prune', () => {
    const raw = legacyProfile()
    migrateStoredSettings(raw)
    expect(raw['editor.fontSize']).toBe(15)
    expect(raw['terminal.fontSize']).toBe(13)
  })

  it('merges the auto-closing pair into one boolean', () => {
    const raw = legacyProfile()
    migrateStoredSettings(raw)
    expect(raw['editor.autoClosingPairs']).toBe(true)
    expect(raw).not.toHaveProperty('editor.autoClosingBrackets')
    expect(raw).not.toHaveProperty('editor.autoClosingQuotes')
  })

  it('only turns auto-closing off when both halves were off', () => {
    const bothOff: Record<string, unknown> = {
      'editor.autoClosingBrackets': 'never',
      'editor.autoClosingQuotes': 'never'
    }
    migrateStoredSettings(bothOff)
    expect(bothOff['editor.autoClosingPairs']).toBe(false)

    const oneOff: Record<string, unknown> = {
      'editor.autoClosingBrackets': 'never',
      'editor.autoClosingQuotes': 'languageDefined'
    }
    migrateStoredSettings(oneOff)
    expect(oneOff['editor.autoClosingPairs']).toBe(true)
  })

  it('carries intent across the enums that became booleans', () => {
    const raw = legacyProfile()
    migrateStoredSettings(raw)

    // 'near' highlighted brackets, so it stays on; 'never' would not.
    expect(raw['editor.matchBrackets']).toBe(true)
    expect(raw['editor.acceptSuggestionOnEnter']).toBe(true)
    expect(raw['editor.tabCompletion']).toBe(true)
    expect(raw['editor.wordBasedSuggestions']).toBe(true)

    const off: Record<string, unknown> = {
      'editor.matchBrackets': 'never',
      'editor.tabCompletion': 'off',
      'editor.wordBasedSuggestions': 'off'
    }
    migrateStoredSettings(off)
    expect(off['editor.matchBrackets']).toBe(false)
    expect(off['editor.tabCompletion']).toBe(false)
    expect(off['editor.wordBasedSuggestions']).toBe(false)
  })

  it('folds the dropped enum states onto the surviving ones', () => {
    const raw = legacyProfile()
    migrateStoredSettings(raw)
    expect(raw['editor.wordWrap']).toBe('on')
    expect(raw['editor.renderWhitespace']).toBe('trailing')
    expect(raw['editor.cursorBlinking']).toBe('blink')
  })

  it('leaves surviving enum states alone', () => {
    const raw: Record<string, unknown> = {
      'editor.wordWrap': 'off',
      'editor.renderWhitespace': 'all',
      'editor.cursorBlinking': 'solid'
    }
    expect(migrateStoredSettings(raw)).toBe(false)
    expect(raw['editor.wordWrap']).toBe('off')
    expect(raw['editor.renderWhitespace']).toBe('all')
    expect(raw['editor.cursorBlinking']).toBe('solid')
  })

  it('drops keys that are not in the schema at all', () => {
    const raw: Record<string, unknown> = { 'editor.notAThing': true, 'editor.fontSize': 15 }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw).toEqual({ 'editor.fontSize': 15 })
  })

  // The three per-language LSP booleans became one list of disabled server ids. A stored `false`
  // (don't run this server) has to survive as the right id, and the retired keys must not linger.
  it('folds a disabled legacy LSP server onto editor.lsp.disabled by its id', () => {
    const raw: Record<string, unknown> = { 'editor.lsp.rust': false }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['editor.lsp.disabled']).toEqual(['rust-analyzer'])
    expect(raw).not.toHaveProperty('editor.lsp.rust')
  })

  it('maps each legacy LSP key to its server id', () => {
    const raw: Record<string, unknown> = {
      'editor.lsp.typescript': false,
      'editor.lsp.vue': false,
      'editor.lsp.rust': false
    }
    migrateStoredSettings(raw)
    expect(raw['editor.lsp.disabled']).toEqual(['typescript', 'vue', 'rust-analyzer'])
  })

  it('adds no disabled entry when every legacy LSP server was on', () => {
    const raw: Record<string, unknown> = {
      'editor.lsp.typescript': true,
      'editor.lsp.vue': true,
      'editor.lsp.rust': true
    }
    // The keys still leave the schema, so this is a change — but nothing is
    // disabled, which is the default and needs no key.
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw).not.toHaveProperty('editor.lsp.disabled')
    expect(raw).not.toHaveProperty('editor.lsp.rust')
  })

  it('leaves an already-migrated editor.lsp.disabled untouched', () => {
    const raw: Record<string, unknown> = { 'editor.lsp.disabled': ['vue'] }
    expect(migrateStoredSettings(raw)).toBe(false)
    expect(raw['editor.lsp.disabled']).toEqual(['vue'])
  })

  it('renames the draft Agent Mode settings onto Editor Mode', () => {
    const raw: Record<string, unknown> = {
      'layout.defaultMode': 'agent',
      'layout.agentCustomLayouts': { Mine: { panels: {} } }
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['layout.defaultMode']).toBe('editor')
    expect(raw['layout.editorCustomLayouts']).toEqual({ Mine: { panels: {} } })
    expect(raw).not.toHaveProperty('layout.agentCustomLayouts')
  })

  it('leaves every migrated value valid against its metadata', () => {
    const raw = legacyProfile()
    migrateStoredSettings(raw)

    for (const [key, value] of Object.entries(raw)) {
      const meta = SETTINGS_METADATA.find((m) => m.key === key)
      expect(meta, `${key} survived migration but is not in the schema`).toBeDefined()
      expect(typeof value, `${key} has the wrong runtime type`).toBe(
        typeof SETTINGS_DEFAULTS[key as keyof typeof SETTINGS_DEFAULTS]
      )
      if (meta?.valueType === 'string' && meta.enum) {
        expect(meta.enum, `${key} migrated to a state the schema rejects`).toContain(value)
      }
    }
  })
})

// settings.json is shared by every build (branches, worktrees). An older build
// that doesn't know a newer secret key must not sweep the stored API key away.
describe('unrecognised-key sweep vs stored secrets', () => {
  it('keeps unknown keys holding a SecretsService value, drops other unknown keys', () => {
    const raw: Record<string, unknown> = {
      'future.apiKey': 'enc:v1:QUJD',
      'other.apiKey': 'plain:v1:sk-test',
      'future.flag': true
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw).toEqual({
      'future.apiKey': 'enc:v1:QUJD',
      'other.apiKey': 'plain:v1:sk-test',
      // The plaintext value also keeps the fallback on.
      'secrets.allowPlaintextFallback': true
    })
  })

  it('redacts stored secret values under unknown keys', () => {
    const out = redactSecrets({
      'openrouter.apiKey': 'plain:v1:sk-a',
      'future.apiKey': 'enc:v1:QUJD',
      'chat.fontSize': 14
    })
    expect(out).toEqual({ 'openrouter.apiKey': '', 'future.apiKey': '', 'chat.fontSize': 14 })
  })
})

// The plaintext fallback defaults off, but an install with keys already saved under it keeps it
// on.
describe('plaintext fallback default', () => {
  it('defaults off', () => {
    expect(SETTINGS_DEFAULTS['secrets.allowPlaintextFallback']).toBe(false)
  })

  it('turns the fallback on for an install holding plain:v1: keys', () => {
    const raw: Record<string, unknown> = { 'openrouter.apiKey': 'plain:v1:sk-or' }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['secrets.allowPlaintextFallback']).toBe(true)
    expect(raw['openrouter.apiKey']).toBe('plain:v1:sk-or')
  })

  it('leaves encrypted-only installs on the new default', () => {
    const raw: Record<string, unknown> = { 'openrouter.apiKey': 'enc:v1:QUJD' }
    expect(migrateStoredSettings(raw)).toBe(false)
    expect('secrets.allowPlaintextFallback' in raw).toBe(false)
  })

  it('keeps an explicit choice', () => {
    const raw: Record<string, unknown> = {
      'openrouter.apiKey': 'plain:v1:sk-or',
      'secrets.allowPlaintextFallback': false
    }
    expect(migrateStoredSettings(raw)).toBe(false)
    expect(raw['secrets.allowPlaintextFallback']).toBe(false)
  })
})

// The single smart-routing ladder and its knobs became the Default routing profile.
describe('legacy smart-routing keys → routing profiles', () => {
  it('folds the ladder and knobs into the Default profile and drops the old keys', () => {
    const raw: Record<string, unknown> = {
      'agents.delegator.router.enabled': true,
      'agents.delegator.router.ladder': { local: ['ollama:qwen3:8b'], cheap: ['claude:haiku'] },
      'agents.delegator.router.confidenceThreshold': 0.4,
      'agents.delegator.router.peerCap': false
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw).toEqual({
      'agents.delegator.router.enabled': true,
      'agents.delegator.router.profiles': {
        default: {
          name: 'Default',
          description: '',
          ladder: { local: ['ollama:qwen3:8b'], cheap: ['claude:haiku'], standard: [], strong: [] },
          confidenceThreshold: 0.4,
          preferLocal: true,
          peerCap: false,
          escalateOnFailure: true,
          minTier: 'local'
        }
      }
    })
  })

  it('never overwrites profiles that already exist', () => {
    const profiles = { fast: { name: 'Fast' } }
    const raw: Record<string, unknown> = {
      'agents.delegator.router.profiles': profiles,
      'agents.delegator.router.preferLocal': false
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw).toEqual({ 'agents.delegator.router.profiles': profiles })
  })
})

describe('legacy appearance keys → theme token layer', () => {
  it('turns customised palette picks into ramp overrides', () => {
    const raw: Record<string, unknown> = {
      'appearance.primaryColor': 'violet',
      'appearance.secondaryColor': 'sky',
      'appearance.neutralColor': 'zinc'
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['theme.overrides']).toEqual({
      'color.primary': { mode: 'palette', palette: 'violet' },
      'color.neutral': { mode: 'palette', palette: 'zinc' }
    })
  })

  it('carries the font, text scale and radius over in token units', () => {
    const raw: Record<string, unknown> = {
      'appearance.uiFont': 'Inter',
      'appearance.uiFontScale': 1.25,
      'appearance.uiRadius': 0.5
    }
    migrateStoredSettings(raw)
    expect(raw['theme.overrides']).toEqual({
      'type.body.family': 'Inter, "Nunito Sans Variable", sans-serif',
      'type.heading.family': 'Inter, "Nunito Sans Variable", sans-serif',
      'type.baseSize': '1.25rem',
      'shape.radius': '0.5rem'
    })
  })

  it('migrates a default-only profile to an empty override map', () => {
    const raw: Record<string, unknown> = {
      'appearance.primaryColor': 'amber',
      'appearance.uiRadius': 0.25,
      'appearance.oledMode': false
    }
    migrateStoredSettings(raw)
    expect(raw['theme.overrides']).toEqual({})
    expect(raw).not.toHaveProperty('theme.darkSurface')
  })

  it('maps dim and OLED onto one dark-surface choice, dim winning', () => {
    const both: Record<string, unknown> = {
      'appearance.dimMode': true,
      'appearance.oledMode': true
    }
    migrateStoredSettings(both)
    expect(both['theme.darkSurface']).toBe('dim')

    const oled: Record<string, unknown> = { 'appearance.oledMode': true }
    migrateStoredSettings(oled)
    expect(oled['theme.darkSurface']).toBe('oled')
  })

  it('never replaces an override map that already exists', () => {
    const authored = { 'surface.base': 'oklch(20% 0 0)' }
    const raw: Record<string, unknown> = {
      'appearance.primaryColor': 'violet',
      'theme.overrides': authored
    }
    migrateStoredSettings(raw)
    expect(raw['theme.overrides']).toBe(authored)
  })

  it('keeps the legacy keys on disk for builds that predate the token layer', () => {
    const raw: Record<string, unknown> = { 'appearance.primaryColor': 'violet' }
    migrateStoredSettings(raw)
    expect(raw['appearance.primaryColor']).toBe('violet')
    // ...and does not keep re-migrating them on every launch.
    expect(migrateStoredSettings(raw)).toBe(false)
  })
})

// Experience modes (Lite / Nimble / Advanced) were retired in Hub 2.0.
describe('experience mode retirement & preset rename migration', () => {
  it('drops experience.mode while preserving all explicit user-saved setting overrides', () => {
    const raw: Record<string, unknown> = {
      'onboarding.completed': true,
      'experience.mode': 'lite',
      'editor.fontSize': 16,
      'panels.enabled.terminal': false,
      'chat.allowFafo': false,
      'theme.name': 'nord'
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw).not.toHaveProperty('experience.mode')
    expect(raw).toEqual({
      'onboarding.completed': true,
      'editor.fontSize': 16,
      'panels.enabled.terminal': false,
      'chat.allowFafo': false,
      'theme.name': 'nord'
    })
    expect(migrateStoredSettings(raw)).toBe(false)
  })

  it('does not add experience.mode for installs that completed onboarding', () => {
    const raw: Record<string, unknown> = { 'onboarding.completed': true }
    expect(migrateStoredSettings(raw)).toBe(false)
    expect(raw).not.toHaveProperty('experience.mode')
  })

  it('migrates layout.activePreset Orchestration to Standard and renames preset.orchestration shortcut', () => {
    const raw: Record<string, unknown> = {
      'layout.activePreset': 'Orchestration',
      shortcuts: { 'preset.orchestration': 'ctrl_alt_9', 'terminal.toggle': 'ctrl_`' }
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['layout.activePreset']).toBe('Standard')
    expect(raw['shortcuts']).toEqual({
      'preset.standard': 'ctrl_alt_9',
      'terminal.toggle': 'ctrl_`'
    })
    expect(migrateStoredSettings(raw)).toBe(false)
  })

  it('leaves non-Orchestration layout.activePreset values untouched', () => {
    const raw: Record<string, unknown> = { 'layout.activePreset': 'Agentic' }
    expect(migrateStoredSettings(raw)).toBe(false)
    expect(raw['layout.activePreset']).toBe('Agentic')
  })
})

describe('Markdown → Prose panel rename', () => {
  const markdownPreset = {
    grid: {
      root: { type: 'leaf', data: { id: '1', views: ['markdown'], activeView: 'markdown' } },
      width: 800,
      height: 600,
      orientation: 'HORIZONTAL'
    },
    panels: {
      markdown: { id: 'markdown', contentComponent: 'markdownPanel', title: 'Markdown' }
    }
  }

  it('moves custom presets onto the prose panel', () => {
    const raw: Record<string, unknown> = { 'layout.customLayouts': { Writing: markdownPreset } }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['layout.customLayouts']).toEqual({
      Writing: {
        ...markdownPreset,
        grid: {
          ...markdownPreset.grid,
          root: { type: 'leaf', data: { id: '1', views: ['prose'], activeView: 'prose' } }
        },
        panels: { prose: { id: 'prose', contentComponent: 'prosePanel', title: 'Prose' } }
      }
    })
    expect(migrateStoredSettings(raw)).toBe(false)
  })

  it('keeps a rebound Markdown shortcut on the Prose toggle', () => {
    const raw: Record<string, unknown> = { shortcuts: { 'markdown.toggle': 'ctrl_alt_p' } }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['shortcuts']).toEqual({ 'prose.toggle': 'ctrl_alt_p' })
  })

  it('moves the Ouro Codex env id to Artifacts and drops the other Ouro keys', () => {
    const raw: Record<string, unknown> = {
      'ouro.codexCloudEnvId': 'env_123',
      'ouro.maxIterations': 5,
      'panels.enabled.ouro': false,
      shortcuts: { 'ouro.checkpoint.approve': 'ctrl_enter', 'prose.toggle': 'ctrl_alt_p' }
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['artifacts.codexCloudEnvId']).toBe('env_123')
    expect(raw).not.toHaveProperty('ouro.codexCloudEnvId')
    expect(raw).not.toHaveProperty('ouro.maxIterations')
    expect(raw).not.toHaveProperty('panels.enabled.ouro')
    expect(raw['shortcuts']).toEqual({ 'prose.toggle': 'ctrl_alt_p' })
  })

  it('keeps an Artifacts Codex env id the user already set', () => {
    const raw: Record<string, unknown> = {
      'ouro.codexCloudEnvId': 'env_old',
      'artifacts.codexCloudEnvId': 'env_new'
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['artifacts.codexCloudEnvId']).toBe('env_new')
    expect(raw).not.toHaveProperty('ouro.codexCloudEnvId')
  })

  it("moves Familiar's desktop-notifications switch to the familiar notification type", () => {
    const raw: Record<string, unknown> = { 'familiar.desktopNotifications': false }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['notifications.os.familiar']).toBe(false)
    expect(raw).not.toHaveProperty('notifications.os.attention')
    expect(raw).not.toHaveProperty('familiar.desktopNotifications')
  })

  it('keeps a familiar notification switch the user already set', () => {
    const raw: Record<string, unknown> = {
      'familiar.desktopNotifications': false,
      'notifications.os.familiar': true
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['notifications.os.familiar']).toBe(true)
    expect(raw).not.toHaveProperty('familiar.desktopNotifications')
  })

  it('moves the toast position out of Wellbeing', () => {
    const raw: Record<string, unknown> = { 'wellbeing.toastPosition': 'top-left' }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['notifications.toastPosition']).toBe('top-left')
    expect(raw).not.toHaveProperty('wellbeing.toastPosition')
  })

  it('keeps a notifications toast position the user already set', () => {
    const raw: Record<string, unknown> = {
      'wellbeing.toastPosition': 'top-left',
      'notifications.toastPosition': 'bottom-center'
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['notifications.toastPosition']).toBe('bottom-center')
    expect(raw).not.toHaveProperty('wellbeing.toastPosition')
  })

  it("moves Familiar's ntfy relay to the notifications layer, secrets and all", () => {
    const raw: Record<string, unknown> = {
      'familiar.push.enabled': true,
      'familiar.push.approval': false,
      'familiar.push.parked': true,
      'familiar.push.finished': false,
      'familiar.push.brief': false,
      'familiar.push.server': 'enc:v1:c2VydmVy',
      'familiar.push.topic': 'enc:v1:dG9waWM=',
      'familiar.push.token': 'plain:v1:tk'
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw).toEqual({
      'notifications.ntfy.enabled': true,
      // Familiar pushed whatever the window showed.
      'notifications.ntfy.when': 'always',
      'notifications.ntfy.attention': true,
      'notifications.ntfy.familiar': false,
      'notifications.ntfy.server': 'enc:v1:c2VydmVy',
      'notifications.ntfy.topic': 'enc:v1:dG9waWM=',
      'notifications.ntfy.token': 'plain:v1:tk',
      // A plain:v1: value keeps the fallback on.
      'secrets.allowPlaintextFallback': true
    })
  })

  it('leaves ntfy.when at its default when Familiar push was off', () => {
    const raw: Record<string, unknown> = {
      'familiar.push.enabled': false,
      'familiar.push.topic': 'enc:v1:dG9waWM='
    }
    migrateStoredSettings(raw)
    expect(raw).toEqual({
      'notifications.ntfy.enabled': false,
      'notifications.ntfy.topic': 'enc:v1:dG9waWM='
    })
  })

  it('reads an absent push event switch as its old default, on', () => {
    const raw: Record<string, unknown> = { 'familiar.push.approval': false }
    migrateStoredSettings(raw)
    expect(raw['notifications.ntfy.attention']).toBe(true)
    expect(raw).not.toHaveProperty('notifications.ntfy.familiar')
    const both: Record<string, unknown> = {
      'familiar.push.approval': false,
      'familiar.push.parked': false
    }
    migrateStoredSettings(both)
    expect(both['notifications.ntfy.attention']).toBe(false)
  })

  it('keeps ntfy settings the user already set', () => {
    const raw: Record<string, unknown> = {
      'familiar.push.enabled': true,
      'familiar.push.topic': 'enc:v1:b2xk',
      'notifications.ntfy.when': 'away',
      'notifications.ntfy.topic': 'enc:v1:bmV3'
    }
    migrateStoredSettings(raw)
    expect(raw['notifications.ntfy.when']).toBe('away')
    expect(raw['notifications.ntfy.topic']).toBe('enc:v1:bmV3')
    expect(raw).not.toHaveProperty('familiar.push.topic')
  })

  it('drops the removed Explorer Insights model override and keeps the rest', () => {
    const raw: Record<string, unknown> = {
      'ollama.models': { insights: 'llama3', tabNaming: 'qwen3' }
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['ollama.models']).toEqual({ tabNaming: 'qwen3' })
  })
})

// The squad replaced the old Familiar.

describe('migrateStoredSettings — the old Familiar', () => {
  it('converts its limits into the squad keys and drops the rest', () => {
    const raw: Record<string, unknown> = {
      'familiar.enabled': true,
      'familiar.closeToTray': false,
      'familiar.name': 'Kleron',
      'familiar.role': 'Keeps things moving',
      'familiar.maxConcurrentRuns': 3,
      'familiar.defaultDailyCapUsd': 2,
      'familiar.runTimeoutMinutes': 20,
      'familiar.chain.retries': 2,
      'familiar.chain.checkTimeoutMinutes': 30,
      'familiar.approvalExpiryHours': 12,
      'familiar.brief.enabled': false,
      'familiar.timeline.liveDefault': false,
      'familiar.connector.detail': 'counts'
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw).toEqual({
      'familiar.enabled': true,
      'familiar.closeToTray': false,
      'familiar.squad.maxConcurrent': 3,
      // A per-day cap per access becomes the squad's per week.
      'familiar.squad.allowanceUsdPerWeek': 14,
      // Retries after the first become tries in all.
      'familiar.squad.maxTries': 3
    })
  })

  it("drops its shortcut overrides and keeps everyone else's", () => {
    const raw: Record<string, unknown> = {
      shortcuts: { 'familiar.openInbox': 'ctrl_alt_o', 'agents.toggle': 'ctrl_alt_a' }
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw.shortcuts).toEqual({ 'agents.toggle': 'ctrl_alt_a' })
  })

  it('keeps a squad value picked since', () => {
    const raw: Record<string, unknown> = {
      'familiar.maxConcurrentRuns': 4,
      'familiar.squad.maxConcurrent': 1
    }
    migrateStoredSettings(raw)
    expect(raw).toEqual({ 'familiar.squad.maxConcurrent': 1 })
  })

  it("drops the chat app's old event switches and keeps Answer Asks", () => {
    const raw: Record<string, unknown> = {
      'familiar.connector.approval': true,
      'familiar.connector.parked': false,
      'familiar.connector.events': ['needs-you', 'brief', 'done'],
      'familiar.connector.allowApprove': false
    }
    migrateStoredSettings(raw)
    // The squad's event set starts at its defaults, "needs you" only.
    expect(raw).toEqual({ 'familiar.connector.answerAsks': false })
  })
})

describe('legacyBriefSchedule', () => {
  it('spells the old brief as a squad schedule', () => {
    expect(legacyBriefSchedule({ 'familiar.brief.time': '07:30' })).toBe('weekdays 07:30')
    expect(
      legacyBriefSchedule({
        'familiar.brief.weekdays': ['wed', 'mon'],
        'familiar.brief.time': '09:15'
      })
    ).toBe('mon,wed 09:15')
    expect(
      legacyBriefSchedule({
        'familiar.brief.weekdays': ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
      })
    ).toBe('daily 08:00')
  })

  it("is null when there's nothing to move", () => {
    expect(legacyBriefSchedule({})).toBeNull()
    // The old default is what Orin ships with.
    expect(legacyBriefSchedule({ 'familiar.brief.time': '08:00' })).toBeNull()
    expect(legacyBriefSchedule({ 'familiar.brief.weekdays': [] })).toBeNull()
  })
})

describe('migrateStoredSettings — Kanban overhaul (WS51-1)', () => {
  it('migrates legacy kanban.cardDensity presets into kanban.cardProperties', () => {
    const compact: Record<string, unknown> = { 'kanban.cardDensity': 'compact' }
    expect(migrateStoredSettings(compact)).toBe(true)
    expect(compact['kanban.cardDensity']).toBeUndefined()
    expect(compact['kanban.cardProperties']).toMatchObject({
      priority: true,
      signals: true,
      live: true,
      labels: false,
      excerpt: false
    })

    const comfortable: Record<string, unknown> = { 'kanban.cardDensity': 'comfortable' }
    expect(migrateStoredSettings(comfortable)).toBe(true)
    expect(comfortable['kanban.cardProperties']).toMatchObject({
      id: true,
      workstream: true,
      labels: true,
      excerpt: false
    })

    const detailed: Record<string, unknown> = { 'kanban.cardDensity': 'detailed' }
    expect(migrateStoredSettings(detailed)).toBe(true)
    expect(detailed['kanban.cardProperties']).toMatchObject({
      id: true,
      wave: true,
      ticket: true,
      excerpt: true
    })
  })

  it('preserves existing kanban.cardProperties when legacy cardDensity is also present', () => {
    const custom = {
      id: true,
      workstream: false,
      priority: true,
      signals: true,
      live: true,
      labels: false,
      pr: false,
      wave: false,
      ticket: false,
      agent: false,
      excerpt: true
    }
    const raw: Record<string, unknown> = {
      'kanban.cardDensity': 'compact',
      'kanban.cardProperties': custom
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['kanban.cardDensity']).toBeUndefined()
    expect(raw['kanban.cardProperties']).toEqual(custom)
  })

  it('migrates kanban.viewMode streams to list, drops sidePanelWidth and obsolete streams table keys, and renames shortcut', () => {
    const raw: Record<string, unknown> = {
      'kanban.viewMode': 'streams',
      'kanban.sidePanelWidth': 420,
      'workstreams.streamsColumns': { repo: true },
      'workstreams.streamsSort': { id: 'priority', desc: true },
      'workstreams.streamsPinning': { left: ['title'], right: [] },
      shortcuts: { 'kanban.toggleStreamsView': 'ctrl_alt_l' }
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['kanban.viewMode']).toBe('list')
    expect(raw['kanban.sidePanelWidth']).toBeUndefined()
    expect(raw['workstreams.streamsColumns']).toBeUndefined()
    expect(raw['workstreams.streamsSort']).toBeUndefined()
    expect(raw['workstreams.streamsPinning']).toBeUndefined()
    expect(raw['shortcuts']).toEqual({ 'kanban.toggleViewMode': 'ctrl_alt_l' })
    // Idempotent on second run.
    expect(migrateStoredSettings(raw)).toBe(false)
  })

  it.each([
    ['quiet', 'quiet', 'tight'],
    ['compact', 'compact', 'tight'],
    ['default', 'default', 'cozy'],
    ['verbose', 'verbose', 'cozy'],
    ['spacious', 'default', 'spacious']
  ])(
    'splits legacy chat.densityMode=%s into verbosity=%s and density=%s',
    (legacy, expectedVerbosity, expectedDensity) => {
      const raw: Record<string, unknown> = { 'chat.densityMode': legacy }
      expect(migrateStoredSettings(raw)).toBe(true)
      expect(raw['chat.densityMode']).toBeUndefined()
      expect(raw['chat.verbosityMode']).toBe(expectedVerbosity)
      expect(raw['chat.density']).toBe(expectedDensity)
      expect(migrateStoredSettings(raw)).toBe(false)
    }
  )

  it('does not overwrite already-set chat.verbosityMode or chat.density when dropping legacy chat.densityMode', () => {
    const raw: Record<string, unknown> = {
      'chat.densityMode': 'compact',
      'chat.verbosityMode': 'verbose',
      'chat.density': 'spacious'
    }
    expect(migrateStoredSettings(raw)).toBe(true)
    expect(raw['chat.densityMode']).toBeUndefined()
    expect(raw['chat.verbosityMode']).toBe('verbose')
    expect(raw['chat.density']).toBe('spacious')
  })
})
