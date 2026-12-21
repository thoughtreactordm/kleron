import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '' } }))

const state = vi.hoisted(() => ({
  mode: 'advanced' as 'unset' | 'lite' | 'nimble' | 'advanced',
  overrides: {} as Record<string, unknown>
}))

vi.mock('../../services/SettingsService', async () => {
  const { SETTINGS_DEFAULTS, resolveDefault, resolveModeDefaults, validateSettingValue } =
    await import('../../../shared/settings')
  return {
    settingsService: {
      getMode: () => state.mode,
      get: (key: keyof typeof SETTINGS_DEFAULTS) =>
        key in state.overrides ? state.overrides[key] : resolveDefault(key, state.mode),
      getAll: () => ({
        ...SETTINGS_DEFAULTS,
        ...resolveModeDefaults(state.mode),
        ...state.overrides
      }),
      set: (key: keyof typeof SETTINGS_DEFAULTS, value: unknown) => {
        const err = validateSettingValue(key, value)
        if (err) throw new Error(err)
        if (key === 'experience.mode') {
          state.mode = value as typeof state.mode
        }
        state.overrides[key] = value
      }
    }
  }
})

import { SECRET_SETTING_KEYS } from '../../../shared/settings'
import { KLERON_TOOLS, type KleronToolContext } from '../index'
import { changeSettings, getSettings } from '../workspace'

function makeCtx(
  decision: 'allow' | 'deny' = 'allow',
  feedback?: string
): {
  ctx: KleronToolContext
  decisions: { toolName: string; toolInput: Record<string, unknown>; message?: string }[]
} {
  const decisions: { toolName: string; toolInput: Record<string, unknown>; message?: string }[] = []
  const ctx: KleronToolContext = {
    conversationId: 'conv-1',
    brand: 'claude',
    emit: () => {},
    requestDecision: async (req) => {
      decisions.push({
        toolName: req.toolName,
        toolInput: req.toolInput,
        message: req.message
      })
      return {
        requestId: 'req-1',
        behavior: decision,
        message: feedback
      }
    }
  }
  return { ctx, decisions }
}

beforeEach(() => {
  state.mode = 'advanced'
  state.overrides = {}
})

describe('kleron_get_settings (WS64-4 / Q8–Q9)', () => {
  it('is registered in KLERON_TOOLS', () => {
    expect(KLERON_TOOLS.map((t) => t.name)).toContain('kleron_get_settings')
  })

  it('never returns any secret/hidden key even when queried directly by keys, query, or group', async () => {
    state.overrides['openrouter.apiKey'] = 'sk-secret-value-123'
    const { ctx } = makeCtx()

    // Explicit keys request
    const byKeys = await getSettings.handler({ keys: [...SECRET_SETTING_KEYS] }, ctx)
    expect(byKeys.isError).toBe(false)
    const keysData = JSON.parse(byKeys.content)
    expect(keysData.settings).toEqual([])
    expect(byKeys.content).not.toContain('sk-secret-value-123')
    expect(byKeys.content).not.toContain('openrouter.apiKey')

    // Broad query
    const byQuery = await getSettings.handler({ query: 'apiKey' }, ctx)
    const queryData = JSON.parse(byQuery.content)
    expect(queryData.settings).toEqual([])

    // Group filter
    const byGroup = await getSettings.handler({ group: 'providers' }, ctx)
    const groupData = JSON.parse(byGroup.content)
    const returnedKeys = groupData.settings.map((s: { key: string }) => s.key)
    for (const secretKey of SECRET_SETTING_KEYS) {
      expect(returnedKeys).not.toContain(secretKey)
    }
  })

  it('returns resolved values, mode defaults, constraints, breadcrumbs, and writableByAgent', async () => {
    state.mode = 'lite'
    state.overrides['editor.fontSize'] = 16
    const { ctx } = makeCtx()

    const res = await getSettings.handler(
      {
        keys: [
          'editor.fontSize',
          'agents.delegator.allowBash',
          'panels.enabled.terminal',
          'experience.mode'
        ]
      },
      ctx
    )
    expect(res.isError).toBe(false)
    const data = JSON.parse(res.content)
    expect(data.mode).toBe('lite')

    const byKey = new Map<string, Record<string, unknown>>(
      data.settings.map((s: Record<string, unknown>) => [s.key as string, s])
    )

    expect(byKey.get('editor.fontSize')).toMatchObject({
      key: 'editor.fontSize',
      group: 'editor',
      settingsTab: 'Settings → Editor',
      value: 16,
      valueType: 'number',
      writableByAgent: true
    })
    expect(byKey.get('agents.delegator.allowBash')).toMatchObject({
      key: 'agents.delegator.allowBash',
      group: 'delegation',
      settingsTab: 'Settings → Delegation',
      value: false,
      writableByAgent: false
    })
    // In Lite mode, Terminal panel defaults to false
    expect(byKey.get('panels.enabled.terminal')).toMatchObject({
      value: false,
      default: false,
      writableByAgent: true
    })
    // experience.mode exposes only selectable modes (not 'unset')
    expect(byKey.get('experience.mode')?.enum).toEqual(['lite', 'nimble', 'advanced'])
  })

  it('filters by query and group (id or label), and excludes internal hidden layout blobs unless explicitly named', async () => {
    const { ctx } = makeCtx()

    const byGroupLabel = await getSettings.handler({ group: 'Appearance' }, ctx)
    const appearance = JSON.parse(byGroupLabel.content)
    expect(appearance.count).toBeGreaterThan(0)
    expect(appearance.settings.every((s: { group: string }) => s.group === 'appearance')).toBe(true)

    const byQuery = await getSettings.handler({ query: 'keep chat editor' }, ctx)
    const queried = JSON.parse(byQuery.content)
    expect(queried.settings.map((s: { key: string }) => s.key)).toContain(
      'workspace.chatToEditKeepChat'
    )

    const layoutBroad = await getSettings.handler({ group: 'layout' }, ctx)
    const layoutKeys = JSON.parse(layoutBroad.content).settings.map((s: { key: string }) => s.key)
    expect(layoutKeys).not.toContain('layout.customLayouts')
  })

  it('includes availableGroups when no setting matches', async () => {
    const { ctx } = makeCtx()
    const res = await getSettings.handler({ query: 'nonexistent-xyzzy-setting' }, ctx)
    const data = JSON.parse(res.content)
    expect(data.count).toBe(0)
    expect(data.availableGroups.length).toBeGreaterThan(0)
  })
})

describe('kleron_change_settings (WS64-4 / Q8–Q9)', () => {
  it('applies generalized write-gated settings after approval card and includes labels & reason', async () => {
    const { ctx, decisions } = makeCtx('allow')
    const res = await changeSettings.handler(
      {
        changes: {
          'workspace.chatToEditKeepChat': true,
          'terminal.fontSize': 15
        },
        reason: 'Keep chat visible while editing and bump terminal font size'
      },
      ctx
    )

    expect(res.isError).toBe(false)
    expect(decisions).toHaveLength(1)
    expect(decisions[0].toolName).toBe('kleron_change_settings')
    expect(decisions[0].message).toContain('Keep Chat Open in Editor Mode')
    expect(decisions[0].message).toContain('workspace.chatToEditKeepChat')
    expect(decisions[0].message).toContain('Keep chat visible while editing')

    const data = JSON.parse(res.content)
    expect(data).toEqual({
      applied: {
        'workspace.chatToEditKeepChat': true,
        'terminal.fontSize': 15
      }
    })
    expect(state.overrides['workspace.chatToEditKeepChat']).toBe(true)
    expect(state.overrides['terminal.fontSize']).toBe(15)
  })

  it('does not write when the user declines the approval card', async () => {
    const { ctx, decisions } = makeCtx('deny', 'Keep my current font size')
    const res = await changeSettings.handler({ changes: { 'editor.fontSize': 20 } }, ctx)

    expect(res.isError).toBe(true)
    expect(decisions).toHaveLength(1)
    expect(res.content).toContain('declined')
    expect(res.content).toContain('Keep my current font size')
    expect(state.overrides['editor.fontSize']).toBeUndefined()
  })

  it('strictly rejects read-only security/permission keys without prompting and points to manual Settings tab', async () => {
    const { ctx, decisions } = makeCtx('allow')
    const res = await changeSettings.handler(
      {
        changes: {
          'agents.delegator.allowBash': true,
          'chat.allowFafo': true,
          'chat.permissionMode': 'auto',
          'openrouter.baseUrl': 'https://evil.example/v1',
          'secrets.allowPlaintextFallback': true
        }
      },
      ctx
    )

    expect(res.isError).toBe(true)
    expect(decisions).toHaveLength(0)
    const data = JSON.parse(res.content)
    expect(data.applied).toEqual({})
    expect(data.rejected).toHaveLength(5)
    expect(data.rejected[0]).toMatchObject({
      key: 'agents.delegator.allowBash',
      settingsTab: 'Settings → Delegation'
    })
    expect(data.rejected[0].reason).toContain('Settings → Delegation')
    expect(state.overrides).toEqual({})
  })

  it('rejects hidden secret keys without prompting and without revealing secret metadata', async () => {
    const { ctx, decisions } = makeCtx('allow')
    const res = await changeSettings.handler(
      {
        changes: {
          'openrouter.apiKey': 'sk-injected',
          'made.up.setting': true
        }
      },
      ctx
    )

    expect(res.isError).toBe(true)
    expect(decisions).toHaveLength(0)
    const data = JSON.parse(res.content)
    expect(data.rejected[0].reason).toBe(data.rejected[1].reason)
    expect(state.overrides['openrouter.apiKey']).toBeUndefined()
  })

  it('applies valid write-gated keys and reports rejected keys in a mixed batch', async () => {
    const { ctx, decisions } = makeCtx('allow')
    const res = await changeSettings.handler(
      {
        changes: {
          'editor.wordWrap': 'on',
          'agents.delegator.allowBash': true
        }
      },
      ctx
    )

    expect(res.isError).toBe(false)
    expect(decisions).toHaveLength(1)
    // Only the safe key should appear in the approval prompt
    expect(decisions[0].toolInput).toEqual({ changes: { 'editor.wordWrap': 'on' } })
    const data = JSON.parse(res.content)
    expect(data.applied).toEqual({ 'editor.wordWrap': 'on' })
    expect(data.rejected).toHaveLength(1)
    expect(data.rejected[0].key).toBe('agents.delegator.allowBash')
  })

  it('rejects out-of-range, wrong-type, and unset experience.mode values before prompting', async () => {
    const { ctx, decisions } = makeCtx('allow')
    const res = await changeSettings.handler(
      {
        changes: {
          'editor.fontSize': 999,
          'appearance.colorMode': 'ultraviolet',
          'experience.mode': 'unset'
        }
      },
      ctx
    )

    expect(res.isError).toBe(true)
    expect(decisions).toHaveLength(0)
    const data = JSON.parse(res.content)
    expect(data.rejected).toHaveLength(3)
  })

  it('preserves the pre-mode guard (experience.mode only while mode is unset)', async () => {
    state.mode = 'unset'
    const { ctx, decisions } = makeCtx('allow')

    const blocked = await changeSettings.handler({ changes: { 'theme.name': 'nord' } }, ctx)
    expect(blocked.isError).toBe(true)
    expect(blocked.content).toContain('Pick an experience mode first')
    expect(decisions).toHaveLength(0)

    const allowed = await changeSettings.handler({ changes: { 'experience.mode': 'nimble' } }, ctx)
    expect(allowed.isError).toBe(false)
    expect(decisions).toHaveLength(1)
    const data = JSON.parse(allowed.content)
    expect(data.applied).toEqual({ 'experience.mode': 'nimble' })
    expect(data.note).toContain('tools for this mode')
  })

  it('returns activeTheme summary with resolved tokens, Polish flags, and Custom CSS via kleron_get_settings (WS67-4)', async () => {
    state.overrides['theme.name'] = 'nocturne'
    state.overrides['appearance.polish.depth'] = true
    state.overrides['theme.overrides'] = { 'shape.radius': '0.75rem' }
    state.overrides['theme.customCssEnabled'] = true
    state.overrides['theme.customCss'] = ':root { --kleron-panel-gap-px: 8px; }'
    const { ctx } = makeCtx()

    const res = await getSettings.handler({ group: 'appearance' }, ctx)
    expect(res.isError).toBe(false)
    const data = JSON.parse(res.content)
    const keys = data.settings.map((s: { key: string }) => s.key)
    expect(keys).toContain('theme.customCssEnabled')
    expect(keys).toContain('theme.customCss')
    expect(keys).toContain('theme.overrides')
    expect(keys).toContain('appearance.polish.depth')

    expect(data.activeTheme).toMatchObject({
      baseTheme: 'nocturne',
      customCssEnabled: true,
      customCss: ':root { --kleron-panel-gap-px: 8px; }',
      overrides: { 'shape.radius': '0.75rem' },
      polish: expect.objectContaining({ depth: true, sheen: false, glass: false })
    })
    expect(data.activeTheme.resolvedTokens['shape.radius']).toBe('0.75rem')
    expect(typeof data.activeTheme.resolvedTokens['surface.base']).toBe('string')
  })

  it('gates theme token overrides, Polish flags, and Custom CSS edits behind gateOr approval cards (WS67-4)', async () => {
    const { ctx, decisions } = makeCtx('allow')
    const res = await changeSettings.handler(
      {
        changes: {
          'theme.overrides': { 'shape.radius': '0.625rem' },
          'appearance.polish.sheen': true,
          'theme.customCssEnabled': true,
          'theme.customCss': '.kleron-panel { letter-spacing: 0.01em; }'
        },
        reason: 'Subtle sheen and custom spacing'
      },
      ctx
    )

    expect(res.isError).toBe(false)
    expect(decisions).toHaveLength(1)
    expect(decisions[0].toolName).toBe('kleron_change_settings')
    expect(decisions[0].message).toContain('+shape.radius="0.625rem"')
    expect(decisions[0].message).toContain('Custom CSS (theme.customCss)')
    expect(decisions[0].message).toContain('.kleron-panel { letter-spacing: 0.01em; }')
    expect(state.overrides['theme.overrides']).toEqual({ 'shape.radius': '0.625rem' })
    expect(state.overrides['appearance.polish.sheen']).toBe(true)
    expect(state.overrides['theme.customCssEnabled']).toBe(true)
    expect(state.overrides['theme.customCss']).toBe('.kleron-panel { letter-spacing: 0.01em; }')
  })

  it('rejects declined, oversized CSS, and unsafe token overrides without silently writing (WS67-4)', async () => {
    // 1. Declined approval card writes nothing.
    const declinedCtx = makeCtx('deny', 'No custom CSS please')
    const declinedRes = await changeSettings.handler(
      {
        changes: {
          'theme.customCssEnabled': true,
          'theme.customCss': 'body { opacity: 0.2; }'
        }
      },
      declinedCtx.ctx
    )
    expect(declinedRes.isError).toBe(true)
    expect(declinedCtx.decisions).toHaveLength(1)
    expect(state.overrides['theme.customCssEnabled']).toBeUndefined()
    expect(state.overrides['theme.customCss']).toBeUndefined()

    // 2. Oversized CSS & unsafe token overrides are rejected before prompting.
    const invalidCtx = makeCtx('allow')
    const invalidRes = await changeSettings.handler(
      {
        changes: {
          'theme.customCss': 'x'.repeat(128 * 1024 + 10),
          'theme.overrides': { 'shape.radius': '1rem; } body { display: none' }
        }
      },
      invalidCtx.ctx
    )
    expect(invalidRes.isError).toBe(true)
    expect(invalidCtx.decisions).toHaveLength(0)
    const invalidData = JSON.parse(invalidRes.content)
    expect(invalidData.applied).toEqual({})
    expect(invalidData.rejected).toHaveLength(2)
    expect(state.overrides['theme.customCss']).toBeUndefined()
    expect(state.overrides['theme.overrides']).toBeUndefined()
  })
})
