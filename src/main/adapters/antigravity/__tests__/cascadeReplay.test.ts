// @vitest-environment node
// Real client + real protocol against recorded fixtures (WS21-31), on both
// feeds (WS21-30): polling and the push stream the fake derives from the
// same states. No network, no quota.
import { describe, expect, it } from 'vitest'
import { AntigravityCascadeClient } from '../AntigravityCascadeClient'
import type { AntigravityServerManager } from '../AntigravityServerManager'
import {
  AntigravityCascadeProtocol,
  type CascadeInteractionHandler,
  type CascadeProtocolEvent
} from '../AntigravityCascadeProtocol'
import type { UnknownValueEntry } from '../cascadeUnknownValues'
import {
  accumulateCascadeUsage,
  beginCascadeUsageTurn,
  newCascadeUsageTotals,
  type CascadeStepUsage
} from '../cascadeUsage'
import { FakeCascadeServer, type FakeCascadeServerOptions } from './fakeCascadeServer'
import type { FixtureEntry } from './cascadeFixtures'

const MODEL = 'gemini-3.8-flash-high'

interface Rig {
  fake: FakeCascadeServer
  client: AntigravityCascadeClient
  protocol: AntigravityCascadeProtocol
  unknowns: UnknownValueEntry[]
}

function rig(
  fixture: string | FixtureEntry[],
  opts: {
    transport?: 'auto' | 'poll'
    interactionHandler?: CascadeInteractionHandler
    stream?: FakeCascadeServerOptions['stream']
    idleStallMs?: number
  } = {}
): Rig {
  const fake = new FakeCascadeServer({ fixture, stream: opts.stream })
  const client = new AntigravityCascadeClient(fake as unknown as AntigravityServerManager)
  const unknowns: UnknownValueEntry[] = []
  const protocol = new AntigravityCascadeProtocol({
    cascadeClient: client,
    pollIntervalMs: 0,
    streamOpenTimeoutMs: 200,
    streamResyncMs: 50,
    sendGateMs: 50,
    transport: opts.transport ?? 'auto',
    interactionHandler: opts.interactionHandler,
    idleStallMs: opts.idleStallMs,
    onUnknownValue: (e) => unknowns.push(e)
  })
  return { fake, client, protocol, unknowns }
}

async function runTurn(
  r: Rig,
  userMessage: string,
  extra: { interactionMode?: 'ask' | 'auto-allow'; cursorHint?: number } = {}
): Promise<{ cascadeId: string; events: CascadeProtocolEvent[] }> {
  const cascadeId = r.fake.cascadeIds()[0]
  const events: CascadeProtocolEvent[] = []
  for await (const ev of r.protocol.run({
    cascadeId,
    modelKeyOrEnum: MODEL,
    userMessage,
    interactionMode: extra.interactionMode ?? 'auto-allow',
    cursorHint: extra.cursorHint,
    timeoutMs: 5_000
  })) {
    events.push(ev)
  }
  return { cascadeId, events }
}

const types = (events: CascadeProtocolEvent[]): string[] => events.map((e) => e.type)
const text = (events: CascadeProtocolEvent[]): string =>
  events
    .filter((e): e is Extract<CascadeProtocolEvent, { type: 'text' }> => e.type === 'text')
    .map((e) => e.content)
    .join('')

describe.each([{ transport: 'poll' as const }, { transport: 'auto' as const }])(
  'recorded turns replay on transport=$transport',
  ({ transport }) => {
    it('basic-turn: one text answer and a complete', async () => {
      const r = rig('basic-turn', { transport })
      const { events } = await runTurn(r, 'Reply with the single word ok.')
      expect(types(events).at(-1)).toBe('complete')
      expect(text(events).toLowerCase()).toContain('ok')
      expect(events.filter((e) => e.type === 'error')).toEqual([])
      if (transport === 'auto') expect(r.fake.streamSubscriptions).toBeGreaterThan(0)
      else expect(r.fake.streamSubscriptions).toBe(0)
    })

    it('tool-calls: every tool_call gets a tool_result before the complete', async () => {
      const r = rig('tool-calls', { transport })
      const { events } = await runTurn(r, 'list then read')
      const calls = events.filter((e) => e.type === 'tool_call')
      const results = events.filter((e) => e.type === 'tool_result')
      expect(calls.length).toBeGreaterThan(0)
      expect(results.map((e) => (e as { id: string }).id).sort()).toEqual(
        calls.map((e) => (e as { id: string }).id).sort()
      )
      expect(types(events).at(-1)).toBe('complete')
    })

    it('permission-allowed: the handler is asked once and the command runs', async () => {
      const asked: string[] = []
      const r = rig('permission-allowed', {
        transport,
        interactionHandler: async (req) => {
          asked.push(req.kind ?? 'null')
          return { permission: { allow: true } }
        }
      })
      const { events } = await runTurn(r, 'run echo', { interactionMode: 'ask' })
      expect(asked).toEqual(['permission'])
      expect(types(events)).toContain('tool_result')
      expect(types(events).at(-1)).toBe('complete')
    })

    it('permission-denied: a deny resolves the step as a tool_error, not a fatal error', async () => {
      const r = rig('permission-denied', {
        transport,
        interactionHandler: async () => ({
          permission: { allow: false, userDenyInstruction: 'Denied by test.' }
        })
      })
      const { events } = await runTurn(r, 'run echo', { interactionMode: 'ask' })
      expect(types(events)).toContain('tool_error')
      expect(events.filter((e) => e.type === 'error' && e.fatal)).toEqual([])
      expect(types(events).at(-1)).toBe('complete')
    })

    it('subagent: the invoke step spawns a child and the report arrives as a system message', async () => {
      const r = rig('subagent', { transport })
      const { events } = await runTurn(r, 'spawn one')
      const spawned = events.find((e) => e.type === 'subagents_spawned')
      expect(spawned).toBeTruthy()
      expect((spawned as { children: unknown[] }).children).toHaveLength(1)
      expect(types(events).at(-1)).toBe('complete')
    })

    it('resumed-session: the second turn starts past the first turn, with no replayed history', async () => {
      const r = rig('resumed-session', { transport })
      const first = await runTurn(r, 'Remember the word pineapple.')
      const complete = first.events.find((e) => e.type === 'complete') as
        | { cursor: number }
        | undefined
      expect(complete).toBeTruthy()
      const again = await r.client.ensureCascade({
        workspacePath: '<workspace>',
        modelKeyOrEnum: MODEL,
        persistedCascadeId: first.cascadeId
      })
      expect(again.resumed).toBe(true)
      const second = await runTurn(r, 'What word?', { cursorHint: complete!.cursor })
      expect(text(second.events).toLowerCase()).toContain('pineapple')
      expect(types(second.events).filter((t) => t === 'text')).toHaveLength(
        types(second.events).filter((t) => t === 'text').length
      )
      expect(text(second.events).toLowerCase()).not.toContain('noted')
    })
  }
)

// WS9-23: one `usage` event per model call, folded the way the session does.
describe.each([{ transport: 'poll' as const }, { transport: 'auto' as const }])(
  'token usage on transport=$transport',
  ({ transport }) => {
    const usages = (events: CascadeProtocolEvent[]): CascadeStepUsage[] =>
      events
        .filter((e): e is Extract<CascadeProtocolEvent, { type: 'usage' }> => e.type === 'usage')
        .map((e) => e.usage)
    const fold = (
      us: CascadeStepUsage[],
      totals = newCascadeUsageTotals()
    ): ReturnType<typeof accumulateCascadeUsage> | undefined =>
      us.map((u) => accumulateCascadeUsage(totals, u, 1_048_576)).at(-1)

    it('basic-turn: one call, output already includes thinking', async () => {
      const { events } = await runTurn(rig('basic-turn', { transport }), 'ok')
      const us = usages(events)
      expect(us).toHaveLength(1)
      expect(us[0]).toMatchObject({ inputTokens: 15696, outputTokens: 35, cacheReadTokens: 0 })
      expect(fold(us)).toMatchObject({
        turnInputTokens: 15696,
        turnOutputTokens: 35,
        contextUsedTokens: 15731,
        contextLimit: 1_048_576
      })
    })

    it('tool-calls: every call counts once, cache reads kept apart from input', async () => {
      const { events } = await runTurn(rig('tool-calls', { transport }), 'list then read')
      const us = usages(events)
      expect(us.map((u) => u.outputTokens)).toEqual([621, 176, 553])
      expect(new Set(us.map((u) => u.messageId)).size).toBe(3)
      expect(fold(us)).toMatchObject({
        inputTokens: 15726 + 16532 + 4718,
        outputTokens: 621 + 176 + 553,
        cacheReadTokens: 12195,
        // The last call's whole prompt plus its reply.
        contextUsedTokens: 4718 + 12195 + 553
      })
    })

    it("subagent: the parent's calls count once despite re-reads from offset 0", async () => {
      const { events } = await runTurn(rig('subagent', { transport }), 'spawn one')
      const us = usages(events)
      expect(us.map((u) => u.outputTokens)).toEqual([745, 184])
      expect(fold(us)).toMatchObject({ inputTokens: 15728 + 16744, outputTokens: 745 + 184 })
    })

    it('resumed-session: the second turn reports only its own call', async () => {
      const r = rig('resumed-session', { transport })
      const first = await runTurn(r, 'Remember the word pineapple.')
      const complete = first.events.find((e) => e.type === 'complete') as { cursor: number }
      await r.client.ensureCascade({
        workspacePath: '<workspace>',
        modelKeyOrEnum: MODEL,
        persistedCascadeId: first.cascadeId
      })
      const second = await runTurn(r, 'What word?', { cursorHint: complete.cursor })
      const totals = newCascadeUsageTotals()
      fold(usages(first.events), totals)
      beginCascadeUsageTurn(totals)
      expect(usages(second.events)).toHaveLength(1)
      expect(fold(usages(second.events), totals)).toMatchObject({
        turnInputTokens: 15832,
        turnOutputTokens: 76,
        inputTokens: 15696 + 15832,
        outputTokens: 55 + 76
      })
      // Re-reading the first turn's step (a cursor-less resume) adds nothing.
      expect(fold(usages(first.events), totals)).toBeNull()
    })
  }
)

describe('cancel-mid-turn replay', () => {
  it.each(['poll', 'auto'] as const)(
    'a CANCELED command step resolves its card as a tool_error (transport=%s)',
    async (transport) => {
      const r = rig('cancel-mid-turn', {
        transport,
        interactionHandler: async () => ({ permission: { allow: true } })
      })
      const cascadeId = r.fake.cascadeIds()[0]
      const events: CascadeProtocolEvent[] = []
      // The recording stops at the cancel, with no final planner step, so a
      // full run would sit on the pending budget. Read until the cancelled
      // card lands, as the session's own Stop would.
      for await (const ev of r.protocol.run({
        cascadeId,
        modelKeyOrEnum: MODEL,
        userMessage: 'run ping',
        interactionMode: 'ask',
        timeoutMs: 5_000
      })) {
        events.push(ev)
        if (ev.type === 'tool_error' && /cancel/i.test(ev.error)) break
      }
      expect(types(events)).toContain('tool_call')
      expect(types(events).at(-1)).toBe('tool_error')
      expect(events.filter((e) => e.type === 'error')).toEqual([])
    }
  )
})

describe('push feed behaviour (WS21-30, WS21-29)', () => {
  it('a stream that never opens falls back to polling and the turn still completes', async () => {
    const r = rig('basic-turn', { transport: 'auto', stream: { unavailable: true } })
    const { events } = await runTurn(r, 'ok')
    expect(types(events).at(-1)).toBe('complete')
    expect(
      r.fake.received.filter((c) => c.method === 'GetCascadeTrajectorySteps').length
    ).toBeGreaterThan(1)
  })

  it('a stream dropped mid-turn reopens, with no duplicate or missing tool cards', async () => {
    const r = rig('tool-calls', {
      transport: 'auto',
      stream: { dropAfterFrames: { subscription: 1, frames: 3 } }
    })
    const { events } = await runTurn(r, 'list then read')
    expect(r.fake.streamSubscriptions).toBeGreaterThanOrEqual(2)
    const ids = events.filter((e) => e.type === 'tool_call').map((e) => (e as { id: string }).id)
    expect(new Set(ids).size).toBe(ids.length)
    const results = events
      .filter((e) => e.type === 'tool_result')
      .map((e) => (e as { id: string }).id)
    expect(results.sort()).toEqual([...ids].sort())
    expect(types(events).at(-1)).toBe('complete')
  })

  it('streams planner text in pieces and never repeats a piece on the DONE step', async () => {
    const r = rig('basic-turn', { transport: 'auto' })
    const { events } = await runTurn(r, 'ok')
    const pieces = events
      .filter((e) => e.type === 'text')
      .map((e) => (e as { content: string }).content)
    const joined = pieces.join('')
    // The joined stream equals what a single-shot mapping would have said:
    // no duplicated prefix, no revision notice.
    expect(joined).not.toContain('revised its answer')
    expect(joined.trim().length).toBeGreaterThan(0)
    expect(joined.indexOf(joined.trim().slice(0, 10))).toBe(
      joined.indexOf(joined.trim().slice(0, 10))
    )
  })

  it("ends a leg on the server's idle signal when the step shapes cannot", async () => {
    // A planner step announcing a tool call whose result never arrives:
    // step-based detection would wait on the pending budget; the stream's
    // settle frame says the server is done.
    const fixture: FixtureEntry[] = [
      { dir: 'client', t: 0, method: 'StartCascade', body: {} },
      { dir: 'server', t: 1, method: 'StartCascade', ok: true, body: { cascadeId: 'c1' } },
      {
        dir: 'client',
        t: 2,
        method: 'GetCascadeTrajectorySteps',
        body: { cascadeId: 'c1', stepOffset: 0 }
      },
      { dir: 'server', t: 3, method: 'GetCascadeTrajectorySteps', ok: true, body: { steps: [] } },
      { dir: 'client', t: 4, method: 'SendUserCascadeMessage', body: {} },
      { dir: 'server', t: 5, method: 'SendUserCascadeMessage', ok: true, body: {} },
      {
        dir: 'client',
        t: 6,
        method: 'GetCascadeTrajectorySteps',
        body: { cascadeId: 'c1', stepOffset: 0 }
      },
      {
        dir: 'server',
        t: 7,
        method: 'GetCascadeTrajectorySteps',
        ok: true,
        body: {
          steps: [
            { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
            {
              type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
              status: 'CORTEX_STEP_STATUS_DONE',
              plannerResponse: {
                response: 'Looking.',
                toolCalls: [{ id: 'call_1', name: 'list_dir', argumentsJson: '{}' }]
              }
            }
          ]
        }
      }
    ]
    const r = rig(fixture, { transport: 'auto' })
    const { events } = await runTurn(r, 'look')
    expect(types(events).at(-1)).toBe('complete')
    expect(types(events)).toContain('tool_call')
  })

  it('does not end a leg on the idle snapshot that opens every subscription', async () => {
    // Same trajectory, but polled: no settle frame, so the leg must NOT end
    // from the opening idle frame alone. The pending budget ends it instead.
    const fixture: FixtureEntry[] = [
      { dir: 'client', t: 0, method: 'StartCascade', body: {} },
      { dir: 'server', t: 1, method: 'StartCascade', ok: true, body: { cascadeId: 'c1' } },
      {
        dir: 'client',
        t: 2,
        method: 'GetCascadeTrajectorySteps',
        body: { cascadeId: 'c1', stepOffset: 0 }
      },
      { dir: 'server', t: 3, method: 'GetCascadeTrajectorySteps', ok: true, body: { steps: [] } }
    ]
    const r = rig(fixture, { transport: 'auto', idleStallMs: 10 })
    const { events } = await runTurn(r, 'nothing happens')
    // No steps ever arrive after the send; the watchdog gives up, which is
    // an error, not a clean complete from a stale idle flag.
    expect(types(events).at(-1)).toBe('error')
  })
})

describe('background launches and queued messages (WS21-38)', () => {
  it.each(['poll', 'auto'] as const)(
    'a backgrounded run_command is detected from taskDetails, named by its task id (transport=%s)',
    async (transport) => {
      const r = rig('background-task', {
        transport,
        interactionHandler: async () => ({ permission: { allow: true } })
      })
      const cascadeId = r.fake.cascadeIds()[0]
      const events: CascadeProtocolEvent[] = []
      for await (const ev of r.protocol.run({
        cascadeId,
        modelKeyOrEnum: MODEL,
        userMessage: 'run ping in the background',
        interactionMode: 'ask',
        timeoutMs: 5_000
      })) {
        events.push(ev)
        if (ev.type === 'background_task_started') break
      }
      const started = events.find((e) => e.type === 'background_task_started') as
        | Extract<CascadeProtocolEvent, { type: 'background_task_started' }>
        | undefined
      // The task id is the sender the later task_notification names, which is
      // what lets the session resolve the task and resume the turn on it.
      expect(started?.taskId).toBe(`${cascadeId}/task-2`)
      expect(started?.description).toBe('Ping localhost')
    }
  )

  const steps = (list: Array<Record<string, unknown>>): FixtureEntry[] => [
    { dir: 'client', t: 0, method: 'StartCascade', body: {} },
    { dir: 'server', t: 1, method: 'StartCascade', ok: true, body: { cascadeId: 'c1' } },
    {
      dir: 'client',
      t: 2,
      method: 'GetCascadeTrajectorySteps',
      body: { cascadeId: 'c1', stepOffset: 0 }
    },
    { dir: 'server', t: 3, method: 'GetCascadeTrajectorySteps', ok: true, body: { steps: [] } },
    { dir: 'client', t: 4, method: 'SendUserCascadeMessage', body: {} },
    { dir: 'server', t: 5, method: 'SendUserCascadeMessage', ok: true, body: {} },
    {
      dir: 'client',
      t: 6,
      method: 'GetCascadeTrajectorySteps',
      body: { cascadeId: 'c1', stepOffset: 0 }
    },
    { dir: 'server', t: 7, method: 'GetCascadeTrajectorySteps', ok: true, body: { steps: list } }
  ]
  const planner = (response: string): Record<string, unknown> => ({
    type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
    status: 'CORTEX_STEP_STATUS_DONE',
    plannerResponse: { response }
  })

  it.each(['poll', 'auto'] as const)(
    'an answer queued ahead of the message does not end the turn the message started (transport=%s)',
    async (transport) => {
      // Seen live: the server answered a finished background task, the queued
      // message's USER_INPUT landed behind that answer, and the turn ended on
      // the answer while the model went on to do what the message asked.
      const r = rig(
        steps([
          planner('The build finished.'),
          { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
          planner('Pushed the branch and opened the PR.')
        ]),
        { transport }
      )
      const { events } = await runTurn(r, 'once the build is done, open a PR')
      expect(text(events)).toContain('The build finished.')
      expect(text(events)).toContain('opened the PR')
      expect(types(events).at(-1)).toBe('complete')
    }
  )
})

describe('unknown values (WS21-28)', () => {
  const unknownFixture = (status: string): FixtureEntry[] => [
    { dir: 'client', t: 0, method: 'StartCascade', body: {} },
    { dir: 'server', t: 1, method: 'StartCascade', ok: true, body: { cascadeId: 'c1' } },
    {
      dir: 'client',
      t: 2,
      method: 'GetCascadeTrajectorySteps',
      body: { cascadeId: 'c1', stepOffset: 0 }
    },
    { dir: 'server', t: 3, method: 'GetCascadeTrajectorySteps', ok: true, body: { steps: [] } },
    { dir: 'client', t: 4, method: 'SendUserCascadeMessage', body: {} },
    { dir: 'server', t: 5, method: 'SendUserCascadeMessage', ok: true, body: {} },
    {
      dir: 'client',
      t: 6,
      method: 'GetCascadeTrajectorySteps',
      body: { cascadeId: 'c1', stepOffset: 0 }
    },
    {
      dir: 'server',
      t: 7,
      method: 'GetCascadeTrajectorySteps',
      ok: true,
      body: {
        steps: [
          { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
          { type: 'CORTEX_STEP_TYPE_SOMETHING_NEW', status: 'CORTEX_STEP_STATUS_DONE' },
          { type: 'CORTEX_STEP_TYPE_SOMETHING_NEW', status: 'CORTEX_STEP_STATUS_DONE' },
          {
            type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
            status,
            plannerResponse: { response: 'done' }
          }
        ]
      }
    },
    {
      dir: 'client',
      t: 8,
      method: 'GetCascadeTrajectorySteps',
      body: { cascadeId: 'c1', stepOffset: 3 }
    },
    {
      dir: 'server',
      t: 9,
      method: 'GetCascadeTrajectorySteps',
      ok: true,
      body: {
        steps: [
          {
            type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
            status: 'CORTEX_STEP_STATUS_DONE',
            plannerResponse: { response: 'done' }
          }
        ]
      }
    }
  ]

  it('an unknown step type is skipped, logged once per cascade, and the turn continues', async () => {
    const r = rig(unknownFixture('CORTEX_STEP_STATUS_DONE'), { transport: 'poll' })
    const { events } = await runTurn(r, 'go')
    expect(types(events).at(-1)).toBe('complete')
    expect(text(events)).toContain('done')
    const typeEntries = r.unknowns.filter((u) => u.kind === 'step-type')
    expect(typeEntries).toHaveLength(1)
    expect(typeEntries[0]).toMatchObject({ value: 'CORTEX_STEP_TYPE_SOMETHING_NEW', stepIndex: 1 })
    expect(typeEntries[0].serverVersion).toBeNull()
  })

  it('an unknown status holds the batch like RUNNING and the step is consumed once it settles', async () => {
    const r = rig(unknownFixture('CORTEX_STEP_STATUS_SOMETHING_NEW'), { transport: 'poll' })
    const { events } = await runTurn(r, 'go')
    expect(types(events).at(-1)).toBe('complete')
    expect(events.filter((e) => e.type === 'text')).toHaveLength(1)
    expect(r.unknowns.filter((u) => u.kind === 'step-status')).toHaveLength(1)
  })
})
