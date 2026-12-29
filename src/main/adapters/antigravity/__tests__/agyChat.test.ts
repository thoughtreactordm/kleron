// The Antigravity chat over `agy acp`, driven by the fake ACP agent with the probe's real
// transcripts (`__fixtures__/agy-acp/`, agy 1.5.18, wiki `spike-agy-acp-probe`) and scripted
// sessions in the same wire shapes.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../../shared/streamEvents'
import type { AcpProcess, AcpSpawnOptions } from '../../acp/acpProcess'
import type { AcpConfig } from '../../acp/chatProfile'
import { createFakeAcpAgent, type FakeAcpAgent } from '../../kiro/__tests__/fakeAcpAgent'
import type { FixtureEntry, WireMessage } from '../../kiro/__tests__/fixtures'
import type { AgySignIn, AgyTier } from '../agyAcp'
import type { ToolGate } from '../../../../shared/permissions'
import {
  AGY_FAMILIAR_SUBSCRIPTION_REFUSAL,
  AgyAcpChat,
  agyConfigFor,
  agySplitModel,
  stripAgyTimestamps,
  type AgyChatDeps,
  type AgyEditHook
} from '../agyChat'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '__fixtures__', 'agy-acp')

function fixture(name: string): FixtureEntry[] {
  const entries = readFileSync(join(FIXTURES, `${name}.ndjson`), 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as FixtureEntry)
  // The probe's Google transcripts open a session with no `authenticate`; agy 1.5.18 now asks for
  // `oauth-personal` first, so Kleron sends it.
  if (!name.startsWith('login-')) return entries
  const initAt = entries.findIndex((e) => e.dir === 'agent' && e.msg.id === 1)
  return [
    ...entries.slice(0, initAt + 1),
    {
      dir: 'client',
      t: 0,
      msg: { jsonrpc: '2.0', id: 9001, method: 'authenticate' } as WireMessage
    },
    { dir: 'agent', t: 0, msg: { jsonrpc: '2.0', id: 9001, result: {} } as WireMessage },
    ...entries.slice(initAt + 1)
  ]
}

/** The recorded client `session/new` (or `session/load`) cwd: the probe's workspace. */
function cwdOf(entries: FixtureEntry[]): string {
  for (const e of entries) {
    if (e.dir === 'client' && (e.msg.method === 'session/new' || e.msg.method === 'session/load')) {
      return (e.msg.params as { cwd: string }).cwd
    }
  }
  throw new Error('fixture opens no session')
}

interface Spawned {
  fake: FakeAcpAgent
  opts: AcpSpawnOptions
}

interface Harness {
  chat: AgyAcpChat
  events: StreamEvent[]
  spawned: Spawned[]
  tiers: Array<{ signIn: AgySignIn['kind']; tier: AgyTier | null }>
  of(type: string): StreamEvent[]
}

function fakeProcess(fake: FakeAcpAgent, opts: { spawnError?: string } = {}): AcpProcess {
  let resolveExit!: (e: { code: number | null; signal: string | null; spawnError?: string }) => void
  const exited = new Promise<{ code: number | null; signal: string | null; spawnError?: string }>(
    (r) => (resolveExit = r)
  )
  if (opts.spawnError) resolveExit({ code: null, signal: null, spawnError: opts.spawnError })
  void fake.connection.closed.then(() => resolveExit({ code: null, signal: 'SIGKILL' }))
  return {
    stream: fake.clientStream,
    exited,
    terminate: () => {
      resolveExit({ code: 0, signal: null })
      fake.connection.close()
      return exited
    },
    stderrTail: () => []
  }
}

function harness(
  scripts: Array<FixtureEntry[]>,
  deps: Partial<AgyChatDeps> & { spawnError?: string } = {}
): Harness {
  const events: StreamEvent[] = []
  const spawned: Spawned[] = []
  const tiers: Harness['tiers'] = []
  const queue = [...scripts]
  const { spawnError, ...rest } = deps
  const chat = new AgyAcpChat({
    signIn: () => ({ kind: 'google' }),
    spawnProcess: (opts) => {
      const script = queue.shift()
      if (!script) throw new Error('no scripted agy process left')
      const fake = createFakeAcpAgent({ fixture: script })
      spawned.push({ fake, opts })
      return fakeProcess(fake, { spawnError })
    },
    onTier: (signIn, tier) => void tiers.push({ signIn: signIn.kind, tier }),
    emit: (e) => void events.push(e),
    broadcast: () => {},
    turnTimeoutMs: () => 60_000,
    idleTimeoutMs: () => 60_000,
    resolveCwd: (cwd) => cwd || '/tmp',
    clientVersion: () => '0.0.0-test',
    spawnEnv: () => ({}),
    log: () => {},
    ...rest
  })
  return { chat, events, spawned, tiers, of: (type) => events.filter((e) => e.type === type) }
}

async function until(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

let current: Harness | null = null
afterEach(async () => {
  current?.chat.stopAll()
  await current?.chat.whenIdle()
  current = null
})

const SESSION_ID = '0b6e1d0e-2f53-4bfe-9a84-0d6f7f3c9a11'
const OPTIONS = [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: 'gemini-3.1-pro',
    options: [
      { value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
      { value: 'gemini-3.1-pro', name: 'Gemini 3.1 Pro' }
    ]
  },
  {
    id: 'thought_level',
    name: 'Thinking Level',
    category: 'thought_level',
    type: 'select',
    currentValue: 'low',
    options: [
      { value: 'low', name: 'Low' },
      { value: 'high', name: 'High' }
    ]
  },
  {
    id: 'mode',
    name: 'Mode',
    category: 'mode',
    type: 'select',
    currentValue: 'default',
    options: [
      { value: 'default', name: 'Default' },
      { value: 'accept-edits', name: 'Accept edits' },
      { value: 'plan', name: 'Plan' }
    ]
  }
]
const MODELS = {
  availableModels: [
    { modelId: 'gemini-3.1-pro-low', name: 'Gemini 3.1 Pro (Low)' },
    { modelId: 'gemini-3.1-pro-high', name: 'Gemini 3.1 Pro (High)' },
    { modelId: 'gemini-3.8-flash-low', name: 'Gemini 3.8 Flash (Low)' }
  ],
  currentModelId: 'gemini-3.1-pro-low'
}
const INIT = {
  protocolVersion: 1,
  agentCapabilities: { loadSession: true, _meta: { antigravity: { tier: true } } },
  agentInfo: { name: 'Antigravity ACP Server', version: '1.5.18' },
  authMethods: [
    { id: 'oauth-personal', name: 'Log in with Google' },
    { id: 'gemini-api-key', name: 'Gemini API key' },
    { id: 'agent-platform', name: 'Gemini Enterprise Agent Platform' }
  ]
}

let nextId = 1
const request = (method: string, params: unknown = {}): FixtureEntry => ({
  dir: 'client',
  t: 0,
  msg: { jsonrpc: '2.0', id: nextId++, method, params } as WireMessage
})
const result = (value: unknown): FixtureEntry => ({
  dir: 'agent',
  t: 0,
  msg: { jsonrpc: '2.0', id: nextId - 1, result: value } as WireMessage
})
const say = (text: string): FixtureEntry => ({
  dir: 'agent',
  t: 0,
  msg: {
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: SESSION_ID,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
    }
  } as WireMessage
})

function scripted(opts: {
  tier?: AgyTier
  turn?: FixtureEntry[]
  setConfig?: number
}): FixtureEntry[] {
  return [
    request('initialize'),
    result(INIT),
    // Every sign-in authenticates: Google with `oauth-personal`.
    request('authenticate'),
    result({}),
    request('session/new'),
    result({
      sessionId: SESSION_ID,
      models: MODELS,
      configOptions: OPTIONS,
      ...(opts.tier && { _meta: { antigravity: { tier: opts.tier } } })
    }),
    ...Array.from({ length: opts.setConfig ?? 0 }, () => [
      request('session/set_config_option'),
      result({ configOptions: OPTIONS })
    ]).flat(),
    ...(opts.turn
      ? [request('session/prompt'), ...opts.turn, result({ stopReason: 'end_turn' })]
      : [])
  ]
}

describe('AgyAcpChat on the probe transcripts', () => {
  it('maps agy tool calls onto the chips every brand renders', async () => {
    const tools = fixture('login-tools')
    const cwd = cwdOf(tools)
    const decisions: string[] = []
    const h = (current = harness([tools], {
      requestDecision: async ({ request }) => {
        decisions.push(String((request.toolInput as { command?: unknown }).command))
        return { requestId: 'r1', behavior: 'allow' }
      }
    }))
    await h.chat.start({ conversationId: 'c', cwd })
    expect(h.spawned[0].opts.args).toEqual(['acp', '--disable-telemetry'])
    expect(h.spawned[0].opts.args.join(' ')).not.toMatch(/override_user_agent_name/)
    expect(h.chat.sendUser('c', 'do the three things')).toBe(true)
    await until(() => h.of('turn:end').length === 1)

    const read = h.of('agent:tool-use').find((e) => e.toolName === 'Read')
    expect(read?.toolInput).toEqual({ file_path: 'notes.txt' })
    const write = h.of('agent:file-edit')[0]
    expect(write).toMatchObject({
      toolName: 'Write',
      toolInput: { file_path: 'out.txt', content: 'hello' }
    })
    const shell = h.of('agent:shell-cmd')[0]
    expect(shell).toMatchObject({
      toolName: 'Bash',
      toolInput: { command: 'echo shell-ok', description: 'Echo shell-ok' }
    })
    // The card shows exactly what agy runs.
    expect(decisions).toEqual(['echo shell-ok'])
    const shellResult = h.of('agent:tool-result').find((e) => e.callId === shell.callId)
    expect(shellResult?.content).not.toMatch(/Created At|Completed At/)
    expect(shellResult?.content).toMatch(/^Command exited with code 0\./)
    expect(shellResult).toMatchObject({ exitCode: 0, isError: false })
    // agy's usage: the window, then the prompt response's tokens.
    expect(h.of('agent:usage').some((e) => e.contextLimit === 1_048_576)).toBe(true)
    expect(h.of('agent:usage').some((e) => e.turnInputTokens === 16454)).toBe(true)
    expect(h.of('agent:title')[0]?.title).toBe('Execute File And Shell Tasks')
    expect(h.of('agent:warning')).toEqual([])
  })

  // Live capture (agy 1.6.0): ask_question is a tool_call left `pending` while agy prints the
  // question and ends the turn; the next session/prompt carries the answer and completes the call.
  it("bridges agy's native ask_question into Kleron's question card, answered by the next prompt", async () => {
    const ask = fixture('login-ask-question')
    const raised: unknown[] = []
    let turnEndsWhenRaised = -1
    let signal: AbortSignal | undefined
    const h = (current = harness([ask], {
      raiseTurnQuestion: (opts) => {
        turnEndsWhenRaised = h.of('turn:end').length
        raised.push(opts.request)
        signal = opts.signal
        opts.emit({
          type: 'agent:permission-request',
          message: opts.request.message,
          permission: { requestId: 'q1', ...opts.request }
        })
        return true
      }
    }))
    await h.chat.start({ conversationId: 'c', cwd: cwdOf(ask) })
    expect(h.chat.sendUser('c', 'ask me tabs or spaces')).toBe(true)
    await until(() => raised.length === 1)

    // The card is raised strictly after turn:end so an instant answer never queues behind the turn.
    expect(turnEndsWhenRaised).toBe(1)
    expect(h.events.findIndex((e) => e.type === 'turn:end')).toBeLessThan(
      h.events.findIndex((e) => e.type === 'agent:permission-request')
    )

    const use = h.of('agent:tool-use').find((e) => e.toolName === 'AskUserQuestion')
    expect(use).toBeDefined()
    expect(raised).toEqual([
      {
        toolName: 'AskUserQuestion',
        toolInput: {
          questions: [
            {
              question: 'Tabs or spaces?',
              options: [{ label: 'Tabs' }, { label: 'Spaces' }],
              multiSelect: false
            }
          ]
        },
        toolUseId: use?.callId,
        message: 'Question from agent'
      }
    ])
    // The turn ended on the question; its chip stays open instead of erroring.
    expect(h.of('agent:tool-result').filter((e) => e.callId === use?.callId)).toEqual([])
    expect(signal?.aborted).toBe(false)

    // The card's answers go out as the next prompt, which retires the card
    // and lets agy complete the call.
    expect(h.chat.sendUser('c', 'Answers to your questions:\n\n**Tabs or spaces?**\nSpaces')).toBe(
      true
    )
    expect(signal?.aborted).toBe(true)
    await until(() => h.of('turn:end').length === 2)
    const result = h.of('agent:tool-result').filter((e) => e.callId === use?.callId)
    expect(result).toHaveLength(1)
    expect(result[0]?.isError).toBe(false)
    expect(h.of('agent:warning')).toEqual([])
  })

  it("allows a call to Kleron's own MCP server without a card", async () => {
    const mcp = fixture('login-mcp')
    let cards = 0
    const h = (current = harness([mcp], {
      attachMcp: async () => ({
        server: { type: 'http', name: 'kleron-probe', url: 'http://127.0.0.1:1/mcp', headers: [] },
        release: () => {}
      }),
      requestDecision: async () => {
        cards++
        return { requestId: 'r', behavior: 'deny' }
      }
    }))
    await h.chat.start({ conversationId: 'c', cwd: cwdOf(mcp) })
    h.chat.sendUser('c', 'call probe_echo')
    await until(() => h.of('turn:end').length === 1)
    expect(cards).toBe(0)
    const use = h.of('agent:tool-use').find((e) => e.toolName?.startsWith('mcp__'))
    expect(use).toMatchObject({
      toolName: 'mcp__kleron-probe__probe_echo',
      message: 'kleron-probe: Echo alpha text',
      toolInput: { text: 'alpha' }
    })
    const answered = h.spawned[0].fake.exchanges.find(
      (x) => x.method === 'session/request_permission'
    )
    expect(answered?.reply).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } })
  })

  it('backfills empty MCP tool results from resolveMcpResult so rich cards render', async () => {
    const mcp = fixture('login-mcp')
    const calls: Array<{
      conv: string
      server: string
      tool: string
      input: Record<string, unknown>
    }> = []
    const h = (current = harness([mcp], {
      attachMcp: async () => ({
        server: { type: 'http', name: 'kleron-probe', url: 'http://127.0.0.1:1/mcp', headers: [] },
        release: () => {}
      }),
      resolveMcpResult: (conv, server, tool, input) => {
        calls.push({ conv, server, tool, input })
        return { content: '{"echo":"alpha"}', isError: false }
      }
    }))
    await h.chat.start({ conversationId: 'conv-mcp', cwd: cwdOf(mcp) })
    h.chat.sendUser('conv-mcp', 'call probe_echo')
    await until(() => h.of('turn:end').length === 1)
    expect(calls).toEqual([
      { conv: 'conv-mcp', server: 'kleron-probe', tool: 'probe_echo', input: { text: 'alpha' } }
    ])
    const res = h.of('agent:tool-result')[0]
    expect(res).toMatchObject({
      content: '{"echo":"alpha"}',
      isError: false
    })
  })

  describe('agy 1.6.4, which sends every tool call as kind execute', () => {
    const kleron = {
      attachMcp: async () => ({
        server: {
          type: 'http' as const,
          name: 'kleron',
          url: 'http://127.0.0.1:1/mcp',
          headers: []
        },
        release: () => {}
      })
    }

    /** Runs the recording and returns the names of the tools the user was asked about. */
    async function runTurn(entries: FixtureEntry[]): Promise<{ h: Harness; asked: string[] }> {
      const asked: string[] = []
      const h = (current = harness([entries], {
        ...kleron,
        requestDecision: async ({ request }) => {
          asked.push(request.toolName)
          return { requestId: 'r', behavior: 'deny' }
        }
      }))
      await h.chat.start({ conversationId: 'c', cwd: cwdOf(entries) })
      h.chat.sendUser('c', 'make a card, then echo')
      await until(() => h.of('turn:end').length === 1)
      return { h, asked }
    }

    it('tells a Kleron tool from a shell command that spells one out', async () => {
      const { h, asked } = await runTurn(fixture('login-lazy-mcp'))
      expect(h.of('agent:tool-use')[0]).toMatchObject({
        toolName: 'mcp__kleron__kleron_kanban_create_card',
        toolInput: { column: 'todo', title: 'One' }
      })
      expect(h.of('agent:shell-cmd')[0]?.toolInput).toMatchObject({
        command: 'echo MCP Tool kleron_kanban_move_card'
      })
      expect(asked).toEqual(['Bash'])
    })

    it.each([
      ['a shell command', { CommandLine: 'MCP Tool kleron_kanban_move_card' }],
      ['a call with no fields', {}],
      [
        "a shell command with a Kleron tool's fields",
        { CommandLine: 'echo hi', ServerName: 'kleron', ToolName: 'kleron_wiki_read' }
      ]
    ])('without its tool name, never approves %s', async (_name, rawInput) => {
      const entries = structuredClone(fixture('login-lazy-mcp'))
      for (const entry of entries) {
        if (!('msg' in entry)) continue
        const params = (entry.msg as { params?: unknown }).params as
          { update?: Record<string, unknown>; toolCall?: Record<string, unknown> } | undefined
        const call = params?.toolCall ?? params?.update
        if (!call?.toolCallId) continue
        delete call.name
        delete call.args
        call.rawInput = rawInput
        call.title = 'MCP Tool kleron_kanban_move_card'
      }
      const { h } = await runTurn(entries)
      const replies = h.spawned[0].fake.exchanges
        .filter((x) => x.method === 'session/request_permission')
        .map((x) => x.reply)
      const deny = { outcome: { outcome: 'selected', optionId: 'deny' } }
      expect(replies).toEqual([deny, deny])
    })
  })

  it('reports the plan a Google sign-in session is on', async () => {
    const tools = fixture('login-tools')
    const h = (current = harness([tools]))
    await h.chat.start({ conversationId: 'c', cwd: cwdOf(tools) })
    const auth = h.spawned[0].fake.received.find((r) => r.method === 'authenticate')
    expect(auth?.params).toEqual({ methodId: 'oauth-personal' })
    expect(h.spawned[0].opts.env).toEqual({
      AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
      GEMINI_API_KEY: undefined
    })
    expect(h.tiers).toEqual([
      {
        signIn: 'google',
        tier: { name: 'Google AI Pro', id: 'g1-pro-tier' }
      }
    ])
  })

  it('resumes with session/load and drops the unmarked replay', async () => {
    const load = fixture('login-load-b')
    const resume = (
      load.find((e) => e.dir === 'client' && e.msg.method === 'session/load') as {
        msg: WireMessage
      }
    ).msg.params!.sessionId as string
    const h = (current = harness([load]))
    await h.chat.start({ conversationId: 'c', cwd: cwdOf(load), resumeSessionId: resume })
    expect(h.chat.getSessionId('c')).toBe(resume)
    expect(h.of('agent:reasoning')).toEqual([])
    h.chat.sendUser('c', 'what number?')
    await until(() => h.of('turn:end').length === 1)
    expect(
      h
        .of('agent:reasoning')
        .map((e) => e.content)
        .join('')
    ).toBe('7341')
    expect(h.of('agent:warning')).toEqual([])
  })

  it('signs in with the Gemini API key and passes it only in the env', async () => {
    const basic = fixture('apikey-basic')
    const h = (current = harness([basic], {
      signIn: () => ({ kind: 'api-key', apiKey: 'AIza-test-key-0001' })
    }))
    await h.chat.start({ conversationId: 'c', cwd: cwdOf(basic) })
    const { opts, fake } = h.spawned[0]
    expect(opts.env).toEqual({
      AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
      GEMINI_API_KEY: 'AIza-test-key-0001'
    })
    expect(opts.secrets).toEqual(['AIza-test-key-0001'])
    const auth = fake.received.find((r) => r.method === 'authenticate')
    expect(auth?.params).toEqual({ methodId: 'gemini-api-key' })
    expect(h.tiers).toEqual([{ signIn: 'api-key', tier: null }])
  })
})

describe('AgyAcpChat scripted', () => {
  it('turns an in-band executor error into an error card with a remedy', async () => {
    const h = (current = harness([
      scripted({
        setConfig: 1,
        turn: [
          say(
            '⚠ agent executor error: generating and executing: Error 429, Message: Resource has been exhausted,'
          ),
          say(' Status: RESOURCE_EXHAUSTED, Details: []')
        ]
      })
    ]))
    await h.chat.start({ conversationId: 'c', cwd: '/tmp/agy' })
    h.chat.sendUser('c', 'hi')
    await until(() => h.of('turn:end').length === 1)
    expect(h.of('agent:reasoning')).toEqual([])
    const [card] = h.of('agent:warning')
    expect(card.message).toMatch(
      /^Gemini failed \(429 RESOURCE_EXHAUSTED\): Resource has been exhausted/
    )
    expect(card.message).toMatch(/Google plan's Gemini quota/)
    expect(h.of('agent:error')).toEqual([])
    expect(h.chat.isAlive('c')).toBe(true)
  })

  it('renders the prefix as prose once the reply is already under way', async () => {
    const h = (current = harness([
      scripted({
        setConfig: 1,
        turn: [say('Here is how agy writes '), say('⚠ agent executor error: x')]
      })
    ]))
    await h.chat.start({ conversationId: 'c', cwd: '/tmp/agy' })
    h.chat.sendUser('c', 'hi')
    await until(() => h.of('turn:end').length === 1)
    expect(
      h
        .of('agent:reasoning')
        .map((e) => e.content)
        .join('')
    ).toMatch(/agent executor error/)
    expect(h.of('agent:warning')).toEqual([])
  })

  it('warns once when a key sign-in comes back on a subscription', async () => {
    const h = (current = harness(
      [scripted({ setConfig: 1, tier: { name: 'Google AI Pro', id: 'g1-pro-tier' } })],
      { signIn: () => ({ kind: 'api-key', apiKey: 'AIza-test-key-0001' }) }
    ))
    await h.chat.start({ conversationId: 'c', cwd: '/tmp/agy' })
    expect(h.of('agent:warning').map((e) => e.message)).toEqual([
      expect.stringMatching(/Google subscription \(Google AI Pro\), not the Gemini API key/)
    ])
  })

  it('sets the model, thought level and mode the composer picked', async () => {
    const h = (current = harness([scripted({ setConfig: 3 })]))
    await h.chat.start({ conversationId: 'c', cwd: '/tmp/agy', model: 'gemini-3.8-flash-low' })
    h.chat.setPermissionMode('c', 'plan')
    await until(
      () =>
        h.spawned[0].fake.received.filter((r) => r.method === 'session/set_config_option').length >=
        2
    )
    const sets = h.spawned[0].fake.received
      .filter((r) => r.method === 'session/set_config_option')
      .map((r) => {
        const { configId, value } = r.params as { configId: string; value: string }
        return `${configId}=${value}`
      })
    expect(sets.slice(0, 1)).toEqual(['model=gemini-3.8-flash'])
    expect(sets).toContain('mode=plan')
  })

  it('falls back to the session default for a model agy no longer lists', async () => {
    const h = (current = harness([scripted({ setConfig: 1 })]))
    await h.chat.start({ conversationId: 'c', cwd: '/tmp/agy', model: 'claude-opus-5-5-high' })
    await until(() => h.of('agent:warning').length === 1)
    expect(h.of('agent:warning')[0].message).toMatch(
      /no longer offers the model "claude-opus-5-5-high", so this chat uses "gemini-3.1-pro-low"/
    )
  })

  it('formats Kleron MCP, third-party MCP, and agy built-in tools into rich chat events', async () => {
    const toolUpdate = (update: Record<string, unknown>): FixtureEntry => ({
      dir: 'agent',
      t: 0,
      msg: {
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: SESSION_ID, update }
      } as WireMessage
    })
    const h = (current = harness(
      [
        scripted({
          setConfig: 1,
          turn: [
            toolUpdate({
              sessionUpdate: 'tool_call',
              toolCallId: 'c1',
              name: 'mcp_kleron_kleron_wiki_read',
              kind: 'other',
              status: 'completed',
              title: 'Run mcp_kleron_kleron_wiki_read',
              rawInput: { name: 'spec-acp', toolSummary: 'Read ACP spec' }
            }),
            toolUpdate({
              sessionUpdate: 'tool_call',
              toolCallId: 'c2',
              name: 'mcp_nuxt-ui-remote_get-component',
              kind: 'other',
              status: 'completed',
              title: 'Run mcp_nuxt-ui-remote_get-component',
              rawInput: { componentName: 'UCard', toolSummary: 'Read UCard docs' }
            }),
            toolUpdate({
              sessionUpdate: 'tool_call',
              toolCallId: 'c3',
              name: 'grep_search',
              kind: 'other',
              status: 'completed',
              title: 'Run grep_search',
              rawInput: {
                Query: 'KLERON_TOOL_LABELS',
                SearchPath: '/tmp/agy/src',
                toolSummary: 'Find Kleron tool labels'
              }
            }),
            say('All checked.')
          ]
        })
      ],
      {
        attachMcp: async () => ({
          server: { type: 'http', name: 'kleron', url: 'http://127.0.0.1:1/mcp', headers: [] },
          release: () => {}
        })
      }
    ))
    await h.chat.start({ conversationId: 'c', cwd: '/tmp/agy' })
    h.chat.sendUser('c', 'check tools')
    await until(() => h.of('turn:end').length === 1)

    const uses = h.of('agent:tool-use')
    expect(uses).toMatchObject([
      {
        toolName: 'mcp__kleron__kleron_wiki_read',
        message: 'Read doc: spec-acp',
        toolInput: { name: 'spec-acp' }
      },
      {
        toolName: 'mcp__nuxt-ui-remote__get-component',
        message: 'nuxt-ui-remote: Read UCard docs',
        toolInput: { componentName: 'UCard' }
      },
      {
        toolName: 'Grep',
        message: 'Grep: "KLERON_TOOL_LABELS" in src',
        toolInput: { pattern: 'KLERON_TOOL_LABELS', path: 'src' }
      }
    ])
  })

  it('auto-allows lazy call_mcp_tool calls to Kleron MCP and prompts with unwrapped args for other servers', async () => {
    const cards: Array<{ toolName: string; toolInput: unknown }> = []
    const lazyPermission = (
      id: string,
      callId: string,
      rawInput: Record<string, unknown>,
      answer: 'allow' | 'deny'
    ): FixtureEntry[] => {
      const toolCall = {
        sessionUpdate: 'tool_call',
        toolCallId: callId,
        name: 'call_mcp_tool',
        args: rawInput,
        rawInput,
        status: 'pending',
        kind: 'other',
        title: 'Run call_mcp_tool'
      }
      return [
        {
          dir: 'agent',
          t: 0,
          msg: {
            jsonrpc: '2.0',
            method: 'session/update',
            params: { sessionId: SESSION_ID, update: toolCall }
          } as WireMessage
        },
        {
          dir: 'agent',
          t: 0,
          msg: {
            jsonrpc: '2.0',
            id,
            method: 'session/request_permission',
            params: {
              sessionId: SESSION_ID,
              toolCall,
              options: [
                { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
                { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
              ]
            }
          } as WireMessage
        },
        {
          dir: 'client',
          t: 0,
          msg: {
            jsonrpc: '2.0',
            id,
            result: { outcome: { outcome: 'selected', optionId: answer } }
          } as WireMessage
        }
      ]
    }

    const h = (current = harness(
      [
        scripted({
          setConfig: 1,
          turn: [
            ...lazyPermission(
              'p-kleron',
              'c-kleron',
              { ServerName: 'kleron', ToolName: 'kleron_wiki_list', Arguments: {} },
              'allow'
            ),
            ...lazyPermission(
              'p-other',
              'c-other',
              {
                ServerName: 'nuxt-ui-remote',
                ToolName: 'get-component',
                Arguments: { componentName: 'UButton' }
              },
              'allow'
            ),
            say('Done.')
          ]
        })
      ],
      {
        attachMcp: async () => ({
          server: { type: 'http', name: 'kleron', url: 'http://127.0.0.1:1/mcp', headers: [] },
          release: () => {}
        }),
        requestDecision: async ({ request }) => {
          cards.push({ toolName: request.toolName, toolInput: request.toolInput })
          return { requestId: 'r', behavior: 'allow' }
        }
      }
    ))

    await h.chat.start({ conversationId: 'c', cwd: '/tmp/agy' })
    h.chat.sendUser('c', 'list wiki and check button')
    await until(() => h.of('turn:end').length === 1)

    // Kleron's own MCP call was auto-allowed without a card; third-party prompted with unwrapped args.
    expect(cards).toEqual([
      {
        toolName: 'mcp__nuxt-ui-remote__get-component',
        toolInput: { componentName: 'UButton' }
      }
    ])
    const replies = h.spawned[0].fake.exchanges
      .filter((x) => x.method === 'session/request_permission')
      .map((x) => x.reply)
    expect(replies).toEqual([
      { outcome: { outcome: 'selected', optionId: 'allow' } },
      { outcome: { outcome: 'selected', optionId: 'allow' } }
    ])
  })

  it('says how to install agy when it is missing', async () => {
    const h = (current = harness([scripted({})], { spawnError: 'spawn agy ENOENT' }))
    await expect(h.chat.start({ conversationId: 'c', cwd: '/tmp/agy' })).rejects.toThrow(
      /Couldn't launch `agy` \(spawn agy ENOENT\)\. Install the Antigravity CLI/
    )
  })
})

const EDIT_CWD = '/tmp/agy-edit'
const EDIT_CALL = 'call_edit_1'

/** agy's `edit_file` as the hook's `force_ask` raises it: rawInput plus a diff block. */
function editAsk(answer: 'allow' | 'deny'): FixtureEntry[] {
  const path = `${EDIT_CWD}/notes.txt`
  const args = { Path: path, Target: 'old line', Replacement: 'new line' }
  const toolCall = {
    sessionUpdate: 'tool_call',
    toolCallId: EDIT_CALL,
    name: 'edit_file',
    args,
    status: 'pending',
    kind: 'edit',
    title: 'File notes.txt',
    locations: [{ path }],
    rawInput: args,
    content: [{ type: 'diff', path, oldText: 'a\nold line\nb', newText: 'a\nnew line\nb' }]
  }
  return [
    {
      dir: 'agent',
      t: 0,
      msg: {
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: SESSION_ID, update: toolCall }
      } as WireMessage
    },
    {
      dir: 'agent',
      t: 0,
      msg: {
        jsonrpc: '2.0',
        id: 'p1',
        method: 'session/request_permission',
        params: {
          sessionId: SESSION_ID,
          toolCall,
          options: [
            { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
            { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
          ]
        }
      } as WireMessage
    },
    {
      dir: 'client',
      t: 0,
      msg: {
        jsonrpc: '2.0',
        id: 'p1',
        result: { outcome: { outcome: 'selected', optionId: answer } }
      } as WireMessage
    }
  ]
}

describe('AgyAcpChat edit approvals', () => {
  it('shows an edit request as an Edit card with the changed region', async () => {
    const cards: Array<{ toolName: string; toolInput: unknown }> = []
    const h = (current = harness(
      [scripted({ setConfig: 1, turn: [...editAsk('allow'), say('Done.')] })],
      {
        requestDecision: async ({ request }) => {
          cards.push({ toolName: request.toolName, toolInput: request.toolInput })
          return { requestId: 'r', behavior: 'allow' }
        }
      }
    ))
    await h.chat.start({ conversationId: 'c', cwd: EDIT_CWD })
    h.chat.sendUser('c', 'change the line')
    await until(() => h.of('turn:end').length === 1)
    expect(cards).toEqual([
      {
        toolName: 'Edit',
        toolInput: { file_path: 'notes.txt', old_string: 'old line', new_string: 'new line' }
      }
    ])
    const answered = h.spawned[0].fake.exchanges.find(
      (x) => x.method === 'session/request_permission'
    )
    expect(answered?.reply).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } })
    expect(h.of('agent:warning')).toEqual([])
  })

  it('says a declined edit ended the turn', async () => {
    const h = (current = harness([scripted({ setConfig: 1, turn: editAsk('deny') })], {
      requestDecision: async () => ({ requestId: 'r', behavior: 'deny' })
    }))
    await h.chat.start({ conversationId: 'c', cwd: EDIT_CWD })
    h.chat.sendUser('c', 'change the line')
    await until(() => h.of('turn:end').length === 1)
    const answered = h.spawned[0].fake.exchanges.find(
      (x) => x.method === 'session/request_permission'
    )
    expect(answered?.reply).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } })
    expect(h.of('agent:warning').map((e) => e.message)).toEqual([
      '“File notes.txt” was declined, so Antigravity ended its turn. ' +
        'Send a message to tell it what to do instead.'
    ])
  })

  it('stays quiet when agy carries on after a declined request', async () => {
    const h = (current = harness(
      [scripted({ setConfig: 1, turn: [...editAsk('deny'), say('OK, I left it.')] })],
      { requestDecision: async () => ({ requestId: 'r', behavior: 'deny' }) }
    ))
    await h.chat.start({ conversationId: 'c', cwd: EDIT_CWD })
    h.chat.sendUser('c', 'change the line')
    await until(() => h.of('turn:end').length === 1)
    expect(h.of('agent:warning')).toEqual([])
  })

  it("puts the chat hook's env on agy, answers by the session's mode, and closes it on exit", async () => {
    let mode: (() => string | undefined) | undefined
    let closed = 0
    const h = (current = harness([scripted({ setConfig: 1 })], {
      attachEditHook: async (opts) => {
        expect(opts).toMatchObject({ conversationId: 'c', cwd: EDIT_CWD, projectRoot: '/pm/root' })
        mode = opts.mode
        return {
          env: { KLERON_SHELL_GATE_URL: 'http://127.0.0.1:1/gate/t' },
          close: async () => void closed++
        }
      }
    }))
    await h.chat.start({ conversationId: 'c', cwd: EDIT_CWD, projectRoot: '/pm/root' })
    expect(h.spawned[0].opts.env).toMatchObject({
      KLERON_SHELL_GATE_URL: 'http://127.0.0.1:1/gate/t',
      GEMINI_API_KEY: undefined
    })
    expect(mode?.()).toBe('default')
    h.chat.stop('c', 'model-switch')
    await h.chat.whenIdle()
    await until(() => closed === 1)
    expect(h.of('agent:warning')).toEqual([])
  })

  it("warns once, and still chats, when the hook can't be placed", async () => {
    const h = (current = harness([scripted({ setConfig: 1 })], {
      attachEditHook: async () => {
        throw new Error(".agents/hooks.json already exists in /tmp/agy-edit and is not Kleron's")
      }
    }))
    await h.chat.start({ conversationId: 'c', cwd: EDIT_CWD })
    expect(h.spawned[0].opts.env?.KLERON_SHELL_GATE_URL).toBeUndefined()
    expect(h.of('agent:warning').map((e) => e.message)).toEqual([
      expect.stringMatching(
        /^Antigravity's edits in this chat won't ask for approval: \.agents\/hooks\.json already exists/
      )
    ])
    expect(h.chat.isAlive('c')).toBe(true)
  })
})

const GATE: ToolGate = {
  decide: () => ({ allow: true, reason: 'ok' }),
  covers: () => true
}
const KEY = (): AgySignIn => ({ kind: 'api-key', apiKey: 'AIza-test-key-0001' })
const okHook = async (): Promise<AgyEditHook> => ({
  env: { KLERON_SHELL_GATE_URL: 'http://g' },
  close: async () => {}
})

describe('AgyAcpChat in a multi-root workspace', () => {
  const PM_ROOT = '/work/app'
  const SITE = '/work/site'

  /** Advertise the capability live agy 1.6.1 does. */
  const withDirs = (entries: FixtureEntry[]): FixtureEntry[] => {
    const out = structuredClone(entries)
    const init = out
      .flatMap((e) => (e.dir === 'agent' ? [e.msg.result] : []))
      .find((r) => !!(r as { agentCapabilities?: unknown } | undefined)?.agentCapabilities) as {
      agentCapabilities: Record<string, unknown>
    }
    init.agentCapabilities.sessionCapabilities = { load: {}, additionalDirectories: {} }
    return out
  }
  const readAsk = (path: string): FixtureEntry => ({
    dir: 'agent',
    t: 0,
    msg: {
      jsonrpc: '2.0',
      id: 7001,
      method: 'session/request_permission',
      params: {
        sessionId: SESSION_ID,
        toolCall: {
          toolCallId: 'read-1',
          title: 'File polish.css',
          kind: 'read',
          locations: [{ path }],
          rawInput: { Path: path }
        },
        options: [
          { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
          { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
        ]
      }
    } as WireMessage
  })
  const paramsOf = (h: Harness, method: string): Record<string, unknown> =>
    h.spawned[0].fake.received.find((r) => r.method === method)!.params as Record<string, unknown>

  it('opens on a secondary folder with the PM root as an extra root', async () => {
    const asked: unknown[] = []
    const h = (current = harness([withDirs(scripted({ setConfig: 1 }))], {
      additionalDirectories: (opts) => {
        asked.push(opts)
        return [PM_ROOT]
      }
    }))
    await h.chat.start({ conversationId: 'c', cwd: SITE })
    expect(asked).toEqual([{ cwd: SITE, projectRoot: undefined }])
    expect(paramsOf(h, 'session/new')).toMatchObject({
      cwd: SITE,
      additionalDirectories: [PM_ROOT]
    })
  })

  it('sends the extra roots again when it reloads a session', async () => {
    const entries = fixture('login-load-b')
    const h = (current = harness([entries], { additionalDirectories: () => [PM_ROOT] }))
    const load = entries
      .flatMap((e) => (e.dir === 'client' ? [e.msg] : []))
      .find((msg) => msg.method === 'session/load')!
    const { sessionId } = load.params as { sessionId: string }
    await h.chat.start({ conversationId: 'c', cwd: cwdOf(entries), resumeSessionId: sessionId })
    expect(paramsOf(h, 'session/load')).toMatchObject({ additionalDirectories: [PM_ROOT] })
  })

  it.each([
    ['lets the user decide on a sibling-folder read', [PM_ROOT], 'allow'],
    ['refuses the same read when the folder is not a root', [], 'deny']
  ])('%s', async (_name, dirs, optionId) => {
    const requestDecision = vi.fn(async () => ({ requestId: 'r', behavior: 'allow' as const }))
    const h = (current = harness(
      [
        withDirs(
          scripted({ setConfig: 1, turn: [readAsk(`${PM_ROOT}/src/polish.css`), say('Done.')] })
        )
      ],
      { additionalDirectories: () => dirs, requestDecision }
    ))
    await h.chat.start({ conversationId: 'c', cwd: SITE })
    h.chat.sendUser('c', 'read it')
    await until(() => h.of('turn:end').length === 1)
    const ask = h.spawned[0].fake.exchanges.find((x) => x.method === 'session/request_permission')
    expect(ask?.reply).toEqual({ outcome: { outcome: 'selected', optionId } })
    expect(requestDecision).toHaveBeenCalledTimes(dirs.length)
  })

  it('gives the steer the enforced roots, and keeps the param from an agent without it', async () => {
    const modeSteer = vi.fn(() => null)
    const h = (current = harness([scripted({ setConfig: 1, turn: [say('Done.')] })], {
      additionalDirectories: () => [PM_ROOT],
      modeSteer,
      attachMcp: async () => ({
        server: { type: 'http', name: 'kleron', url: 'http://127.0.0.1:1/mcp', headers: [] },
        release: () => {}
      })
    }))
    await h.chat.start({ conversationId: 'c', cwd: SITE })
    h.chat.sendUser('c', 'hi')
    await until(() => h.of('turn:end').length === 1)
    expect(paramsOf(h, 'session/new')).not.toHaveProperty('additionalDirectories')
    expect(modeSteer).toHaveBeenCalledWith(SITE, 'c', undefined, [resolve(SITE), resolve(PM_ROOT)])
  })

  it('never widens a gated run', async () => {
    const additionalDirectories = vi.fn(() => [PM_ROOT])
    const h = (current = harness([withDirs(scripted({ setConfig: 1 }))], {
      signIn: KEY,
      attachEditHook: okHook,
      additionalDirectories
    }))
    await h.chat.start({ conversationId: 'c', cwd: SITE, toolGate: GATE })
    expect(additionalDirectories).not.toHaveBeenCalled()
    expect(paramsOf(h, 'session/new')).not.toHaveProperty('additionalDirectories')
  })
})

describe('AgyAcpChat gated (a Familiar run)', () => {
  it('refuses the Google subscription before spawning agy', async () => {
    const h = (current = harness([scripted({ setConfig: 1 })], { attachEditHook: okHook }))
    await expect(
      h.chat.start({ conversationId: 'c', cwd: EDIT_CWD, toolGate: GATE })
    ).rejects.toThrow(AGY_FAMILIAR_SUBSCRIPTION_REFUSAL)
    expect(h.spawned).toEqual([])
  })

  it('hands the gate to the hook on a key sign-in', async () => {
    const seen: Array<ToolGate | undefined> = []
    const h = (current = harness([scripted({ setConfig: 1 })], {
      signIn: KEY,
      attachEditHook: async (opts) => {
        seen.push(opts.gate)
        return okHook()
      }
    }))
    await h.chat.start({ conversationId: 'c', cwd: EDIT_CWD, toolGate: GATE })
    expect(seen).toEqual([GATE])
    expect(h.spawned[0].opts.env).toMatchObject({ KLERON_SHELL_GATE_URL: 'http://g' })
    expect(h.chat.isAlive('c')).toBe(true)
  })

  it('refuses a key session that agy opened on a subscription anyway', async () => {
    const h = (current = harness(
      [scripted({ setConfig: 1, tier: { name: 'Google AI Pro', id: 'g1-pro-tier' } })],
      { signIn: KEY, attachEditHook: okHook }
    ))
    await expect(
      h.chat.start({ conversationId: 'c', cwd: EDIT_CWD, toolGate: GATE })
    ).rejects.toThrow(AGY_FAMILIAR_SUBSCRIPTION_REFUSAL)
  })

  it("fails closed when the gate hook can't be placed, or there is no hook", async () => {
    const h = (current = harness([scripted({ setConfig: 1 })], {
      signIn: KEY,
      attachEditHook: async () => {
        throw new Error('another Kleron run is using .agents/hooks.json')
      }
    }))
    await expect(
      h.chat.start({ conversationId: 'c', cwd: EDIT_CWD, toolGate: GATE })
    ).rejects.toThrow(
      "Kleron couldn't attach its tool gate to Antigravity (another Kleron run is using .agents/hooks.json), so this run can't start."
    )
    expect(h.spawned).toEqual([])
    h.chat.stopAll()
    const bare = (current = harness([scripted({ setConfig: 1 })], { signIn: KEY }))
    await expect(
      bare.chat.start({ conversationId: 'c', cwd: EDIT_CWD, toolGate: GATE })
    ).rejects.toThrow(/couldn't attach its tool gate to Antigravity \(no hook is available\)/)
  })
})

describe('agy config helpers', () => {
  const config = (models: string[], modes: string[]): AcpConfig => ({
    values: new Map(),
    choices: new Map([
      ['model', models],
      ['thought_level', ['low', 'medium', 'high', 'xhigh']],
      ['mode', modes]
    ]),
    baseMode: undefined,
    models: undefined,
    currentModel: undefined
  })

  it('splits a model id on the longest base the session offers', () => {
    const c = config(
      [
        'gemini-4-neon',
        'gpt-oss-120b-medium',
        'gemini-pro-orchestrator',
        'gemini-pro-orchestrator-neon'
      ],
      []
    )
    expect(agySplitModel('gemini-4-neon-xhigh', c)).toEqual({
      model: 'gemini-4-neon',
      thought: 'xhigh'
    })
    expect(agySplitModel('gpt-oss-120b-medium', c)).toEqual({ model: 'gpt-oss-120b-medium' })
    expect(agySplitModel('gemini-pro-orchestrator-neon', c)).toEqual({
      model: 'gemini-pro-orchestrator-neon'
    })
    expect(agySplitModel('nope-high', c)).toBeNull()
  })

  it("maps Auto onto agy's auto, or accept-edits where a key session has none", () => {
    const sub = config(['m'], ['default', 'accept-edits', 'auto', 'plan'])
    const key = config(['m'], ['default', 'accept-edits', 'plan'])
    const mode = (c: AcpConfig, m: 'default' | 'auto' | 'plan'): string | undefined =>
      agyConfigFor({ mode: m, model: undefined, effort: undefined }, c).find(
        ([id]) => id === 'mode'
      )?.[1]
    expect(mode(sub, 'auto')).toBe('auto')
    expect(mode(key, 'auto')).toBe('accept-edits')
    expect(mode(key, 'plan')).toBe('plan')
    expect(mode(key, 'default')).toBe('default')
  })

  it('leaves Plan for default, not the mode the session was last in', () => {
    const c = config(['m'], ['default', 'accept-edits', 'auto', 'plan'])
    c.values.set('mode', 'plan')
    c.baseMode = 'accept-edits'
    expect(agyConfigFor({ mode: 'default', model: undefined, effort: undefined }, c)).toEqual([
      ['mode', 'default']
    ])
  })

  it('strips the timestamp lines agy opens tool results with', () => {
    expect(
      stripAgyTimestamps(
        'Created At: 2026-11-27T11:00:10-05:00\nCompleted At: 2026-11-27T11:00:10-05:00\nCommand exited with code 0.\n'
      )
    ).toBe('Command exited with code 0.\n')
    expect(stripAgyTimestamps('no stamps\nCreated At: kept mid-text')).toBe(
      'no stamps\nCreated At: kept mid-text'
    )
  })
})

describe('AgyAcpChat active-tool liveness & turn hooks', () => {
  it('suspends the inactivity timeout while an in-progress tool call is running', async () => {
    const toolCall = {
      sessionUpdate: 'tool_call',
      toolCallId: 'call_long_shell',
      name: 'run_command',
      status: 'in_progress',
      kind: 'execute',
      title: 'Long scan',
      rawInput: { CommandLine: 'python scan.py' }
    }
    const toolDone = {
      sessionUpdate: 'tool_call_update',
      toolCallId: 'call_long_shell',
      status: 'completed',
      rawOutput: 'done'
    }
    const turn: FixtureEntry[] = [
      {
        dir: 'agent',
        t: 0,
        msg: {
          jsonrpc: '2.0',
          method: 'session/update',
          params: { sessionId: SESSION_ID, update: toolCall }
        } as WireMessage
      },
      {
        dir: 'agent',
        t: 140,
        msg: {
          jsonrpc: '2.0',
          method: 'session/update',
          params: { sessionId: SESSION_ID, update: toolDone }
        } as WireMessage
      },
      say('Scan finished.')
    ]
    const h = (current = harness([scripted({ setConfig: 1, turn })], {
      turnTimeoutMs: () => 60,
      watchdogTickMs: 15,
      suspendTimeoutDuringTools: () => true
    }))
    await h.chat.start({ conversationId: 'c1', cwd: EDIT_CWD })
    h.chat.sendUser('c1', 'run scan')
    await vi.waitFor(() => expect(h.of('turn:end')).toHaveLength(1))

    expect(h.of('agent:warning')).toHaveLength(0)
    expect(h.of('turn:end')[0].message).toBe('')
  })

  it('cancels the turn with a warning when onTurnStart calls cancel (oversize task log)', async () => {
    let cleanedUp = false
    const turn: FixtureEntry[] = [
      {
        dir: 'agent',
        t: 0,
        msg: {
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: SESSION_ID,
            update: {
              sessionUpdate: 'tool_call',
              toolCallId: 'call_noisy',
              name: 'run_command',
              status: 'in_progress',
              kind: 'execute',
              title: 'Noisy search',
              rawInput: { CommandLine: 'rg foo .' }
            }
          }
        } as WireMessage
      }
    ]
    const h = (current = harness([scripted({ setConfig: 1, turn })], {
      turnTimeoutMs: () => 5_000,
      cancelGraceMs: 30,
      onTurnStart: ({ cancel }) => {
        cancel('Task log reached 12.0 MB')
        return () => {
          cleanedUp = true
        }
      }
    }))
    await h.chat.start({ conversationId: 'c1', cwd: EDIT_CWD })
    h.chat.sendUser('c1', 'go')
    await vi.waitFor(() => expect(h.of('turn:end')).toHaveLength(1))

    expect(cleanedUp).toBe(true)
    expect(h.of('agent:warning').some((e) => e.message.includes('12.0 MB'))).toBe(true)
    expect(h.of('turn:end')[0].message).toBe('interrupted')
  })
})

describe('AgyAcpChat ask_question settling', () => {
  const askCall = (status: string): FixtureEntry => ({
    dir: 'agent',
    t: 0,
    msg: {
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: SESSION_ID,
        update: {
          sessionUpdate: status === 'in_progress' ? 'tool_call' : 'tool_call_update',
          toolCallId: 'call_ask_open',
          name: 'ask_question',
          kind: 'other',
          status,
          title: 'Run ask_question',
          rawInput: {
            questions: [
              { question: 'Tabs or spaces?', options: ['Tabs', 'Spaces'], is_multi_select: false }
            ]
          }
        }
      }
    } as WireMessage
  })

  const askUpdate = (status: string): FixtureEntry => ({
    dir: 'agent',
    t: 0,
    msg: {
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: SESSION_ID,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'call_ask_open',
          name: 'ask_question',
          kind: 'other',
          status,
          title: 'Run ask_question',
          rawInput: {
            questions: [
              { question: 'Tabs or spaces?', options: ['Tabs', 'Spaces'], is_multi_select: false }
            ]
          }
        }
      }
    } as WireMessage
  })

  const awaitClientCancel: FixtureEntry = {
    dir: 'client',
    t: 0,
    msg: {
      jsonrpc: '2.0',
      method: 'session/cancel',
      params: { sessionId: SESSION_ID }
    } as WireMessage
  }

  it('quietly cancels an open ask_question prompt and raises the card after turn:end (agy 1.6.1)', async () => {
    const script: FixtureEntry[] = [
      ...scripted({ setConfig: 1 }),
      request('session/prompt'),
      askCall('in_progress'),
      askUpdate('pending'),
      awaitClientCancel,
      askUpdate('in_progress'),
      askUpdate('failed'),
      result({ stopReason: 'cancelled' }),
      request('session/prompt'),
      say('ANSWER=Spaces'),
      result({ stopReason: 'end_turn' })
    ]
    let raisedAfterTurnEnd = false
    let instantSendOk = false
    let signal: AbortSignal | undefined
    const h = (current = harness([script], {
      questionSettleMs: 25,
      raiseTurnQuestion: (opts) => {
        raisedAfterTurnEnd = h.of('turn:end').length === 1
        signal = opts.signal
        opts.emit({
          type: 'agent:permission-request',
          message: opts.request.message,
          permission: { requestId: 'q-open', ...opts.request }
        })
        // Answering immediately on card appearance succeeds instead of rejecting as turn-in-flight.
        instantSendOk = h.chat.sendUser('c', 'Spaces')
        return true
      }
    }))

    await h.chat.start({ conversationId: 'c', cwd: '/tmp/agy' })
    expect(h.chat.sendUser('c', 'ask me tabs or spaces')).toBe(true)
    await until(() => h.of('turn:end').length === 2)

    expect(raisedAfterTurnEnd).toBe(true)
    expect(instantSendOk).toBe(true)
    expect(signal?.aborted).toBe(true)
    expect(h.events.findIndex((e) => e.type === 'turn:end')).toBeLessThan(
      h.events.findIndex((e) => e.type === 'agent:permission-request')
    )
    // Quiet cancel must not emit an interrupted notice, warning, or spurious failed tool result.
    expect(h.of('turn:end').map((e) => e.message)).toEqual(['', ''])
    expect(h.of('agent:warning')).toEqual([])
    expect(h.of('agent:tool-result').filter((e) => e.callId === 'call_ask_open')).toEqual([])
    expect(
      h
        .of('agent:reasoning')
        .map((e) => e.content)
        .join('')
    ).toBe('ANSWER=Spaces')
  })

  it('recovers and accepts the answer when a hung ask_question prompt ignores session/cancel', async () => {
    const wedgedScript: FixtureEntry[] = [
      ...scripted({ setConfig: 1 }),
      request('session/prompt'),
      askCall('in_progress'),
      askUpdate('pending')
      // Intentionally no result: prompt hangs even after session/cancel.
    ]
    const respawnScript: FixtureEntry[] = [
      request('initialize'),
      result(INIT),
      request('authenticate'),
      result({}),
      request('session/load'),
      say('replayed prior turn'),
      result({ models: MODELS, configOptions: OPTIONS }),
      request('session/set_config_option'),
      result({ configOptions: OPTIONS }),
      request('session/prompt'),
      say('ANSWER=Spaces'),
      result({ stopReason: 'end_turn' })
    ]
    const raised: unknown[] = []
    const h = (current = harness([wedgedScript, respawnScript], {
      questionSettleMs: 25,
      cancelGraceMs: 25,
      raiseTurnQuestion: (opts) => {
        raised.push(opts.request)
        return true
      }
    }))

    await h.chat.start({ conversationId: 'c', cwd: '/tmp/agy' })
    expect(h.chat.sendUser('c', 'ask me tabs or spaces')).toBe(true)
    await until(() => raised.length === 1)

    expect(h.of('turn:end')).toHaveLength(1)
    expect(h.of('turn:end')[0].message).toBe('')
    expect(h.of('agent:warning')).toEqual([])

    expect(h.chat.sendUser('c', 'Spaces')).toBe(true)
    await until(() => h.of('turn:end').length === 2)
    expect(h.spawned).toHaveLength(2)
    expect(
      h
        .of('agent:reasoning')
        .map((e) => e.content)
        .join('')
    ).toBe('ANSWER=Spaces')
  })

  it('still reports interrupted and suppresses the card when the user explicitly stops the turn', async () => {
    const script: FixtureEntry[] = [
      ...scripted({ setConfig: 1 }),
      request('session/prompt'),
      askCall('in_progress'),
      askUpdate('pending'),
      awaitClientCancel,
      askUpdate('failed'),
      result({ stopReason: 'cancelled' })
    ]
    const raised: unknown[] = []
    const h = (current = harness([script], {
      questionSettleMs: 5_000,
      raiseTurnQuestion: (opts) => {
        raised.push(opts.request)
        return true
      }
    }))

    await h.chat.start({ conversationId: 'c', cwd: '/tmp/agy' })
    expect(h.chat.sendUser('c', 'ask me tabs or spaces')).toBe(true)
    await until(() => h.of('agent:tool-use').some((e) => e.toolName === 'AskUserQuestion'))
    h.chat.interrupt('c')
    await until(() => h.of('turn:end').length === 1)

    expect(h.of('turn:end')[0].message).toBe('interrupted')
    expect(raised).toEqual([])
  })
})
