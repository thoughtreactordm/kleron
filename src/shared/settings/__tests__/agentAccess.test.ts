import { describe, expect, it } from 'vitest'
import {
  SECRET_SETTING_KEYS,
  SETTINGS_METADATA,
  getSettingMeta,
  isAgentVisibleSetting,
  isAgentWritableSetting,
  settingsTabBreadcrumb,
  validateSettingValue,
  type SettingAgentAccess
} from '@shared/settings'

// ---------------------------------------------------------------------------
// WS64-4 (Q8–Q9): agentAccess governance & security invariants.
// Mirrors `modes.test.ts`: guarantees every setting classifies its agent access
// level and prevents secrets or permission-relaxing keys from becoming writable.
// ---------------------------------------------------------------------------

const VALID_ACCESS_LEVELS: ReadonlySet<SettingAgentAccess> = new Set([
  'hidden',
  'read',
  'write-gated'
])

/**
 * Keys that weaken security boundaries, relax permissions, execute external
 * commands/binaries, redirect API keys/traffic to external hosts, or delete
 * data without confirmation. None of these may ever be marked `'write-gated'`.
 */
const NEVER_WRITABLE_KEYS = [
  // Permission-relaxing / approval bypasses
  'agents.delegator.allowBash',
  'agents.delegator.commandAllowlist',
  'agents.mcp.alwaysAllow',
  'agents.mcp.strictClaudeConfig',
  'agents.mcp.enabled',
  'agents.preview.control',
  'agents.preview.allowEvaluate',
  'agents.preview.allowInput',
  'chat.allowFafo',
  'chat.allowAutoPermission',
  'chat.permissionMode',
  'familiar.enabled',
  'familiar.connector.enabled',
  'familiar.connector.answerAsks',
  'widgets.allowBackends',
  'widgets.devMode',
  'workstreams.allowProjectOverride',
  // Sandboxes & secret storage
  'chat.codexSandbox',
  'chat.cursorSandbox',
  'secrets.allowPlaintextFallback',
  // External hosts / network allowlists / binary execution
  'openrouter.baseUrl',
  'vercelGateway.baseUrl',
  'ollama.baseUrl',
  'trackers.jira.baseUrl',
  'artifacts.networkAllowlist',
  'editor.externalCommand',
  'editor.externalArgs',
  'terminal.defaultShell',
  'chat.speech.stt.binaryPath',
  'chat.speech.stt.modelPath',
  // Destructive / confirmation bypasses / spend caps
  'general.skipDeleteConfirm',
  'general.confirmBeforeCheckout',
  'kanban.confirmCardDelete',
  'archive.kanban',
  'archive.wiki',
  'storage.historyRetentionDays',
  'chat.maxConversations',
  'agents.delegator.router.sessionBudgetUsd',
  'agents.delegator.router.dailyBudgetUsd',
  'familiar.squad.allowanceUsdPerWeek',
  // Kleron Remote: the gateway lets a paired device start agent turns here, and
  // the pin is the identity check that keeps a revoked login out (D4).
  'remote.enabled',
  'remote.pinTailnetUser'
] as const

/** Key-name patterns that strongly signal secrets/credentials. */
const SECRET_KEY_PATTERNS = [/apiKey/i, /\.token$/i, /password/i, /credential/i, /secret/i]

/** Key-name patterns that strongly signal permission/security/endpoint/binary controls. */
const SECURITY_KEY_PATTERNS = [
  /allowBash/i,
  /commandAllowlist/i,
  /allowFafo/i,
  /allowAutoPermission/i,
  /permissionMode/i,
  /alwaysAllow/i,
  /allowPlaintextFallback/i,
  /sandbox/i,
  /allowBackends/i,
  /allowEvaluate/i,
  /allowInput/i,
  /networkAllowlist/i,
  /baseUrl$/i,
  /externalCommand/i,
  /externalArgs/i,
  /defaultShell/i,
  /binaryPath/i,
  /modelPath/i,
  /skipDeleteConfirm/i,
  /strictClaudeConfig/i,
  /answerAsks/i,
  /allowProjectOverride/i,
  /brutalMode$/i
]

describe('agentAccess governance (WS64-4)', () => {
  it('assigns a valid agentAccess level to every setting in SETTINGS_METADATA', () => {
    const invalid = SETTINGS_METADATA.filter((m) => !VALID_ACCESS_LEVELS.has(m.agentAccess)).map(
      (m) => m.key
    )
    expect(invalid).toEqual([])
  })

  it('marks every secret setting strictly hidden (never visible or writable)', () => {
    for (const key of SECRET_SETTING_KEYS) {
      const meta = getSettingMeta(key)
      expect(meta, `missing metadata for secret key ${key}`).toBeDefined()
      expect(meta!.agentAccess, key).toBe('hidden')
      expect(isAgentVisibleSetting(meta!), key).toBe(false)
      expect(isAgentWritableSetting(meta!), key).toBe(false)
    }

    const flaggedSecret = SETTINGS_METADATA.filter((m) => m.secret)
    expect(flaggedSecret.length).toBeGreaterThan(0)
    for (const meta of flaggedSecret) {
      expect(meta.agentAccess, meta.key).toBe('hidden')
    }
  })

  it('never marks secret-like keys as write-gated', () => {
    const violations = SETTINGS_METADATA.filter(
      (m) => SECRET_KEY_PATTERNS.some((re) => re.test(m.key)) && m.agentAccess === 'write-gated'
    ).map((m) => m.key)
    expect(violations).toEqual([])
  })

  it('never marks security, permission-relaxing, external-endpoint, or destructive keys as write-gated', () => {
    for (const key of NEVER_WRITABLE_KEYS) {
      const meta = getSettingMeta(key)
      expect(meta, `expected metadata for guarded key ${key}`).toBeDefined()
      expect(meta!.agentAccess, `${key} must not be write-gated`).not.toBe('write-gated')
      expect(isAgentWritableSetting(meta!), key).toBe(false)
    }

    const patternViolations = SETTINGS_METADATA.filter(
      (m) => SECURITY_KEY_PATTERNS.some((re) => re.test(m.key)) && m.agentAccess === 'write-gated'
    ).map((m) => m.key)
    expect(patternViolations).toEqual([])
  })

  it('never marks unvalidated record-typed or internal hidden keys (except experience.mode) as write-gated', () => {
    // Only schema-validated record keys (`theme.overrides` via `validateThemeOverrides`) may be write-gated.
    const VALIDATED_WRITABLE_RECORD_KEYS = new Set(['theme.overrides'])
    const recordWritable = SETTINGS_METADATA.filter(
      (m) =>
        m.valueType === 'record' &&
        m.agentAccess === 'write-gated' &&
        !VALIDATED_WRITABLE_RECORD_KEYS.has(m.key)
    ).map((m) => m.key)
    expect(recordWritable).toEqual([])

    const hiddenWritable = SETTINGS_METADATA.filter(
      (m) => m.hidden && m.key !== 'experience.mode' && m.agentAccess === 'write-gated'
    ).map((m) => m.key)
    expect(hiddenWritable).toEqual([])
  })

  it('keeps safe UX, editor, theme, layout, and experience-mode keys write-gated', () => {
    const expectedWritable = [
      'experience.mode',
      'chat.defaultModel',
      'appearance.colorMode',
      'appearance.polish.depth',
      'appearance.polish.sheen',
      'appearance.polish.glass',
      'appearance.polish.glassCanvas',
      'appearance.polish.glassCanvasOpacity',
      'appearance.hubBackdrop',
      'theme.name',
      'theme.darkSurface',
      'theme.overrides',
      'theme.customCssEnabled',
      'theme.customCss',
      'editor.fontSize',
      'editor.fontFamily',
      'editor.tabSize',
      'editor.formatOnSave',
      'workspace.chatToEditKeepChat',
      'workspace.editToChatFocusLatest',
      'panels.enabled.terminal'
    ] as const

    for (const key of expectedWritable) {
      const meta = getSettingMeta(key)
      expect(meta, key).toBeDefined()
      expect(meta!.agentAccess, key).toBe('write-gated')
      expect(isAgentVisibleSetting(meta!), key).toBe(true)
      expect(isAgentWritableSetting(meta!), key).toBe(true)
    }
  })
})

describe('agentAccess helpers', () => {
  it('builds Settings tab breadcrumbs from SETTINGS_SECTIONS', () => {
    expect(settingsTabBreadcrumb(getSettingMeta('agents.delegator.allowBash')!)).toBe(
      'Settings → Delegation'
    )
    expect(settingsTabBreadcrumb(getSettingMeta('theme.name')!)).toBe('Settings → Appearance')
  })

  it('validates types, numeric finiteness/bounds, and enums', () => {
    expect(validateSettingValue('editor.fontSize', 14)).toBeNull()
    expect(validateSettingValue('editor.fontSize', Number.NaN)).toContain('expected number')
    expect(validateSettingValue('editor.fontSize', Number.POSITIVE_INFINITY)).toContain(
      'expected number'
    )
    expect(validateSettingValue('editor.fontSize', 2)).toContain('must be >=')
    expect(validateSettingValue('editor.fontSize', 999)).toContain('must be <=')
    expect(validateSettingValue('appearance.colorMode', 'dark')).toBeNull()
    expect(validateSettingValue('appearance.colorMode', 'neon')).toContain('must be one of')
    expect(validateSettingValue('editor.formatOnSave', 'yes')).toContain('expected boolean')
  })

  it('supports nullable string settings like theme.activeCustomId', () => {
    const meta = getSettingMeta('theme.activeCustomId')
    expect(meta?.agentAccess).toBe('write-gated')
    expect(isAgentWritableSetting(meta!)).toBe(true)
    expect(validateSettingValue('theme.activeCustomId', null)).toBeNull()
    expect(validateSettingValue('theme.activeCustomId', 'midnight')).toBeNull()
    expect(validateSettingValue('theme.activeCustomId', 123)).toContain('expected string')
    expect(validateSettingValue('theme.name', null)).toContain('expected string')
  })

  it('validates theme.customCss size/NUL constraints and theme.overrides token safety', () => {
    expect(validateSettingValue('theme.customCss', ':root { --ui-radius: 0.5rem; }')).toBeNull()
    expect(validateSettingValue('theme.customCss', '')).toBeNull()
    expect(validateSettingValue('theme.customCss', 'a'.repeat(128 * 1024 + 1))).toContain('128 KB')
    expect(validateSettingValue('theme.customCss', 'body {}\0')).toContain('null bytes')

    expect(
      validateSettingValue('theme.overrides', {
        'shape.radius': '0.5rem',
        'color.primary': { mode: 'seed', seed: '#6366f1' }
      })
    ).toBeNull()
    expect(
      validateSettingValue('theme.overrides', {
        'shape.radius': '0.5rem; } body { display: none'
      })
    ).toContain('safe non-empty string')
    expect(
      validateSettingValue('theme.overrides', {
        'color.primary': { mode: 'invalid' }
      })
    ).toContain('invalid color ramp')
    expect(validateSettingValue('theme.overrides', ['not-an-object'])).toContain('expected object')
  })
})
