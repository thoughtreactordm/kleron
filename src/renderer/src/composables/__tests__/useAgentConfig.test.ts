import { useCapabilitiesStore } from '../../stores/capabilities'
import { afterEach, describe, expect, it } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

import {
  adapterOf,
  antigravityAdapterFor,
  useAgentConfig,
  usesStreamSession
} from '../useAgentConfig'
import { useKiroModels } from '../useKiroModels'
import { useAntigravityModels } from '../useAntigravityModels'
import { EMPTY_KIRO_CATALOG, type KiroCatalog } from '@shared/kiroCatalog'
import { resolveEffectiveEffort } from '@shared/agents/chatBounds'
import type { AgentConfig } from '@renderer/types'

describe('useAgentConfig', () => {
  it('uses discovered Codex effort levels while retaining persisted IDs', () => {
    setActivePinia(createPinia())
    const { agents, availableAgents } = useAgentConfig()
    useCapabilitiesStore().codexModels = [
      { model: 'new', label: 'New', efforts: ['low'], default: true }
    ]
    expect(agents.value.some((a) => a.id === 'codex-gpt-5.5')).toBe(true)
    expect(availableAgents.value.filter((a) => a.brand === 'openai')).toMatchObject([
      { id: 'codex-new', validEfforts: ['low'] }
    ])
  })

  it('registers the complete GPT 5.6 family for Codex', () => {
    setActivePinia(createPinia())

    const { agents } = useAgentConfig()
    const codexModels = agents.value
      .filter((agent) => agent.id.startsWith('codex-gpt-5.6-'))
      .map((agent) => agent.model)

    expect(codexModels).toEqual(['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'])
  })

  it('registers Grok 4.7 for Cursor CLI', () => {
    setActivePinia(createPinia())

    const { agents } = useAgentConfig()
    const grok = agents.value.filter((a) => a.id.startsWith('cursor-grok-')).map((a) => a.model)

    expect(grok).toEqual(['grok-4.7', 'grok-4.6', 'grok-4.5'])
  })

  it('registers the GPT-6 family for both Codex and Cursor', () => {
    setActivePinia(createPinia())

    const { agents } = useAgentConfig()
    const gpt6 = (prefix: string): (string | undefined)[] =>
      agents.value.filter((a) => a.id.startsWith(prefix)).map((a) => a.model)

    const family = [
      'gpt-6.3-astra',
      'gpt-6.2-astra',
      'gpt-6-astra',
      'gpt-6-astra-pro',
      'gpt-6.2-sol',
      'gpt-6.1-sol',
      'gpt-6-sol',
      'gpt-6.1-terra',
      'gpt-6-luna'
    ]
    expect(gpt6('codex-gpt-6')).toEqual(family)
    expect(gpt6('cursor-gpt-6')).toEqual(family)
  })

  it('defaultAgent resolves to chat.defaultModel and never defaults to a metered model', () => {
    setActivePinia(createPinia())

    const { defaultAgent } = useAgentConfig()
    expect(defaultAgent.value?.metered).not.toBe(true)
    expect(defaultAgent.value?.id).toBe('claude-sonnet')
  })

  it('getAgentById synthesizes provisional Antigravity agent when models catalog is empty', () => {
    setActivePinia(createPinia())

    const { getAgentById } = useAgentConfig()
    const provisional = getAgentById('antigravity:gemini-3-flash-agent')
    expect(provisional).toBeDefined()
    expect(provisional?.brand).toBe('antigravity')
    expect(provisional?.model).toBe('gemini-3-flash-agent')
  })
})

describe('usesStreamSession', () => {
  type Settings = Parameters<typeof usesStreamSession>[1]
  const settingsWith = (...on: string[]): Settings =>
    ({ get: (key: string) => on.includes(key) }) as unknown as Settings
  const agent = (fields: Partial<AgentConfig>): AgentConfig =>
    ({ id: 'a', label: 'a', model: 'm', ...fields }) as AgentConfig

  it('is false without an agent', () => {
    expect(usesStreamSession(undefined, settingsWith())).toBe(false)
  })

  it('follows chat.claudeStreamInput for stream-input agents', () => {
    const claude = agent({ brand: 'claude', supportsStreamInput: true })
    expect(usesStreamSession(claude, settingsWith('chat.claudeStreamInput'))).toBe(true)
    expect(usesStreamSession(claude, settingsWith())).toBe(false)
  })

  it('is always true for http-agentic and Antigravity agents', () => {
    expect(usesStreamSession(agent({ brand: 'ollama' }), settingsWith())).toBe(true)
    expect(usesStreamSession(agent({ brand: 'antigravity' }), settingsWith())).toBe(true)
  })

  it('follows chat.codexMultiTurn for resume-exec adapters', () => {
    const cursor = agent({ brand: 'cursor' })
    expect(usesStreamSession(cursor, settingsWith('chat.codexMultiTurn'))).toBe(true)
    expect(usesStreamSession(cursor, settingsWith())).toBe(false)
  })

  it('always runs Codex on App Server as a session, whatever chat.codexMultiTurn says', () => {
    const base = adapterOf(agent({ brand: 'openai' }))!
    const appServer = {
      ...base,
      capabilities: { ...base.capabilities, multiTurn: 'stream-session' as const }
    }
    expect(usesStreamSession(agent({ brand: 'openai', adapter: appServer }), settingsWith())).toBe(
      true
    )
    // Claude's stream-session adapter still follows its own switch.
    expect(usesStreamSession(agent({ brand: 'claude' }), settingsWith())).toBe(false)
  })

  it('builds the provisional Antigravity agent like a discovered one', () => {
    setActivePinia(createPinia())
    expect(useAgentConfig().getAgentById('antigravity:m-1')).toMatchObject({
      id: 'antigravity:m-1',
      label: 'm-1',
      model: 'm-1',
      brand: 'antigravity',
      supportsToolUse: true
    })
  })

  it('keeps third-party Antigravity models in the Google group, carrying their vendor', () => {
    setActivePinia(createPinia())
    const antigravity = useAntigravityModels()
    const before = antigravity.models.value
    antigravity.models.value = [
      { key: 'gemini-3.8-flash-high', displayName: 'Gemini 3.8 Flash (High)', vendor: 'Google' },
      { key: 'claude-opus-5-5-high', displayName: 'Claude Opus 5.5 (High)', vendor: 'Anthropic' },
      { key: 'gpt-oss-120b-medium', displayName: 'GPT-OSS 120B (Medium)', vendor: 'OpenAI' }
    ]
    try {
      const { getAgentById } = useAgentConfig()
      const gemini = getAgentById('antigravity:gemini-3.8-flash-high')
      const opus = getAgentById('antigravity:claude-opus-5-5-high')
      const gptOss = getAgentById('antigravity:gpt-oss-120b-medium')
      // One brand (the picker's Google group) for all three...
      expect([gemini, opus, gptOss].map((a) => a?.brand)).toEqual([
        'antigravity',
        'antigravity',
        'antigravity'
      ])
      // ...the Google glyph on each, since chat and other surfaces show the group...
      expect([gemini, opus, gptOss].map((a) => a?.icon)).toEqual([
        'simple-icons:google',
        'simple-icons:google',
        'simple-icons:google'
      ])
      // ...and the vendor rides along so pickers can draw its glyph with a Google badge.
      expect([gemini, opus, gptOss].map((a) => a?.vendor)).toEqual([
        'Google',
        'Anthropic',
        'OpenAI'
      ])
    } finally {
      antigravity.models.value = before
    }
  })
})

describe('Antigravity Plan', () => {
  const antigravity = useAntigravityModels()
  const MODELS = [{ key: 'gemini-4-neon-high', displayName: 'Gemini 4 Neon (High)' }]

  afterEach(() => {
    antigravity.models.value = []
    antigravity.modes.value = []
  })

  const modesOf = (adapter: ReturnType<typeof antigravityAdapterFor>): unknown =>
    adapter.capabilities.permissionModes

  it('offers Plan only when the session has a plan mode', () => {
    const withPlan = { loaded: true, modes: ['default', 'accept-edits', 'auto', 'plan'] }
    const noPlan = { loaded: true, modes: ['default', 'accept-edits', 'auto'] }
    expect(modesOf(antigravityAdapterFor(withPlan))).toEqual(['default', 'auto', 'plan'])
    expect(modesOf(antigravityAdapterFor(noPlan))).toEqual(['default', 'auto'])
    // Until the catalog answers, Plan stays, so a restored Plan chat isn't reset.
    expect(modesOf(antigravityAdapterFor({ loaded: false, modes: [] }))).toContain('plan')
  })

  it('gives discovered and provisional agents the adapter the catalog decides', () => {
    setActivePinia(createPinia())
    const config = useAgentConfig()
    antigravity.models.value = MODELS
    antigravity.modes.value = ['default', 'plan']
    const agent = config.getAgentById('antigravity:gemini-4-neon-high')!
    expect(adapterOf(agent)?.capabilities.permissionModes).toContain('plan')
    antigravity.modes.value = ['default', 'auto']
    expect(
      adapterOf(config.getAgentById('antigravity:gemini-4-neon-high')!)?.capabilities
        .permissionModes
    ).toEqual(['default', 'auto'])
    expect(
      adapterOf(config.getAgentById('antigravity:retired')!)?.capabilities.permissionModes
    ).toEqual(['default', 'auto'])
  })
})

describe('Kiro catalog agents', () => {
  const kiro = useKiroModels()
  const CATALOG: KiroCatalog = {
    models: [
      { id: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5', effortLevels: [] },
      { id: 'auto', name: 'Auto', effortLevels: [] },
      { id: 'opus-x', name: 'Opus X', effortLevels: ['low', 'medium', 'high', 'turbo'] }
    ],
    defaultModel: 'auto',
    modes: [
      { id: 'vibe', name: 'Default' },
      { id: 'plan', name: 'Plan' }
    ],
    defaultMode: 'vibe',
    image: true
  }

  afterEach(() => {
    kiro.catalog.value = EMPTY_KIRO_CATALOG
  })

  function kiroAgents(catalog: KiroCatalog): AgentConfig[] {
    setActivePinia(createPinia())
    kiro.catalog.value = catalog
    return useAgentConfig().agents.value.filter((a) => a.brand === 'kiro')
  }

  it('lists exactly the advertised models, Kiro’s default first, with no static entries', () => {
    expect(kiroAgents(EMPTY_KIRO_CATALOG)).toEqual([])
    const agents = kiroAgents(CATALOG)
    expect(agents.map((a) => [a.id, a.label])).toEqual([
      ['kiro:auto', 'Auto'],
      ['kiro:claude-sonnet-4.5', 'Claude Sonnet 4.5'],
      ['kiro:opus-x', 'Opus X']
    ])
  })

  it('offers effort only where the model advertises Kleron-named levels, under the ceiling', () => {
    const [auto, , opus] = kiroAgents(CATALOG)
    expect(auto.supportsEffort).toBe(false)
    expect(auto.validEfforts).toBeUndefined()
    expect(opus.supportsEffort).toBe(true)
    expect(opus.validEfforts).toEqual(['low', 'medium', 'high'])
    // The WS24-9 ceiling clamps to the model's own levels.
    expect(resolveEffectiveEffort(opus, 'high', { ceiling: 'medium', pickerShown: true })).toBe(
      'medium'
    )
  })

  it('gates images and Plan on what Kiro advertises', () => {
    const [withAll] = kiroAgents(CATALOG)
    expect(withAll.supportsVision).toBe(true)
    expect(adapterOf(withAll)?.capabilities.permissionModes).toContain('plan')

    const [bare] = kiroAgents({
      ...CATALOG,
      image: false,
      modes: [{ id: 'vibe', name: 'Default' }]
    })
    expect(bare.supportsVision).toBe(false)
    expect(adapterOf(bare)?.capabilities.permissionModes).toEqual(['default', 'auto'])
  })

  it('keeps a restored selection until the catalog answers, then falls back to Kiro’s default', () => {
    setActivePinia(createPinia())
    const config = useAgentConfig()
    // Not loaded yet: a provisional agent, so the selection isn't clobbered.
    expect(config.getAgentById('kiro:retired')?.brand).toBe('kiro')
    expect(config.kiroFallbackFor('kiro:retired')).toBeUndefined()

    kiro.catalog.value = CATALOG
    expect(config.getAgentById('kiro:retired')).toBeUndefined()
    expect(config.kiroFallbackFor('kiro:retired')?.id).toBe('kiro:auto')
    expect(config.kiroFallbackFor('kiro:opus-x')).toBeUndefined()
    expect(config.kiroFallbackFor('claude-sonnet')).toBeUndefined()
  })
})
