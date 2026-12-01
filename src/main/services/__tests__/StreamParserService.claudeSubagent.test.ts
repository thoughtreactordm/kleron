import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent, TransportMode } from '../../../shared/streamEvents'

// The parser module's only Electron-bound import is `broadcast` (used by the
// manager class, not AgentParser). Stub it so importing the module stays
// Electron-free ([[vitest-no-electron-stub]]).
vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')
type AgentParserInstance = InstanceType<typeof AgentParser>

/** Drive an AgentParser with raw NDJSON frames and collect every StreamEvent.
 *  Returns the parser too so tests can assert on `hasPendingBackgroundTasks()`. */
function run(
  frames: object[],
  transportMode: TransportMode = 'stream-session'
): { events: StreamEvent[]; parser: AgentParserInstance } {
  const events: StreamEvent[] = []
  const parser = new AgentParser(
    'stream:conv1',
    'Claude',
    (e: StreamEvent) => events.push(e),
    () => {},
    () => {},
    transportMode
  )
  parser.feed(frames.map((f) => JSON.stringify(f)).join('\n') + '\n')
  return { events, parser }
}

// ---------------------------------------------------------------------------
// Frames trimmed and redacted from
// docs/logs/claude-subagent-stream-capture-2026-09-17.ndjson (Claude Code CLI
// 2.1.270, haiku, one backgrounded `Agent` subagent that computes 17*23).
// Long signatures/uuids/usage noise stripped; structural fields (parent_tool_
// use_id, subagent_type, task_description, task_type, prompt) kept verbatim.
// Confirmed ordering from the real capture: task_started (line 8) precedes
// the first tagged child message (line 13) — the child's own tool_use /
// tool_result frames below are synthesized (the real subagent never called a
// tool) using the same shape as the captured child text message.
// ---------------------------------------------------------------------------

const PARENT_TOOL_USE = {
  type: 'assistant',
  message: {
    model: 'claude-haiku-4-5-20251001',
    content: [
      {
        type: 'tool_use',
        id: 'toolu_parent1',
        name: 'Agent',
        input: {
          description: 'Calculate 17 times 23',
          prompt: 'Compute 17*23 without using any tools. Just calculate it and report the number.'
        }
      }
    ]
  },
  parent_tool_use_id: null,
  session_id: 'sess-1'
}

const ASYNC_LAUNCH_TOOL_RESULT = {
  type: 'user',
  message: {
    role: 'user',
    content: [
      {
        tool_use_id: 'toolu_parent1',
        type: 'tool_result',
        content: [{ type: 'text', text: 'Async agent launched successfully. agentId: task1 …' }]
      }
    ]
  },
  parent_tool_use_id: null,
  session_id: 'sess-1'
}

const TASK_STARTED = {
  type: 'system',
  subtype: 'task_started',
  task_id: 'task1',
  tool_use_id: 'toolu_parent1',
  description: 'Calculate 17 times 23',
  subagent_type: 'general-purpose',
  is_backgrounded: true,
  spawn_depth: 1,
  task_type: 'local_agent',
  prompt: 'Compute 17*23 without using any tools. Just calculate it and report the number.',
  session_id: 'sess-1'
}

const CHILD_TEXT = {
  type: 'assistant',
  message: {
    model: 'claude-haiku-4-5-20251001',
    content: [{ type: 'text', text: '17 × 23 = 391' }],
    usage: { input_tokens: 10, output_tokens: 8, cache_creation_input_tokens: 15856 }
  },
  parent_tool_use_id: 'toolu_parent1',
  subagent_type: 'general-purpose',
  task_description: 'Calculate 17 times 23',
  session_id: 'sess-1'
}

// Synthesized (not in the capture — the real subagent never called a tool):
// same wrapper shape as CHILD_TEXT, with a tool_use / tool_result pair.
const CHILD_TOOL_USE = {
  type: 'assistant',
  message: {
    model: 'claude-haiku-4-5-20251001',
    content: [
      { type: 'tool_use', id: 'toolu_child_bash1', name: 'Bash', input: { command: 'echo test' } }
    ]
  },
  parent_tool_use_id: 'toolu_parent1',
  subagent_type: 'general-purpose',
  task_description: 'Calculate 17 times 23',
  session_id: 'sess-1'
}

const CHILD_TOOL_RESULT = {
  type: 'user',
  message: {
    role: 'user',
    content: [
      {
        type: 'tool_result',
        tool_use_id: 'toolu_child_bash1',
        content: [{ type: 'text', text: 'test' }]
      }
    ]
  },
  parent_tool_use_id: 'toolu_parent1',
  session_id: 'sess-1'
}

const TASK_UPDATED = {
  type: 'system',
  subtype: 'task_updated',
  task_id: 'task1',
  patch: { status: 'completed', end_time: 1789621916232 }
}

const TASK_NOTIFICATION = {
  type: 'system',
  subtype: 'task_notification',
  task_id: 'task1',
  tool_use_id: 'toolu_parent1',
  status: 'completed',
  output_file: 'C:\\tmp\\tasks\\task1.output',
  summary: '17 × 23 = 391',
  usage: { total_tokens: 16068, tool_uses: 0, duration_ms: 1884 }
}

const PARENT_TEXT = {
  type: 'assistant',
  message: {
    model: 'claude-haiku-4-5-20251001',
    content: [
      {
        type: 'text',
        text: "I've launched a subagent to calculate 17*23. Waiting for it to complete..."
      }
    ],
    usage: {
      input_tokens: 8,
      output_tokens: 1,
      cache_creation_input_tokens: 1370,
      cache_read_input_tokens: 25654
    }
  },
  parent_tool_use_id: null,
  session_id: 'sess-1'
}

const RESULT = {
  type: 'result',
  subtype: 'success',
  stop_reason: 'end_turn',
  total_cost_usd: 0.0799,
  usage: {
    input_tokens: 18,
    cache_creation_input_tokens: 27024,
    cache_read_input_tokens: 25654,
    output_tokens: 259
  },
  num_turns: 2,
  duration_ms: 4023,
  result: "I've launched a subagent to calculate 17*23. Waiting for it to complete..."
}

// A plain `run_in_background` Bash task — shape adapted from
// docs/bg-tasks/SPEC.md Appendix B (real capture of the earlier, non-subagent
// spike). No `prompt` / `subagent_type` / `task_type: 'local_agent'` — must
// stay byte-identical to pre-existing behavior.
const BASH_TASK_STARTED = {
  type: 'system',
  subtype: 'task_started',
  task_id: 'bashtask1',
  tool_use_id: 'toolu_bash1',
  description: 'Sleep 12 seconds then print SPIKE_DONE',
  task_type: 'local_bash',
  session_id: 'sess-1'
}

const BASH_TASK_UPDATED = {
  type: 'system',
  subtype: 'task_updated',
  task_id: 'bashtask1',
  patch: { status: 'completed', end_time: 1783003340815 }
}

const BASH_TASK_NOTIFICATION = {
  type: 'system',
  subtype: 'task_notification',
  task_id: 'bashtask1',
  tool_use_id: 'toolu_bash1',
  status: 'completed',
  output_file: '/tmp/tasks/bashtask1.output',
  summary: 'Background command "Sleep 12 seconds then print SPIKE_DONE" completed (exit code 0)'
}

describe('AgentParser — Claude native subagent (Agent/Task) events', () => {
  it('task_started adds subagent prompt/role to the BackgroundTask', () => {
    const { events } = run([TASK_STARTED])
    const started = events.find((e) => e.type === 'agent:task-started')
    expect(started).toBeDefined()
    expect(started!.backgroundTask).toMatchObject({
      id: 'task1',
      toolUseId: 'toolu_parent1',
      taskType: 'local_agent',
      status: 'running',
      subagent: {
        source: 'claude-native',
        prompt: 'Compute 17*23 without using any tools. Just calculate it and report the number.',
        role: 'general-purpose'
      }
    })
  })

  it('task-done keeps the label, toolUseId and prompt through the task_updated → task_notification ordering', () => {
    // task_updated's terminal patch removes the task before task_notification
    // arrives. The notification used to rebuild a stub whose LABEL was the
    // result summary — persisted subagent rows carried the whole report as
    // their label (observed 2026-09-22).
    const { events } = run([TASK_STARTED, TASK_UPDATED, TASK_NOTIFICATION])
    const done = events.find((e) => e.type === 'agent:task-done')
    expect(done).toBeDefined()
    expect(done!.backgroundTask).toMatchObject({
      id: 'task1',
      toolUseId: 'toolu_parent1',
      taskType: 'local_agent',
      label: 'Calculate 17 times 23',
      status: 'done',
      subagent: {
        source: 'claude-native',
        prompt: 'Compute 17*23 without using any tools. Just calculate it and report the number.',
        role: 'general-purpose',
        result: '17 × 23 = 391'
      }
    })
    expect(done!.backgroundTask?.label).not.toContain('391')

    // Same ordering for a plain background command: label stays the description.
    const bash = run([BASH_TASK_STARTED, BASH_TASK_UPDATED, BASH_TASK_NOTIFICATION])
    const bashDone = bash.events.find((e) => e.type === 'agent:task-done')
    expect(bashDone!.backgroundTask).toMatchObject({
      label: 'Sleep 12 seconds then print SPIKE_DONE',
      toolUseId: 'toolu_bash1',
      status: 'done'
    })
    expect(bashDone!.backgroundTask?.subagent).toBeUndefined()
  })

  it('routes tagged child text to agent:task-updated with a text subagentStep, not agent:reasoning', () => {
    const { events } = run([TASK_STARTED, CHILD_TEXT])
    expect(events.some((e) => e.type === 'agent:reasoning')).toBe(false)
    expect(events.some((e) => e.type === 'agent:usage')).toBe(false)
    expect(events.some((e) => e.type === 'agent:cost-update')).toBe(false)

    const updates = events.filter((e) => e.type === 'agent:task-updated')
    expect(updates).toHaveLength(1)
    expect(updates[0].subagentStep).toMatchObject({ kind: 'text', text: '17 × 23 = 391' })
    expect(updates[0].backgroundTask?.id).toBe('task1')
    // The prompt went out once on task-started; a step must not carry it again.
    // Only the model the subagent replied with rides along, on its first reply.
    expect(updates[0].backgroundTask?.subagent).toEqual({
      source: 'claude-native',
      model: 'claude-haiku-4-5-20251001'
    })
  })

  it('routes tagged child tool_use/tool_result to steps, not agent:tool-use/agent:tool-result', () => {
    const { events } = run([TASK_STARTED, CHILD_TOOL_USE, CHILD_TOOL_RESULT])
    expect(events.some((e) => e.type === 'agent:tool-use')).toBe(false)
    expect(events.some((e) => e.type === 'agent:tool-result')).toBe(false)

    const updates = events.filter((e) => e.type === 'agent:task-updated')
    expect(updates).toHaveLength(2)
    expect(updates[0].subagentStep).toMatchObject({
      kind: 'tool-use',
      toolName: 'Bash',
      toolInput: { command: 'echo test' },
      callId: 'toolu_child_bash1'
    })
    expect(updates[1].subagentStep).toMatchObject({
      kind: 'tool-result',
      text: 'test',
      callId: 'toolu_child_bash1',
      isError: false
    })
  })

  it('task_notification marks the task done and carries subagent.result', () => {
    const { events, parser } = run([TASK_STARTED, CHILD_TEXT, TASK_UPDATED, TASK_NOTIFICATION])
    const done = events.find((e) => e.type === 'agent:task-done')
    expect(done).toBeDefined()
    expect(done!.backgroundTask).toMatchObject({
      id: 'task1',
      status: 'done',
      subagent: { source: 'claude-native', result: '17 × 23 = 391' }
    })
    expect(parser.hasPendingBackgroundTasks()).toBe(false)
  })

  it('does not register a synthesized task when a child message misses task_started (defensive, unverified path)', () => {
    // No TASK_STARTED fed — CHILD_TEXT's parent_tool_use_id has no matching
    // registry entry. Must still emit a step (best-effort visibility) without
    // wedging the background-task registry: a permanently-registered
    // synthetic entry would leave hasPendingBackgroundTasks() stuck true and
    // every later `result` would wrongly emit turn:waiting instead of
    // turn:end forever, since nothing keyed by the real CLI task_id would
    // ever clear it.
    const { events, parser } = run([CHILD_TEXT, RESULT])
    const update = events.find((e) => e.type === 'agent:task-updated')
    expect(update).toBeDefined()
    expect(update!.subagentStep).toMatchObject({ kind: 'text', text: '17 × 23 = 391' })

    expect(parser.hasPendingBackgroundTasks()).toBe(false)
    expect(events.some((e) => e.type === 'turn:waiting')).toBe(false)
    expect(events.some((e) => e.type === 'turn:end')).toBe(true)
  })

  it('leaves parent-level messages unaffected', () => {
    const { events } = run([
      PARENT_TOOL_USE,
      TASK_STARTED,
      ASYNC_LAUNCH_TOOL_RESULT,
      CHILD_TEXT,
      TASK_UPDATED,
      TASK_NOTIFICATION,
      PARENT_TEXT
    ])

    const parentToolUse = events.find((e) => e.type === 'agent:tool-use')
    expect(parentToolUse).toBeDefined()
    expect(parentToolUse!.toolName).toBe('Agent')

    // The Agent call's own async-launch tool_result is parent-level
    // (parent_tool_use_id: null) — pre-existing behavior (dropped) is
    // untouched; it must not turn into a subagentStep.
    expect(events.some((e) => e.subagentStep?.text?.includes('Async agent launched'))).toBe(false)

    const parentReasoning = events.find(
      (e) => e.type === 'agent:reasoning' && e.content?.includes("I've launched a subagent")
    )
    expect(parentReasoning).toBeDefined()
  })

  it('leaves a local_bash background task byte-identical (no subagent field)', () => {
    const { events } = run([BASH_TASK_STARTED, BASH_TASK_UPDATED, BASH_TASK_NOTIFICATION])
    const started = events.find((e) => e.type === 'agent:task-started')
    const done = events.find((e) => e.type === 'agent:task-done')
    expect(started!.backgroundTask).not.toHaveProperty('subagent')
    expect(done!.backgroundTask).not.toHaveProperty('subagent')
    expect(done!.backgroundTask).toMatchObject({ id: 'bashtask1', status: 'done' })
  })
})

describe('AgentParser — hasOpenTurn', () => {
  const INIT = { type: 'system', subtype: 'init', model: 'claude-sonnet-5-5', session_id: 's' }

  it('is open after system/init and closed after result', () => {
    expect(run([]).parser.hasOpenTurn()).toBe(false)
    expect(run([INIT]).parser.hasOpenTurn()).toBe(true)
    expect(run([INIT, RESULT]).parser.hasOpenTurn()).toBe(false)
  })
})

describe('AgentParser — turn:waiting / hasPendingBackgroundTasks with a backgrounded subagent', () => {
  it('parks the turn (turn:waiting) while the subagent is still running, then resolves on notification', () => {
    // Result fires while the subagent has not yet completed (task_started
    // only) — the real capture's subagent resolved before its parent's
    // `result` line, so this ordering is synthesized to exercise the
    // genuinely-long-running case the feature exists for.
    const { events, parser } = run([TASK_STARTED, RESULT])
    expect(parser.hasPendingBackgroundTasks()).toBe(true)

    const waiting = events.find((e) => e.type === 'turn:waiting')
    expect(waiting).toBeDefined()
    expect(waiting!.pendingTaskCount).toBe(1)
    expect(waiting!.pendingTasks?.[0]).toMatchObject({
      id: 'task1',
      subagent: { source: 'claude-native', role: 'general-purpose' }
    })
    expect(events.some((e) => e.type === 'turn:end')).toBe(false)

    // Now the CLI reports completion.
    events.length = 0
    parser.feed(JSON.stringify(TASK_UPDATED) + '\n' + JSON.stringify(TASK_NOTIFICATION) + '\n')
    const done = events.find((e) => e.type === 'agent:task-done')
    expect(done!.backgroundTask?.subagent).toMatchObject({ result: '17 × 23 = 391' })
    expect(parser.hasPendingBackgroundTasks()).toBe(false)
  })

  it('replays the real capture ordering (task completes before the result line) as turn:end, not turn:waiting', () => {
    // Matches the actual capture: task_notification (line 17) arrives before
    // the first `result` (line 19) because the subagent resolved almost
    // instantly — by the time `result` is processed there is nothing pending.
    const { events, parser } = run([
      PARENT_TOOL_USE,
      TASK_STARTED,
      CHILD_TEXT,
      TASK_UPDATED,
      TASK_NOTIFICATION,
      PARENT_TEXT,
      RESULT
    ])
    expect(events.some((e) => e.type === 'turn:waiting')).toBe(false)
    expect(events.some((e) => e.type === 'turn:end')).toBe(true)
    expect(parser.hasPendingBackgroundTasks()).toBe(false)
  })
})

// A subagent the main agent resumes with `SendMessage`: the CLI reuses the
// task_id, but the second `task_started` carries the SendMessage call's
// tool_use_id while the resumed subagent's own messages stay tagged with the
// ORIGINAL Agent call's id (shape from a Claude Code 2.1.319 recording).
const RESUME_TASK_STARTED = {
  ...TASK_STARTED,
  tool_use_id: 'toolu_sendmsg1',
  prompt: 'reply with just the word BETA'
}
const RESUME_TASK_NOTIFICATION = { ...TASK_NOTIFICATION, tool_use_id: 'toolu_sendmsg1' }
const RESUME_CHILD_TEXT = {
  ...CHILD_TEXT,
  message: { ...CHILD_TEXT.message, content: [{ type: 'text', text: 'BETA' }] }
}

describe('AgentParser — a subagent resumed with SendMessage', () => {
  it('clears after start, finish, resume, finish and routes the resumed steps to the same task', () => {
    const { events, parser } = run([
      TASK_STARTED,
      CHILD_TEXT,
      TASK_UPDATED,
      TASK_NOTIFICATION,
      RESULT,
      RESUME_TASK_STARTED,
      RESULT,
      RESUME_CHILD_TEXT,
      TASK_UPDATED,
      RESUME_TASK_NOTIFICATION
    ])

    // The resumed round's step belongs to the registered task, not to a
    // one-off snapshot keyed by the Agent call id (which nothing would clear).
    const beta = events.find((e) => e.subagentStep?.text === 'BETA')
    expect(beta!.backgroundTask).toMatchObject({ id: 'task1', toolUseId: 'toolu_parent1' })
    const running = events.filter(
      (e) => e.type === 'agent:task-updated' && e.backgroundTask?.status === 'running'
    )
    expect(running.every((e) => e.backgroundTask?.id === 'task1')).toBe(true)

    // The second finish clears the task.
    expect(events.filter((e) => e.type === 'agent:task-done')).toHaveLength(2)
    expect(parser.hasPendingBackgroundTasks()).toBe(false)
  })

  it('still parks the turn while the resumed subagent is running', () => {
    const { events, parser } = run([
      TASK_STARTED,
      TASK_UPDATED,
      TASK_NOTIFICATION,
      RESUME_TASK_STARTED,
      RESULT
    ])
    expect(parser.hasPendingBackgroundTasks()).toBe(true)
    expect(events.some((e) => e.type === 'turn:waiting')).toBe(true)
  })

  it('clears a subagent that was never resumed', () => {
    const { parser } = run([TASK_STARTED, CHILD_TEXT, TASK_UPDATED, TASK_NOTIFICATION])
    expect(parser.hasPendingBackgroundTasks()).toBe(false)
  })
})

// After an app restart the new parser never saw the subagent's first
// `task_started`, so the resumed subagent's messages (tagged with the original
// Agent call id) match no registered task and surface as an unregistered row.
// The CLI's `background_tasks_changed` snapshot is what ends that row.
describe('AgentParser — unregistered subagent rows and background_tasks_changed', () => {
  const snapshot = (...ids: string[]): object => ({
    type: 'system',
    subtype: 'background_tasks_changed',
    tasks: ids.map((task_id) => ({ task_id, task_type: 'local_agent' }))
  })

  it('closes an unregistered row once the CLI snapshot no longer lists it', () => {
    const { events, parser } = run([
      snapshot('task1'),
      RESUME_TASK_STARTED,
      RESUME_CHILD_TEXT,
      TASK_UPDATED,
      RESUME_TASK_NOTIFICATION
    ])
    const rowEvents = (): StreamEvent[] =>
      events.filter((e) => e.backgroundTask?.id === 'toolu_parent1')
    // Running after the child line, and nothing closes it yet.
    expect(rowEvents().map((e) => [e.type, e.backgroundTask?.status])).toEqual([
      ['agent:task-updated', 'running']
    ])

    parser.feed(JSON.stringify(snapshot()) + '\n')
    const closing = rowEvents().at(-1)!
    expect(closing.type).toBe('agent:task-done')
    expect(closing.backgroundTask).toMatchObject({ status: 'done' })
    expect(closing.backgroundTask?.finishedAt).toBeTypeOf('number')
    expect(parser.hasPendingBackgroundTasks()).toBe(false)

    // Closed once only: a later empty snapshot adds nothing.
    parser.feed(JSON.stringify(snapshot()) + '\n')
    expect(rowEvents()).toHaveLength(2)
  })

  it('a non-empty snapshot closes nothing; the following empty snapshot closes the row', () => {
    const { events, parser } = run([RESUME_CHILD_TEXT, snapshot('task1')])
    expect(events.some((e) => e.type === 'agent:task-done')).toBe(false)
    parser.feed(JSON.stringify(snapshot()) + '\n')
    expect(events.filter((e) => e.type === 'agent:task-done')).toHaveLength(1)
  })

  it('keeps two unregistered rows running through a sibling finishing, then closes both when nothing runs', () => {
    const child = (id: string): object => ({ ...CHILD_TEXT, parent_tool_use_id: id })
    const { events, parser } = run([child('toolu_x'), child('toolu_y'), snapshot('taskY')])
    expect(events.some((e) => e.type === 'agent:task-done')).toBe(false)

    parser.feed(JSON.stringify(snapshot()) + '\n')
    const done = events.filter((e) => e.type === 'agent:task-done')
    expect(done.map((e) => e.backgroundTask?.id).sort()).toEqual(['toolu_x', 'toolu_y'])
  })

  it('closes tracked rows when the session ends', () => {
    const { events, parser } = run([RESUME_CHILD_TEXT])
    parser.finalize(0)
    const types = events.map((e) => e.type)
    const done = types.indexOf('agent:task-done')
    expect(done).toBeGreaterThan(-1)
    expect(done).toBeLessThan(types.indexOf('agent:complete'))
    expect(events[done].backgroundTask).toMatchObject({ id: 'toolu_parent1', status: 'done' })
  })

  it('does not touch registered tasks', () => {
    const { events, parser } = run([TASK_STARTED, snapshot()])
    expect(events.some((e) => e.type === 'agent:task-done')).toBe(false)
    expect(parser.hasPendingBackgroundTasks()).toBe(true)
  })
})

describe('AgentParser — the model a subagent actually replied with', () => {
  const childLine = (model: string, text: string): object => ({
    ...CHILD_TEXT,
    message: { ...CHILD_TEXT.message, model, content: [{ type: 'text', text }] }
  })
  const updatesOf = (events: StreamEvent[]): StreamEvent[] =>
    events.filter((e) => e.type === 'agent:task-updated' && e.subagentStep)

  it("reports the model once, on the subagent's first reply", () => {
    const { events } = run([
      PARENT_TOOL_USE,
      TASK_STARTED,
      childLine('claude-haiku-5-5', 'one'),
      childLine('claude-haiku-5-5', 'two'),
      {
        ...CHILD_TOOL_USE,
        message: { ...CHILD_TOOL_USE.message, model: 'claude-haiku-5-5' }
      }
    ])
    const updates = updatesOf(events)
    expect(updates).toHaveLength(3)
    expect(updates[0].backgroundTask?.subagent).toEqual({
      source: 'claude-native',
      model: 'claude-haiku-5-5'
    })
    expect(updates[1].backgroundTask?.subagent).toBeUndefined()
    expect(updates[2].backgroundTask?.subagent).toBeUndefined()
  })

  it('reports again only when the model changes', () => {
    const { events } = run([
      PARENT_TOOL_USE,
      TASK_STARTED,
      childLine('claude-haiku-5-5', 'one'),
      childLine('claude-sonnet-5-5', 'two')
    ])
    const updates = updatesOf(events)
    expect(updates[1].backgroundTask?.subagent?.model).toBe('claude-sonnet-5-5')
  })

  it('ignores <synthetic> and keeps the task done event carrying the real model', () => {
    const { events } = run([
      PARENT_TOOL_USE,
      TASK_STARTED,
      childLine('<synthetic>', 'noise'),
      childLine('claude-haiku-5-5', 'real'),
      TASK_UPDATED,
      TASK_NOTIFICATION
    ])
    const updates = updatesOf(events)
    expect(updates[0].backgroundTask?.subagent).toBeUndefined()
    expect(updates[1].backgroundTask?.subagent?.model).toBe('claude-haiku-5-5')
    const done = events.find((e) => e.type === 'agent:task-done')
    expect(done!.backgroundTask?.subagent).toMatchObject({
      model: 'claude-haiku-5-5',
      result: '17 × 23 = 391'
    })
  })
})
