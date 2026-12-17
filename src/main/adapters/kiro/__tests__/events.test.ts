import { describe, expect, it } from 'vitest'
import {
  createKiroEventState,
  normalizeKiroUpdate,
  settleKiroTurn,
  type KiroEvent,
  type KiroEventState,
  type KiroUpdate
} from './kiroAcp'
import { displayPath } from '../../acp/events'
import { kiroMeta, type KiroUpdateMeta } from '../types'
import { TOOL_RESULT_MAX_CHARS } from '../../../../shared/streamEvents'
import { fixtureNames, loadFixture, wireMessages } from './fixtures'

const TRANSCRIPT = new Set([
  'user_message_chunk',
  'agent_message_chunk',
  'agent_thought_chunk',
  'tool_call',
  'tool_call_update',
  'plan'
])

interface Run {
  events: KiroEvent[]
  /** Events per settled turn, settle results included. */
  turns: KiroEvent[][]
  state: KiroEventState
  cwd: string
}

/**
 * Replay a fixture the way KiroAcpSession feeds `events.ts`: replayed updates
 * dropped, transcript only inside a `session/prompt`, and the prompt response
 * settling the turn.
 */
function run(name: string): Run {
  const state = createKiroEventState()
  const events: KiroEvent[] = []
  const turns: KiroEvent[][] = []
  const prompts = new Set<unknown>()
  let turn: KiroEvent[] | null = null
  let cwd = '/'
  for (const { dir, msg } of wireMessages(loadFixture(name))) {
    if (dir === 'client') {
      if (msg.method === 'session/new' || msg.method === 'session/load') {
        cwd = String((msg.params as { cwd: string }).cwd)
      }
      if (msg.method === 'session/prompt') {
        prompts.add(msg.id)
        turn = []
      }
      continue
    }
    if (msg.method === 'session/update') {
      const update = (msg.params as { update: KiroUpdate }).update
      if (kiroMeta<KiroUpdateMeta>(update)?.replay === true) continue
      if (!turn && TRANSCRIPT.has(update.sessionUpdate)) continue
      const out = normalizeKiroUpdate(update, state, { cwd })
      events.push(...out)
      turn?.push(...out)
    } else if (!msg.method && msg.id != null && prompts.has(msg.id) && turn) {
      const out = settleKiroTurn(state)
      events.push(...out)
      turn.push(...out)
      turns.push(turn)
      turn = null
    }
  }
  return { events, turns, state, cwd }
}

const update = (u: Record<string, unknown>): KiroUpdate => u as unknown as KiroUpdate
const of = (events: KiroEvent[], type: KiroEvent['type']): KiroEvent[] =>
  events.filter((e) => e.type === type)
const TOOL_USES = new Set(['agent:tool-use', 'agent:file-edit', 'agent:shell-cmd'])

describe('normalizeKiroUpdate', () => {
  it('streams prose as agent:reasoning and thoughts as agent:thinking', () => {
    const { events } = run('streaming')
    const prose = of(events, 'agent:reasoning')
      .map((e) => e.content)
      .join('')
    expect(prose).toContain('CERULEAN')

    const state = createKiroEventState()
    const thought = normalizeKiroUpdate(
      update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hmm' } }),
      state,
      { cwd: '/ws' }
    )
    expect(thought).toEqual([{ type: 'agent:thinking', message: '', content: 'hmm' }])
  })

  it('merges tool-call patches by id and keeps identity across interleaved calls', () => {
    const state = createKiroEventState()
    const ctx = { cwd: '/ws' }
    const feed = (u: Record<string, unknown>): KiroEvent[] =>
      normalizeKiroUpdate(update(u), state, ctx)
    const events = [
      ...feed({
        sessionUpdate: 'tool_call',
        toolCallId: 'a',
        title: 'Read File',
        kind: 'read',
        status: 'pending',
        rawInput: { path: '/ws/src/a.ts' }
      }),
      ...feed({
        sessionUpdate: 'tool_call',
        toolCallId: 'b',
        title: 'Grep Search',
        kind: 'search',
        status: 'pending',
        rawInput: { query: 'TODO' }
      }),
      ...feed({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'in_progress' }),
      ...feed({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'b',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'no matches' } }]
      }),
      ...feed({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'a',
        status: 'completed',
        rawOutput: { message: 'file body' }
      })
    ]
    expect(events.map((e) => [e.type, e.callId])).toEqual([
      ['agent:tool-use', 'a'],
      ['agent:tool-use', 'b'],
      ['agent:tool-result', 'b'],
      ['agent:tool-result', 'a']
    ])
    expect(events[0]).toMatchObject({
      toolName: 'Read',
      message: 'Read: src/a.ts',
      toolInput: { file_path: 'src/a.ts' }
    })
    expect(events[1]).toMatchObject({ toolName: 'Grep', message: 'Grep Search' })
    expect(events[2]).toMatchObject({ content: 'no matches', isError: false })
    expect(events[3]).toMatchObject({ content: 'file body', isError: false })
  })

  it('keeps one tool-use and one result per call id across a recorded turn', () => {
    const { events } = run('streaming')
    const uses = events.filter((e) => TOOL_USES.has(e.type)).map((e) => e.callId)
    const results = of(events, 'agent:tool-result').map((e) => e.callId)
    expect(uses.length).toBeGreaterThanOrEqual(3)
    expect(new Set(uses).size).toBe(uses.length)
    expect([...results].sort()).toEqual([...uses].sort())
    for (const id of uses) {
      const use = events.findIndex((e) => TOOL_USES.has(e.type) && e.callId === id)
      const result = events.findIndex((e) => e.type === 'agent:tool-result' && e.callId === id)
      expect(use).toBeLessThan(result)
    }
  })

  it('renders an edit as a workspace-relative diff, once its diff arrives', () => {
    const { events } = run('streaming')
    const edits = of(events, 'agent:file-edit')
    expect(edits).toHaveLength(1)
    expect(edits[0]).toMatchObject({
      toolName: 'Edit',
      message: 'Edit: notes.txt',
      toolInput: {
        file_path: 'notes.txt',
        old_string: 'The secret word is PERIWINKLE.',
        new_string: 'The secret word is CERULEAN.'
      }
    })
    // Never a file:// URI, anywhere.
    expect(JSON.stringify(events)).not.toContain('file://')
  })

  it('shows a rejected write as a failed chip, not a diff', () => {
    const { events } = run('permission-reject')
    expect(of(events, 'agent:file-edit')).toHaveLength(0)
    const write = events.find((e) => e.type === 'agent:tool-use' && e.toolName === 'Edit')
    expect(write?.toolInput).toEqual({ file_path: 'denied.txt' })
    const result = events.find((e) => e.type === 'agent:tool-result' && e.callId === write?.callId)
    expect(result).toMatchObject({ isError: true })
    expect(result?.content).toContain('rejected')
  })

  it('maps a new file to Write with its content', () => {
    const state = createKiroEventState()
    const [use] = normalizeKiroUpdate(
      update({
        sessionUpdate: 'tool_call',
        toolCallId: 'w',
        title: 'Write File',
        kind: 'edit',
        status: 'completed',
        content: [{ type: 'diff', path: 'file:///ws/new.txt', newText: 'hello\n' }]
      }),
      state,
      { cwd: '/ws' }
    )
    expect(use).toMatchObject({
      type: 'agent:file-edit',
      toolName: 'Write',
      toolInput: { file_path: 'new.txt', content: 'hello\n' }
    })
  })

  it('maps shell success and failure to Bash chips with their output', () => {
    const ok = run('streaming').events
    const shell = of(ok, 'agent:shell-cmd')
    expect(shell).toHaveLength(1)
    expect(shell[0]).toMatchObject({
      toolName: 'Bash',
      toolInput: { command: 'cat /tmp/kiro-probe/ws-stream/notes.txt' }
    })
    const okResult = ok.find((e) => e.type === 'agent:tool-result' && e.callId === shell[0].callId)
    expect(okResult).toMatchObject({
      content: 'The secret word is CERULEAN.\nSecond line.\n',
      isError: false
    })

    const rejected = run('permission-reject').events
    const denied = of(rejected, 'agent:shell-cmd')[0]
    expect(denied.toolInput).toMatchObject({ command: 'touch denied-shell.txt', cwd: '.' })
    const deniedResult = rejected.find(
      (e) => e.type === 'agent:tool-result' && e.callId === denied.callId
    )
    expect(deniedResult).toMatchObject({ isError: true })
    expect(deniedResult?.content).toContain('rejected')
  })

  it('flags a non-zero exit and truncates long shell output', () => {
    const state = createKiroEventState()
    const ctx = { cwd: '/ws' }
    normalizeKiroUpdate(
      update({
        sessionUpdate: 'tool_call',
        toolCallId: 's',
        kind: 'execute',
        status: 'pending',
        rawInput: { command: 'make' }
      }),
      state,
      ctx
    )
    const [result] = normalizeKiroUpdate(
      update({
        sessionUpdate: 'tool_call_update',
        toolCallId: 's',
        status: 'completed',
        rawOutput: { output: 'x'.repeat(TOOL_RESULT_MAX_CHARS + 500), exitCode: 2 }
      }),
      state,
      ctx
    )
    expect(result.isError).toBe(true)
    expect(result.content).toHaveLength(TOOL_RESULT_MAX_CHARS)
    expect(result.truncated).toBe(true)
    expect(result.exitCode).toBe(2)
  })

  it('reports context use and completed turns as kiro usage', () => {
    const { events } = run('streaming')
    const usage = of(events, 'agent:usage')
    expect(usage.every((e) => e.usageSource === 'kiro')).toBe(true)
    expect(usage.some((e) => typeof e.contextPercentUsed === 'number')).toBe(true)
    // Two prompts in the capture, one turn_completion each.
    expect(usage.filter((e) => e.turnCount != null).map((e) => e.turnCount)).toEqual([1, 2])
  })

  it('reports per-turn credits and a running session total', () => {
    const state = createKiroEventState()
    const completion = (summaries: unknown[]): ReturnType<typeof normalizeKiroUpdate> =>
      normalizeKiroUpdate(
        update({
          sessionUpdate: 'session_info_update',
          _meta: { kiro: { kind: 'turn_completion', promptTurnSummaries: summaries } }
        }),
        state,
        { cwd: '/' }
      )
    const credit = (usage: number): unknown => ({ unit: 'credit', unitPlural: 'credits', usage })
    const [first] = completion([credit(0.05)])
    expect(first).toMatchObject({ turnCreditsUsed: 0.05, creditsUsed: 0.05, creditUnit: 'credits' })
    const [second] = completion([credit(0.02), credit(0.01)])
    expect(second.turnCreditsUsed).toBeCloseTo(0.03)
    expect(second.creditsUsed).toBeCloseTo(0.08)
    // A failed turn bills nothing: the turn still counts, the credits don't move.
    const [failed] = completion([])
    expect(failed).toMatchObject({ turnCount: 3 })
    expect(failed.creditsUsed).toBeUndefined()
  })

  it('bills credits from a captured stream, aborted turns included', () => {
    const { events } = run('cancel')
    const billed = of(events, 'agent:usage').filter((e) => e.turnCreditsUsed != null)
    expect(billed.length).toBe(2)
    expect(billed[1].creditsUsed).toBeCloseTo(
      billed[0].turnCreditsUsed! + billed[1].turnCreditsUsed!
    )
  })

  it('surfaces the session title', () => {
    const { events } = run('auth-callback')
    expect(of(events, 'agent:title').map((e) => e.title)).toContain('Reply with exactly: pong')
  })

  it('reports Kiro-side model and mode changes', () => {
    const { events } = run('config')
    const config = of(events, 'agent:config')
    expect(config.length).toBeGreaterThan(0)
    const first = config[0].config!
    expect(first.model).toEqual(expect.any(String))
    expect(first.mode).toEqual(expect.any(String))
    const model = first.options?.find((o) => o.id === 'model')
    expect(model?.currentValue).toBe(first.model)
    expect(model?.values.map((v) => v.value)).toContain(first.model)

    const [mode] = normalizeKiroUpdate(
      update({ sessionUpdate: 'current_mode_update', currentModeId: 'plan' }),
      createKiroEventState(),
      { cwd: '/ws' }
    )
    expect(mode).toMatchObject({ type: 'agent:config', config: { mode: 'plan' } })
  })

  it('names MCP tools the way Kleron already does', () => {
    const { events } = run('mcp-new')
    const mcp = events.filter((e) => e.toolName?.startsWith('mcp__'))
    expect(mcp.length).toBeGreaterThan(0)
    expect(mcp[0].toolName).toBe('mcp__kleron-probe__probe_echo')
    expect(mcp[0].toolInput).not.toHaveProperty('_meta')
  })

  it('ignores plans and unknown kinds without failing; command lists surface', () => {
    const state = createKiroEventState()
    const ctx = { cwd: '/ws' }
    for (const u of [
      {
        sessionUpdate: 'plan',
        entries: [{ content: 'step', priority: 'high', status: 'pending' }]
      },
      { sessionUpdate: 'brand_new_kind', anything: true },
      { sessionUpdate: 'session_info_update', _meta: { kiro: { kind: 'focus_update' } } }
    ]) {
      expect(normalizeKiroUpdate(update(u), state, ctx)).toEqual([])
    }
    // Since the composer surface landed, an (empty) command list is an
    // agent:commands clear, not a drop.
    expect(
      normalizeKiroUpdate(
        update({ sessionUpdate: 'available_commands_update', availableCommands: [] }),
        state,
        ctx
      )
    ).toEqual([{ type: 'agent:commands', message: '', commands: [] }])
    expect(Object.fromEntries(state.ignored)).toEqual({
      plan: 1,
      brand_new_kind: 1,
      'session_info_update:focus_update': 1
    })
  })

  it('settles every fixture turn exactly once, closing open tool cards', () => {
    for (const name of fixtureNames()) {
      const { turns, state } = run(name)
      expect(state.tools.size, name).toBe(0)
      for (const turn of turns) {
        const uses = turn.filter((e) => TOOL_USES.has(e.type)).map((e) => e.callId)
        const results = of(turn, 'agent:tool-result').map((e) => e.callId)
        expect([...results].sort(), name).toEqual([...uses].sort())
      }
    }
    // A call Kiro never finished gets one error result at settle.
    const state = createKiroEventState()
    normalizeKiroUpdate(
      update({ sessionUpdate: 'tool_call', toolCallId: 'x', kind: 'read', status: 'pending' }),
      state,
      { cwd: '/ws' }
    )
    expect(settleKiroTurn(state)).toMatchObject([
      { type: 'agent:tool-result', callId: 'x', isError: true }
    ])
    expect(settleKiroTurn(state)).toEqual([])
  })
})

describe('displayPath', () => {
  const ctx = { cwd: '/ws' }
  it('makes workspace paths relative and never keeps file:// URIs', () => {
    expect(displayPath('/ws/src/a.ts', ctx)).toBe('src/a.ts')
    expect(displayPath('/ws', ctx)).toBe('.')
    expect(displayPath('file:///ws/src/a%20b.ts', ctx)).toBe('src/a b.ts')
    expect(displayPath('/ws/../outside.txt', ctx)).toBe('/outside.txt')
    expect(displayPath('/elsewhere/x', ctx)).toBe('/elsewhere/x')
    expect(displayPath(undefined, ctx)).toBe('')
  })
})
