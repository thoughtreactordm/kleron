import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import probe from './fixtures/codex-app-server.json'
import { describe, expect, it } from 'vitest'
import { CodexParser } from '../CodexParserService'
import type { StreamEvent } from '../../../shared/streamEvents'

function run(
  transportMode: 'one-shot' | 'stream-session',
  lines: object[]
): { events: StreamEvent[]; parser: CodexParser } {
  const events: StreamEvent[] = []
  const parser = new CodexParser(
    'stream:conv1',
    'Codex',
    (e: StreamEvent) => events.push(e),
    () => {},
    () => {},
    transportMode
  )
  parser.feed(lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  return { events, parser }
}

const types = (events: StreamEvent[]): string[] => events.map((e) => e.type)

describe('CodexParser — stream-session lifecycle', () => {
  it('emits agent:started once, then turn:start / turn:end per turn', () => {
    const { events } = run('stream-session', [
      { type: 'thread.started', thread_id: 'thr_1' },
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: 'hi' } },
      { type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } },
      // second turn (a `resume` spawn re-emits thread.started with the same id)
      { type: 'thread.started', thread_id: 'thr_1' },
      { type: 'turn.started' },
      { type: 'turn.completed', usage: { input_tokens: 3, output_tokens: 2 } }
    ])

    expect(types(events).filter((t) => t === 'agent:started')).toHaveLength(1)
    expect(types(events).filter((t) => t === 'turn:start')).toHaveLength(2)
    expect(types(events).filter((t) => t === 'turn:end')).toHaveLength(2)
    // Never a per-turn agent:complete in stream mode (that's session-end only).
    expect(types(events)).not.toContain('agent:complete')

    const turnStart = events.find((e) => e.type === 'turn:start')
    expect(turnStart?.sessionId).toBe('thr_1')
  })

  it('lists the files of the last turn in the handoff, also in a chat past 1000 events', () => {
    const handoffs: string[][] = []
    const parser = new CodexParser(
      'stream:conv1',
      'Codex',
      () => {},
      () => {},
      (h) => handoffs.push(h.filesChanged.map((f) => f.path)),
      'stream-session'
    )
    const feed = (...lines: object[]): void =>
      parser.feed(lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
    const message = { type: 'item.completed', item: { type: 'agent_message', text: 'hi' } }
    const edit = {
      type: 'item.completed',
      item: { type: 'file_change', id: 'f1', changes: [{ path: '/repo/a.ts', kind: 'update' }] }
    }
    const end = { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }

    feed({ type: 'turn.started' }, ...Array.from({ length: 1100 }, () => message), end)
    feed({ type: 'turn.started' }, edit, end)
    expect(handoffs.at(-1)).toEqual(['/repo/a.ts'])
  })

  it('one-shot mode keeps the single agent:started, no turn events', () => {
    const { events } = run('one-shot', [
      { type: 'thread.started', thread_id: 'thr_1' },
      { type: 'turn.started' },
      { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }
    ])
    expect(types(events)).toContain('agent:started')
    expect(types(events)).not.toContain('turn:start')
    expect(types(events)).not.toContain('turn:end')
  })

  it('emits best-effort token and cost usage snapshots from turn completion', () => {
    const costs: unknown[] = []
    const events: StreamEvent[] = []
    const parser = new CodexParser(
      'stream:conv1',
      'Codex',
      (e: StreamEvent) => events.push(e),
      (cost) => costs.push(cost),
      () => {},
      'stream-session'
    )

    parser.feed(
      [
        JSON.stringify({ type: 'thread.started', thread_id: 'thr_1' }),
        JSON.stringify({ type: 'turn.started' }),
        JSON.stringify({
          type: 'turn.completed',
          usage: {
            input_tokens: 1000,
            output_tokens: 250,
            cached_input_tokens: 400,
            total_cost_usd: 0.0123
          }
        })
      ].join('\n') + '\n'
    )

    const usage = events.filter((e) => e.type === 'agent:usage').at(-1)
    expect(usage).toMatchObject({
      usageSource: 'codex',
      inputTokens: 1000,
      outputTokens: 250,
      cacheReadTokens: 400,
      costUsd: 0.0123
    })
    expect(costs.at(-1)).toMatchObject({
      inputTokens: 1000,
      outputTokens: 250,
      cacheReadTokens: 400,
      costUsd: 0.0123
    })
  })
})

describe('CodexParser — todo_list → Task diffing', () => {
  it('creates tasks on first sight and updates only changed items', () => {
    const { events } = run('stream-session', [
      { type: 'thread.started', thread_id: 't' },
      { type: 'turn.started' },
      {
        type: 'item.completed',
        item: {
          type: 'todo_list',
          items: [
            { text: 'Write code', completed: false },
            { text: 'Run tests', completed: false }
          ]
        }
      },
      // second tick: first item now done, plus a new third item already done
      {
        type: 'item.completed',
        item: {
          type: 'todo_list',
          items: [
            { text: 'Write code', completed: true },
            { text: 'Run tests', completed: false },
            { text: 'Ship', completed: true }
          ]
        }
      }
    ])

    const toolEvents = events.filter((e) => e.type === 'agent:tool-use')
    const creates = toolEvents.filter((e) => e.toolName === 'TaskCreate')
    const updates = toolEvents.filter((e) => e.toolName === 'TaskUpdate')

    expect(creates.map((e) => (e.toolInput as { subject: string }).subject)).toEqual([
      'Write code',
      'Run tests',
      'Ship'
    ])

    const updateIds = updates.map((e) => (e.toolInput as { taskId: string }).taskId)
    expect(updateIds).toContain('1')
    expect(updateIds).toContain('3')
    // Item 2 never changed → no update for task id 2.
    expect(updateIds).not.toContain('2')

    // Positional ids: the Nth create maps to checklist id N.
    expect(
      updates.find((e) => (e.toolInput as { taskId: string }).taskId === '1')?.toolInput
    ).toMatchObject({ status: 'completed' })
  })
})

describe('CodexParser — update_plan normalization', () => {
  it('emits normalized update_plan events across item shapes and deduplicates identical phases', () => {
    const { events } = run('stream-session', [
      { type: 'thread.started', thread_id: 't' },
      { type: 'turn.started' },
      // 1. Direct update_plan item (started + completed with same plan → emitted once)
      {
        type: 'item.started',
        item: {
          type: 'update_plan',
          explanation: 'Kickoff',
          plan: [
            { step: 'Inspect store', status: 'in_progress' },
            { step: 'Add tests', status: 'pending' }
          ]
        }
      },
      {
        type: 'item.completed',
        item: {
          type: 'update_plan',
          explanation: 'Kickoff',
          plan: [
            { step: 'Inspect store', status: 'in_progress' },
            { step: 'Add tests', status: 'pending' }
          ]
        }
      },
      // 2. function_call with JSON-encoded arguments updating status
      {
        type: 'item.completed',
        item: {
          type: 'function_call',
          name: 'update_plan',
          arguments: JSON.stringify({
            plan: [
              { step: 'Inspect store', status: 'completed' },
              { step: 'Add tests', status: 'in_progress' }
            ]
          })
        }
      },
      // 3. mcp_tool_call with tool: 'update_plan' — no orphan tool-result on completed
      {
        type: 'item.started',
        item: {
          type: 'mcp_tool_call',
          server: 'codex',
          tool: 'update_plan',
          arguments: {
            plan: [
              { step: 'Inspect store', status: 'completed' },
              { step: 'Add tests', status: 'completed' }
            ]
          }
        }
      },
      {
        type: 'item.completed',
        item: {
          type: 'mcp_tool_call',
          server: 'codex',
          tool: 'update_plan',
          arguments: {
            plan: [
              { step: 'Inspect store', status: 'completed' },
              { step: 'Add tests', status: 'completed' }
            ]
          },
          result: 'Plan updated'
        }
      }
    ])

    const planEvents = events.filter(
      (e) => e.type === 'agent:tool-use' && e.toolName === 'update_plan'
    )
    expect(planEvents).toHaveLength(3)
    expect(planEvents[0].toolInput).toEqual({
      explanation: 'Kickoff',
      plan: [
        { step: 'Inspect store', status: 'in_progress' },
        { step: 'Add tests', status: 'pending' }
      ]
    })
    expect(planEvents[1].toolInput).toEqual({
      plan: [
        { step: 'Inspect store', status: 'completed' },
        { step: 'Add tests', status: 'in_progress' }
      ]
    })
    expect(planEvents[2].toolInput).toEqual({
      plan: [
        { step: 'Inspect store', status: 'completed' },
        { step: 'Add tests', status: 'completed' }
      ]
    })

    // No orphan agent:tool-result should leak from update_plan calls.
    expect(events.filter((e) => e.type === 'agent:tool-result')).toEqual([])
  })
})

describe('CodexParser — completeStaleTurn safety net', () => {
  it('reports a crash when process exits without turn.completed', () => {
    const events: StreamEvent[] = []
    const parser = new CodexParser(
      'stream:conv1',
      'Codex',
      (e: StreamEvent) => events.push(e),
      () => {},
      () => {},
      'stream-session'
    )

    parser.feed(
      [
        JSON.stringify({ type: 'thread.started', thread_id: 'thr_1' }),
        JSON.stringify({ type: 'turn.started' }),
        JSON.stringify({
          type: 'item.completed',
          item: { type: 'agent_message', text: 'working...' }
        })
      ].join('\n') + '\n'
    )

    // Process exits without turn.completed
    parser.completeStaleTurn()

    const turnEnds = events.filter((e) => e.type === 'agent:error')
    expect(turnEnds).toHaveLength(1)
    expect(turnEnds[0].message).toContain('process exit')
  })

  it('does not double-emit turn:end when turn.completed was received', () => {
    const { events, parser } = run('stream-session', [
      { type: 'thread.started', thread_id: 'thr_1' },
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: 'done' } },
      { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }
    ])

    parser.completeStaleTurn()

    const turnEnds = events.filter((e) => e.type === 'turn:end')
    expect(turnEnds).toHaveLength(1)
  })

  it('flushes a trailing JSONL line missing its newline', () => {
    const events: StreamEvent[] = []
    const parser = new CodexParser(
      'stream:conv1',
      'Codex',
      (e: StreamEvent) => events.push(e),
      () => {},
      () => {},
      'stream-session'
    )

    // Feed turn.completed WITHOUT trailing newline — it stays in the buffer
    parser.feed(
      JSON.stringify({ type: 'thread.started', thread_id: 'thr_1' }) +
        '\n' +
        JSON.stringify({ type: 'turn.started' }) +
        '\n' +
        JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })
    )

    // No turn:end yet because turn.completed is still in the buffer
    expect(events.filter((e) => e.type === 'turn:end')).toHaveLength(0)

    // completeStaleTurn flushes the buffer and finds the real turn.completed
    parser.completeStaleTurn()

    expect(events.filter((e) => e.type === 'turn:end')).toHaveLength(1)
  })

  it('is a no-op for one-shot mode', () => {
    const events: StreamEvent[] = []
    const parser = new CodexParser(
      'tab1',
      'Codex',
      (e: StreamEvent) => events.push(e),
      () => {},
      () => {},
      'one-shot'
    )

    parser.feed(
      JSON.stringify({ type: 'thread.started', thread_id: 'thr_1' }) +
        '\n' +
        JSON.stringify({ type: 'turn.started' }) +
        '\n'
    )

    const before = events.length
    parser.completeStaleTurn()
    expect(events.length).toBe(before)
  })
})

describe('CodexParser — error event message extraction', () => {
  it('prefers event.error.message, falls back to top-level event.message, then Unknown error', () => {
    const nested = run('stream-session', [
      { type: 'error', error: { message: 'nested failure' }, message: 'top failure' }
    ])
    expect(nested.events).toEqual([
      expect.objectContaining({ type: 'agent:error', message: 'nested failure' })
    ])

    const topLevel = run('stream-session', [{ type: 'error', message: 'rate limit hit' }])
    expect(topLevel.events).toEqual([
      expect.objectContaining({ type: 'agent:error', message: 'rate limit hit' })
    ])

    const empty = run('stream-session', [{ type: 'error' }])
    expect(empty.events).toEqual([
      expect.objectContaining({ type: 'agent:error', message: 'Unknown error' })
    ])
  })
})

describe('Codex exec turn boundaries', () => {
  it('keeps warnings live and settles failures, crashes and interrupts once', () => {
    const { parser, events } = run('stream-session', [
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'error', message: 'retrying' } },
      { type: 'warning', message: 'rerouted' },
      { type: 'item.completed', item: { type: 'agent_message', text: 'answer' } },
      { type: 'turn.failed', error: { message: 'failed' } }
    ])
    parser.completeStaleTurn('exit code 1')
    parser.beginTurn()
    parser.completeStaleTurn('SIGSEGV')
    parser.beginTurn()
    parser.markTurnInterrupted()
    parser.feed('{"type":"turn.failed"}\n')
    parser.completeStaleTurn('SIGINT')
    expect(types(events)).toEqual([
      'turn:start',
      'agent:warning',
      'agent:warning',
      'agent:reasoning',
      'agent:error',
      'agent:error',
      'turn:end'
    ])
    expect(events.at(-2)?.message).toContain('SIGSEGV')
    expect(events.at(-1)?.message).toContain('interrupted')
  })

  it('pairs reversed results and each file across repeated snapshots and reused IDs', () => {
    const a = { type: 'command_execution', id: 'A' }
    const b = { type: 'mcp_tool_call', id: 'B', tool: 'read' }
    const files = { type: 'file_change', id: 'F', changes: [{ path: 'x' }, { path: 'y' }] }
    const { events, parser } = run('stream-session', [
      { type: 'turn.started' },
      ...[a, b, files].map((item) => ({ type: 'item.started', item })),
      { type: 'item.updated', item: files },
      ...[b, { ...files, changes: [] }, a].map((item) => ({ type: 'item.completed', item }))
    ])
    const ids = events.slice(1).map((e) => e.callId)
    const [shell, mcp, x, y] = ids
    expect(new Set(ids.slice(0, 4)).size).toBe(4)
    expect(ids.every(Boolean)).toBe(true)
    expect(ids.slice(4)).toEqual([mcp, x, y, shell])
    parser.beginTurn()
    parser.feed(JSON.stringify({ type: 'item.started', item: a }) + '\n')
    expect(events.at(-1)?.callId).not.toBe(shell)
  })
})

describe('Codex App Server compatibility', () => {
  it('preserves the resume anchor and answer across exec and server history', () => {
    const { exec, resume, resumed, serverStart, execResume } = probe.observed
    const { events } = run('stream-session', exec)
    expect(events.find((e) => e.type === 'turn:start')?.sessionId).toBe(resume.params.threadId)
    expect(resumed.result.thread.id).toBe(resume.params.threadId)
    expect(events.filter((e) => e.type === 'agent:reasoning').map((e) => e.message)).toEqual(
      resumed.result.thread.turns[0].items
        .filter((i) => i.type === 'agentMessage')
        .map((i) => i.text)
    )
    const reverse = run('stream-session', [execResume, { type: 'turn.started' }])
    expect(reverse.events.find((e) => e.type === 'turn:start')?.sessionId).toBe(
      serverStart.result.thread.id
    )
  })
  it.skipIf(!process.env.CODEX_SCHEMA_DIR)(
    'retains the stable protocol subset in a generated schema',
    () => {
      const required = {
        ClientRequest: [
          'initialize',
          'account/read',
          'thread/start',
          'thread/resume',
          'thread/read',
          'turn/start',
          'turn/interrupt',
          'turn/steer',
          'hooks/list',
          'mcpServerStatus/list'
        ],
        ServerRequest: [
          probe.synthetic.approval.method,
          'item/fileChange/requestApproval',
          'item/permissions/requestApproval',
          'item/tool/requestUserInput'
        ],
        ServerNotification: [
          probe.synthetic.expired.method,
          'turn/started',
          'turn/completed',
          'item/started',
          'item/completed',
          'item/agentMessage/delta',
          'item/reasoning/summaryTextDelta',
          'serverRequest/resolved',
          'model/rerouted',
          'hook/started',
          'hook/completed'
        ]
      }
      for (const [name, methods] of Object.entries(required)) {
        const schema = JSON.parse(
          readFileSync(join(process.env.CODEX_SCHEMA_DIR!, name + '.json'), 'utf8')
        )
        expect(
          schema.oneOf.flatMap(
            (entry: { properties: { method: { enum: string[] } } }) => entry.properties.method.enum
          )
        ).toEqual(expect.arrayContaining(methods))
      }
    }
  )
})
