import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentImageBlock } from '../../../../shared/agentImages'
import type { ChatMessage } from '../request'
import { buildChatBody } from '../request'

const capturedHistories = vi.hoisted(() => [] as ChatMessage[][])

vi.mock('../../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => {
      if (key === 'chat.claudeSessionIdleTimeoutMinutes') return 30
      if (key === 'agents.planFlow.enabled') return true
      return false
    }
  }
}))
vi.mock('../../../services/secretsHost', () => ({ secretsReady: () => Promise.resolve() }))
vi.mock('../../../services/windowBroadcast', () => ({
  broadcast: () => {},
  queueBroadcast: () => {},
  queueBroadcastText: () => {},
  onBroadcast: () => () => {}
}))
vi.mock('../../../services/KleronMcpInteractionBroker', () => ({
  kleronMcpInteractionBroker: {
    hasPendingFor: () => false,
    cancelByConversation: () => {}
  }
}))
vi.mock('../../../kleron-tools/modeSteer', () => ({
  sessionSteer: () => null
}))
vi.mock('../capabilities', () => ({
  resolveModelCapabilities: async () => ({
    capabilities: {
      nativeInteractionTools: false,
      mcp: 'none',
      planFlow: 'emulated',
      multiTurn: 'prompt-replay',
      permissionModes: ['default', 'auto', 'plan'],
      taskSource: 'mcp',
      usesMarkerFallback: false,
      sessionResume: true,
      liveSteer: true,
      steerBetweenTools: true
    },
    visionInput: true
  }),
  toolLessCapabilities: () => ({
    nativeInteractionTools: false,
    mcp: 'none',
    planFlow: 'none',
    multiTurn: 'prompt-replay',
    permissionModes: ['default', 'auto'],
    taskSource: 'none',
    usesMarkerFallback: true
  })
}))
vi.mock('../providers/resolve', () => ({
  resolveProvider: () => ({
    id: 'openrouter',
    baseUrl: () => 'https://openrouter.ai/api/v1',
    authHeaders: () => ({}),
    chatPath: '/chat/completions',
    buildBody: buildChatBody,
    parseStreamChunk: () => ({}),
    probeModel: async () => ({ tools: true, vision: true }),
    listModels: async () => []
  })
}))
vi.mock('../checkpointStore', () => ({
  loadForResume: () => null,
  saveCheckpoint: () => null,
  editCheckpoint: () => null,
  latestCheckpointId: () => null,
  summarizeCheckpoint: async () => null,
  recordCheckpoint: () => {}
}))
vi.mock('../loop', () => ({
  runLoop: async (args: { messages: ChatMessage[] }) => {
    capturedHistories.push(args.messages.map((m) => ({ ...m })))
    return { stop: 'answered', finalThinkingChars: 0, iterations: 1 }
  }
}))

const { HttpAgenticSession } = await import('../session')

const sessions: InstanceType<typeof HttpAgenticSession>[] = []
afterEach(() => {
  for (const s of sessions) s.stopAll()
  sessions.length = 0
  capturedHistories.length = 0
})

describe('HttpAgenticSession.sendUser image attachments', () => {
  it('wires user-attached AgentImageBlocks into ChatMessage.images and OpenAI image_url parts', async () => {
    const session = new HttpAgenticSession()
    sessions.push(session)
    const cwd = mkdtempSync(join(tmpdir(), 'http-agentic-img-'))

    await session.start({
      conversationId: 'img-1',
      cwd,
      brand: 'openrouter',
      model: 'openai/gpt-6-astra'
    })

    const imageBlocks: AgentImageBlock[] = [
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' }
      }
    ]
    expect(session.sendUser('img-1', 'What is in this screenshot?', imageBlocks)).toBe(true)

    await vi.waitFor(() => {
      expect(capturedHistories).toHaveLength(1)
    })

    const userMsg = capturedHistories[0].find((m) => m.role === 'user')
    expect(userMsg).toEqual({
      role: 'user',
      content: 'What is in this screenshot?',
      images: [{ mimeType: 'image/png', base64: 'iVBORw0KGgo=' }]
    })

    const wire = buildChatBody({ model: 'openai/gpt-6-astra', messages: capturedHistories[0] })
    const wireMessages = wire.messages as Array<{ role: string; content: unknown }>
    const wireUser = wireMessages.find((m) => m.role === 'user')
    expect(wireUser?.content).toEqual([
      { type: 'text', text: 'What is in this screenshot?' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }
    ])
  })

  it('omits images on plain text turns', async () => {
    const session = new HttpAgenticSession()
    sessions.push(session)
    const cwd = mkdtempSync(join(tmpdir(), 'http-agentic-txt-'))

    await session.start({
      conversationId: 'txt-1',
      cwd,
      brand: 'vercel-gateway',
      model: 'openai/gpt-6-astra'
    })

    expect(session.sendUser('txt-1', 'Hello')).toBe(true)

    await vi.waitFor(() => {
      expect(capturedHistories).toHaveLength(1)
    })

    const userMsg = capturedHistories[0].find((m) => m.role === 'user')
    expect(userMsg).toEqual({ role: 'user', content: 'Hello' })
    expect(userMsg).not.toHaveProperty('images')
  })
})
