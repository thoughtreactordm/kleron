import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../../shared/streamEvents'
import { buildChatBody, type ChatMessage } from '../request'

// The session's side of chat compaction: resume hydration from the latest checkpoint, Stage 2 at
// the trigger ratio, manual /compact, and checkpoint edits reaching the live history.

const h = vi.hoisted(() => ({
  events: [] as StreamEvent[],
  requests: [] as ChatMessage[][],
  settings: {
    'chat.claudeSessionIdleTimeoutMinutes': 30,
    'chat.compaction.httpEnabled': true,
    'chat.compaction.httpTriggerRatio': 0.78,
    'chat.compaction.httpKeepToolTurns': 4
  } as Record<string, unknown>,
  contextLength: 1_000 as number | undefined,
  reportUsage: false,
  store: {
    loadForResume: vi.fn(),
    saveCheckpoint: vi.fn(() => 'cp-new'),
    editCheckpoint: vi.fn(() => ({ id: 'cp-1' })),
    latestCheckpointId: vi.fn(() => 'cp-1'),
    summarizeCheckpoint: vi.fn<(prompt: string) => Promise<{ text: string; model: string } | null>>(
      async () => ({ text: 'FOLDED', model: 'cheap' })
    ),
    recordCheckpoint: vi.fn()
  }
}))

vi.mock('../../../services/SettingsService', () => ({
  settingsService: { get: (key: string) => h.settings[key] ?? false }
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
vi.mock('../capabilities', () => ({
  resolveModelCapabilities: async () => ({
    capabilities: {
      nativeInteractionTools: false,
      mcp: 'none',
      planFlow: 'emulated',
      multiTurn: 'prompt-replay',
      permissionModes: ['default', 'auto', 'plan'],
      taskSource: 'mcp',
      usesMarkerFallback: false
    },
    contextLength: h.contextLength
  }),
  toolLessCapabilities: () => ({})
}))
vi.mock('../providers/resolve', () => ({
  resolveProvider: () => ({
    id: 'openrouter',
    baseUrl: () => 'https://openrouter.ai/api/v1',
    authHeaders: () => ({}),
    chatPath: '/chat/completions',
    buildBody: buildChatBody,
    parseStreamChunk: () => ({}),
    probeModel: async () => ({ tools: true }),
    listModels: async () => []
  })
}))
vi.mock('../checkpointStore', () => h.store)
vi.mock('../loop', () => ({
  runLoop: async (args: {
    messages: ChatMessage[]
    replayView?: (m: ChatMessage[]) => ChatMessage[]
    emit: { usage: (u: { inputTokens: number }) => void }
  }) => {
    if (h.reportUsage) args.emit.usage({ inputTokens: 10 })
    h.requests.push((args.replayView?.(args.messages) ?? args.messages).map((m) => ({ ...m })))
    args.messages.push({ role: 'assistant', content: `reply ${'r'.repeat(600)}` })
    return { stop: 'answered', finalThinkingChars: 0, iterations: 1 }
  }
}))

const { HttpAgenticSession } = await import('../session')

const sessions: InstanceType<typeof HttpAgenticSession>[] = []
const cwd = mkdtempSync(join(tmpdir(), 'http-agentic-compaction-'))

async function startSession(id: string): Promise<InstanceType<typeof HttpAgenticSession>> {
  const session = new HttpAgenticSession()
  sessions.push(session)
  await session.start({ conversationId: id, cwd, brand: 'openrouter', model: 'some/model' })
  return session
}

function compactionEvents(): StreamEvent[] {
  return h.events.filter((e) => e.type === 'agent:compaction')
}

async function turn(
  session: InstanceType<typeof HttpAgenticSession>,
  id: string,
  text: string
): Promise<void> {
  const before = h.events.filter((e) => e.type === 'turn:end').length
  expect(session.sendUser(id, text)).toBe(true)
  await vi.waitFor(() =>
    expect(h.events.filter((e) => e.type === 'turn:end').length).toBe(before + 1)
  )
}

beforeEach(() => {
  h.store.loadForResume.mockReturnValue(null)
})

afterEach(() => {
  for (const s of sessions) s.stopAll()
  sessions.length = 0
  h.events.length = 0
  h.requests.length = 0
  h.settings['chat.compaction.httpEnabled'] = true
  vi.clearAllMocks()
})

describe('HttpAgenticSession usage', () => {
  afterEach(() => {
    h.contextLength = 1_000
    h.reportUsage = false
  })

  it('reports the turns sent and when the session began, and Kimi its documented window', async () => {
    h.contextLength = undefined
    h.reportUsage = true
    const session = new HttpAgenticSession()
    sessions.push(session)
    await session.start({ conversationId: 'kimi', cwd, brand: 'kimi', model: 'kimi-k3' })
    await turn(session, 'kimi', 'one')
    await turn(session, 'kimi', 'two')

    const usage = h.events.filter((e) => e.type === 'agent:usage')
    expect(usage.map((e) => e.turnCount)).toEqual([1, 2])
    expect(usage[1]!.sessionStartedAt).toBe(usage[0]!.sessionStartedAt)
    expect(usage[0]!.sessionStartedAt).toBeGreaterThan(0)
    expect(usage[0]!.contextLimit).toBe(1_048_576)
  })
})

describe('HttpAgenticSession compaction', () => {
  it('asks for the chat as it was before the message being retried', async () => {
    const session = new HttpAgenticSession()
    sessions.push(session)
    await session.start({
      conversationId: 'retried',
      cwd,
      brand: 'openrouter',
      model: 'some/model',
      retryOfMessageId: 'm3'
    })
    expect(h.store.loadForResume).toHaveBeenCalledWith('retried', 'm3')
  })

  it('hydrates a restarted chat from its latest checkpoint and the messages after it', async () => {
    h.store.loadForResume.mockReturnValue({
      stored: [
        { id: 'm1', role: 'user', content: 'old ask', timestamp: '' },
        { id: 'm2', role: 'agent', content: 'old answer', timestamp: '' },
        { id: 'm3', role: 'user', content: 'recent ask', timestamp: '' },
        { id: 'm4', role: 'agent', content: 'recent answer', timestamp: '' }
      ],
      checkpoint: { upToMessageId: 'm2', summary: 'CHECKPOINT SUMMARY' }
    })
    const session = await startSession('hyd')
    expect(session.lostResume('hyd')).toBe(false)
    await turn(session, 'hyd', 'next')

    const sent = h.requests[0]
    expect(sent[0].role).toBe('system')
    expect(sent[0].content).toContain('agent inside Kleron')
    expect(sent[1].content).toContain('CHECKPOINT SUMMARY')
    expect(sent.slice(2).map((m) => m.content)).toEqual(['recent ask', 'recent answer', 'next'])
    expect(sent.some((m) => m.content === 'old ask')).toBe(false)
  })

  it('reports a lost resume when the stored chat cannot be read', async () => {
    h.store.loadForResume.mockImplementation(() => {
      throw new Error('db locked')
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const session = await startSession('lost')
    warn.mockRestore()
    expect(session.lostResume('lost')).toBe(true)
  })

  it('folds older turns into a checkpoint once the window passes the trigger ratio', async () => {
    h.contextLength = 4_000
    const session = await startSession('auto')
    // Each turn adds ~250 tokens; the tool catalog rides every request too.
    let at = 0
    for (let i = 1; i <= 12 && compactionEvents().length === 0; i++) {
      await turn(session, 'auto', `ask ${i} ${'q'.repeat(400)}`)
      at = i
    }
    h.contextLength = 1_000
    // two turns are always kept, so the third is the first that can fold
    expect(at).toBeGreaterThanOrEqual(3)
    const [started, completed] = compactionEvents()
    expect(started).toMatchObject({ compactionPhase: 'started', compactionTrigger: 'auto' })
    expect(completed).toMatchObject({
      compactionPhase: 'completed',
      compactionTrigger: 'auto',
      compactionSummary: 'FOLDED',
      compactionCheckpointId: 'cp-new'
    })
    expect(completed.compactionPostTokens!).toBeLessThan(completed.compactionPreTokens!)
    // the checkpoint points at the stored row of the first turn kept
    expect(h.store.saveCheckpoint).toHaveBeenCalledWith(
      'auto',
      expect.objectContaining({ trigger: 'auto', summary: 'FOLDED', model: 'cheap' })
    )
    // this turn's request already went out compacted
    const sent = h.requests.at(-1)!
    expect(sent[1].content).toContain('FOLDED')
    expect(sent.some((m) => m.content.startsWith('ask 1 '))).toBe(false)
    expect(sent.at(-1)!.content.startsWith(`ask ${at}`)).toBe(true)
  })

  it('never compacts on its own when the setting is off', async () => {
    h.settings['chat.compaction.httpEnabled'] = false
    const session = await startSession('off')
    for (let i = 1; i <= 5; i++) await turn(session, 'off', `ask ${i} ${'q'.repeat(400)}`)
    expect(compactionEvents()).toHaveLength(0)
  })

  it('still compacts the turn when the summarizer is unavailable', async () => {
    h.store.summarizeCheckpoint.mockResolvedValueOnce(null as never)
    const session = await startSession('fallback')
    for (let i = 1; i <= 4; i++)
      await turn(session, 'fallback', `ask ${i} src/a${i}.ts ${'q'.repeat(400)}`)
    const completed = compactionEvents().find((e) => e.compactionPhase === 'completed')!
    expect(completed.compactionSummary).toContain('## What was asked')
    expect(h.store.recordCheckpoint).toHaveBeenCalledWith(
      'warn',
      'context checkpoint completed',
      expect.objectContaining({ fallback: true })
    )
  })

  it('compacts on request with a focus, as a turn of its own', async () => {
    h.contextLength = 100_000
    const session = await startSession('manual')
    expect(session.compact('manual')).toBe('This chat has no earlier turns to compact yet.')
    await turn(session, 'manual', 'first')
    await turn(session, 'manual', 'second')

    expect(session.compact('manual', 'the parser')).toBe(true)
    expect(session.compact('manual')).toBe(false) // busy
    await vi.waitFor(() =>
      expect(compactionEvents().map((e) => e.compactionPhase)).toEqual(['started', 'completed'])
    )
    expect(compactionEvents()[1].compactionTrigger).toBe('manual')
    expect(h.store.summarizeCheckpoint.mock.calls[0][0]).toContain('focus on: the parser')
    await vi.waitFor(() => expect(h.events.at(-1)?.type).toBe('turn:end'))
    h.contextLength = 1_000
  })

  it('stops a running checkpoint on interrupt and leaves the history as it was', async () => {
    h.contextLength = 100_000
    const session = await startSession('stop')
    await turn(session, 'stop', 'first')
    await turn(session, 'stop', 'second')
    h.store.summarizeCheckpoint.mockReturnValueOnce(new Promise(() => {}))

    expect(session.compact('stop')).toBe(true)
    await vi.waitFor(() => expect(h.store.summarizeCheckpoint).toHaveBeenCalled())
    session.interrupt('stop')
    await vi.waitFor(() => expect(h.events.at(-1)?.type).toBe('turn:end'))
    expect(compactionEvents().map((e) => e.compactionPhase)).toEqual(['started', 'failed'])
    expect(h.store.saveCheckpoint).not.toHaveBeenCalled()

    await turn(session, 'stop', 'third')
    expect(h.requests.at(-1)!.some((m) => m.content === 'first')).toBe(true)
    h.contextLength = 1_000
  })

  it('swaps an edited summary into the live history when it is the latest checkpoint', async () => {
    h.store.loadForResume.mockReturnValue({
      stored: [
        { id: 'm1', role: 'user', content: 'a', timestamp: '' },
        { id: 'm2', role: 'agent', content: 'b', timestamp: '' },
        { id: 'm3', role: 'user', content: 'c', timestamp: '' },
        { id: 'm4', role: 'agent', content: 'd', timestamp: '' }
      ],
      checkpoint: { upToMessageId: 'm2', summary: 'ORIGINAL' }
    })
    const session = await startSession('edit')
    expect(session.updateCheckpoint('edit', 'cp-1', 'EDITED')).toBe(true)
    expect(h.store.editCheckpoint).toHaveBeenCalledWith('edit', 'cp-1', 'EDITED')
    await turn(session, 'edit', 'next')
    expect(h.requests[0][1].content).toContain('EDITED')
    expect(h.requests[0][1].content).not.toContain('ORIGINAL')

    h.store.editCheckpoint.mockReturnValueOnce(null as never)
    expect(session.updateCheckpoint('edit', 'gone', 'x')).toBe(false)
  })

  it('preserves CLI tool, diff, plan, and artifact context when hydrating non-HTTP assistant turns (AH6)', async () => {
    const giantStdout = 'VERBOSE_STDOUT\n'.repeat(500)
    h.store.loadForResume.mockReturnValue({
      stored: [
        { id: 'm1', role: 'user', content: 'Implement auth middleware', timestamp: '' },
        {
          id: 'm2',
          role: 'agent',
          content: '',
          agentBrand: 'claude',
          agentLabel: 'Claude Opus',
          timestamp: '',
          parts: [
            { type: 'thinking', text: 'PRIVATE_CLI_THINKING' },
            {
              type: 'tool-use',
              callId: 't1',
              toolName: 'Edit',
              summary: 'Edit: src/auth.ts',
              filePath: 'src/auth.ts'
            },
            { type: 'tool-result', callId: 't1', content: giantStdout },
            {
              type: 'diff-card',
              baselineSha: 'abc',
              cwd: '/repo',
              files: [
                { filePath: 'src/auth.ts', patch: '@@ full patch @@', additions: 12, deletions: 2 }
              ]
            },
            {
              type: 'plan',
              status: 'approved',
              content: '# Auth Plan\n- [x] Add middleware\n- [ ] Add tests'
            },
            {
              type: 'artifact',
              artifactId: '01auth-seq',
              artifactType: 'mermaid',
              title: 'Auth Sequence',
              version: 1
            }
          ]
        }
      ],
      checkpoint: null
    })

    const session = await startSession('cli-to-http')
    expect(session.lostResume('cli-to-http')).toBe(false)
    await turn(session, 'cli-to-http', 'Now write the tests')

    const sent = h.requests[0]
    const hydratedAssistant = sent.find((m) => m.role === 'assistant')
    expect(hydratedAssistant).toBeDefined()
    expect(hydratedAssistant!.content).toContain('[tool: Edit src/auth.ts → ok]')
    expect(hydratedAssistant!.content).toContain('[diff: modified src/auth.ts (+12/-2)]')
    expect(hydratedAssistant!.content).toContain('[plan (approved): Auth Plan]')
    expect(hydratedAssistant!.content).toContain('- [x] Add middleware')
    expect(hydratedAssistant!.content).toContain(
      '[artifact: Auth Sequence at .kleron/artifacts/01auth-seq/v1.mmd]'
    )
    expect(hydratedAssistant!.content).not.toContain('PRIVATE_CLI_THINKING')
    expect(hydratedAssistant!.content).not.toContain('VERBOSE_STDOUT')
    expect(hydratedAssistant!.content).not.toContain('@@ full patch @@')
  })
})
