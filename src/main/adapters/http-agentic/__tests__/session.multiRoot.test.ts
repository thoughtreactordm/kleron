import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addFolder } from '../../../services/projectState'
import { closeAllSpaces, showOnlyFolder } from '../../../services/__tests__/spaceFixtures'
import type { ToolCall } from '../request'
import type { ToolResult } from '../tools/coreTools'

const h = vi.hoisted(() => ({ path: '', results: [] as { content: string; isError: boolean }[] }))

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
    buildBody: () => ({}),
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
// One turn: the model reads `h.path`.
vi.mock('../loop', () => ({
  runLoop: async (args: { runTool(call: ToolCall): Promise<ToolResult> }) => {
    const { content, isError } = await args.runTool({
      id: 'call-1',
      type: 'function',
      function: { name: 'read_file', arguments: JSON.stringify({ path: h.path }) }
    })
    h.results.push({ content, isError })
    return { stop: 'answered', finalThinkingChars: 0, iterations: 1 }
  }
}))

const { HttpAgenticSession } = await import('../session')

const session = new HttpAgenticSession()
afterEach(() => {
  session.stopAll()
  closeAllSpaces()
  h.results.length = 0
})

describe('HttpAgenticSession in a multi-root workspace', () => {
  it.each([
    ['lets a chat in a secondary folder read the PM root', {}, false],
    ['keeps a bound session in its own folder', { projectRoot: '/bound' }, true],
    ['keeps a gated run in its own folder', { toolGate: { decide: () => ({ allow: true }) } }, true]
  ])('%s', async (_name, opts, isError) => {
    const app = mkdtempSync(join(tmpdir(), 'http-app-'))
    const site = mkdtempSync(join(tmpdir(), 'http-site-'))
    h.path = join(app, 'polish.css')
    writeFileSync(h.path, 'body {}')
    showOnlyFolder(app)
    addFolder(site)
    await session.start({
      conversationId: 'c',
      cwd: site,
      brand: 'openrouter',
      model: 'm',
      ...(opts as object)
    })
    session.sendUser('c', 'read it')
    await vi.waitFor(() => expect(h.results).toHaveLength(1))
    expect(h.results[0].isError).toBe(isError)
    expect(h.results[0].content).toMatch(isError ? /path escapes/ : /body \{\}/)
  })
})
