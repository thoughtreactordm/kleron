import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../../shared/streamEvents'

const h = vi.hoisted(() => ({
  events: [] as StreamEvent[],
  overrides: [] as unknown[],
  efforts: ['none', 'medium'] as string[]
}))

vi.mock('../../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => key === 'chat.claudeSessionIdleTimeoutMinutes' && 30,
    getOverrideKeys: () => []
  }
}))
vi.mock('../../../services/secretsHost', () => ({ secretsReady: () => Promise.resolve() }))
vi.mock('../../../services/windowBroadcast', () => ({
  broadcast: () => {},
  queueBroadcast: (_channel: string, event: StreamEvent) => h.events.push(event),
  queueBroadcastText: () => {},
  onBroadcast: () => () => {}
}))
vi.mock('../../../services/KleronMcpInteractionBroker', () => ({
  kleronMcpInteractionBroker: { hasPendingFor: () => false, cancelByConversation: () => {} }
}))
vi.mock('../../../kleron-tools/modeSteer', () => ({ sessionSteer: () => null }))
vi.mock('../../../services/ollamaRuntime', () => ({
  chatNumCtx: async () => 8192,
  ollamaChatTemperature: () => undefined,
  ollamaRuntimeFor: async (_m: string, _s: string, _f: unknown, override: unknown) => {
    h.overrides.push(override)
    return {}
  }
}))
vi.mock('../capabilities', () => ({
  resolveModelCapabilities: async () => ({
    capabilities: {
      nativeInteractionTools: false,
      mcp: 'none',
      planFlow: 'emulated',
      multiTurn: 'prompt-replay',
      permissionModes: ['default'],
      taskSource: 'mcp',
      usesMarkerFallback: false
    },
    contextLength: 8192,
    efforts: h.efforts
  }),
  toolLessCapabilities: () => ({})
}))
vi.mock('../providers/resolve', () => ({ resolveProvider: () => ({ id: 'ollama' }) }))
vi.mock('../checkpointStore', () => ({
  loadForResume: () => null,
  latestCheckpointId: () => null
}))
vi.mock('../loop', () => ({
  runLoop: async () => ({ stop: 'answered', finalThinkingChars: 0, iterations: 1 })
}))

const { HttpAgenticSession } = await import('../session')
const cwd = mkdtempSync(join(tmpdir(), 'http-agentic-effort-'))
let session: InstanceType<typeof HttpAgenticSession>

async function start(effort?: 'none' | 'medium' | 'high'): Promise<void> {
  session = new HttpAgenticSession()
  await session.start({ conversationId: 'c', cwd, brand: 'ollama', model: 'm:1b', effort })
}

async function turn(): Promise<unknown> {
  const before = h.events.filter((e) => e.type === 'turn:end').length
  expect(session.sendUser('c', 'hi')).toBe(true)
  await vi.waitFor(() =>
    expect(h.events.filter((e) => e.type === 'turn:end').length).toBe(before + 1)
  )
  return h.overrides.at(-1)
}

afterEach(() => {
  session.stopAll()
  h.events.length = 0
  h.overrides.length = 0
})

describe('HttpAgenticSession thinking choice', () => {
  it('sends the picked choice, and the profile stays in charge without one', async () => {
    await start('none')
    expect(await turn()).toEqual({ think: 'off' })
    session.stopAll()
    await start()
    expect(await turn()).toBeUndefined()
  })

  it('changes between turns without a new session', async () => {
    await start()
    await turn()
    expect(session.setEffort('c', 'none')).toBe(true)
    expect(await turn()).toEqual({ think: 'off' })
    session.setEffort('c', null)
    expect(await turn()).toBeUndefined()
  })

  it('drops a level the model does not take', async () => {
    await start('high')
    expect(await turn()).toBeUndefined()
  })
})
