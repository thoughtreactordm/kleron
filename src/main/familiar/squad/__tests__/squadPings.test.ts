// squadPings.test.ts — WS37-25 & WS52-5 (SH8): the squad's ntfy pings follow
// one event set, with only "needs you" on by default (U32), none while Kleron
// has focus, and 4s burst coalescing per (familiar, spaceId).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  Job,
  SquadAskRecord,
  SquadEventSwitches,
  SquadSnapshot
} from '../../../../shared/familiar/squad'
import type { NotifyRequest } from '../../../../shared/notifications'
import { SETTINGS_DEFAULTS } from '../../../../shared/settings/defaults'
import { ORIN_BRIEF_SECTION } from '../builtIns'
import { PING_COALESCE_MS, SquadPings, jobEvent } from '../squadPings'

const DEFAULTS: SquadEventSwitches = {
  'needs-you': SETTINGS_DEFAULTS['familiar.notify.needsYou'],
  brief: SETTINGS_DEFAULTS['familiar.notify.brief'],
  done: SETTINGS_DEFAULTS['familiar.notify.done'],
  stuck: SETTINGS_DEFAULTS['familiar.notify.stuck']
}

const JOB = {
  id: 'j1',
  familiar: 'pip',
  spaceId: 's1',
  trigger: 'agent-todo',
  title: 'Fix the secret thing',
  state: 'running'
} as Job

const POST: SquadAskRecord = {
  id: 'ask-post',
  ask: { kind: 'post', jobId: 'j1', target: 'pr 12', draft: 'Looks good' },
  familiar: 'pip',
  raisedBy: 'job',
  state: 'open',
  createdAt: 2_000
}

const STUCK: SquadAskRecord = {
  ...POST,
  id: 'ask-stuck',
  ask: { kind: 'stuck', jobId: 'j1', note: 'Tests fail twice' }
}

function setup(
  events: SquadEventSwitches = DEFAULTS,
  notify?: (req: NotifyRequest) => void
): {
  pings: SquadPings
  asks: SquadAskRecord[]
  sent: NotifyRequest[]
  said: string[]
  state: { events: SquadEventSwitches; focused: boolean }
} {
  const asks: SquadAskRecord[] = []
  const sent: NotifyRequest[] = []
  const said: string[] = []
  const state = { events, focused: false }
  const pings = new SquadPings({
    store: {
      listAsks: () => asks.filter((a) => a.state === 'open'),
      getJob: (id: string) =>
        id === JOB.id ? JOB : id === 'j2' ? ({ ...JOB, id: 'j2', spaceId: 's2' } as Job) : null
    } as never,
    squad: () =>
      ({
        familiars: [
          { id: 'pip', name: 'Pip' },
          { id: 'orin', name: 'Orin' }
        ]
      }) as unknown as SquadSnapshot,
    events: () => state.events,
    focused: () => state.focused,
    spaceName: (id) => (id === 's1' ? 'kleron' : id === 's2' ? 'oscine' : undefined),
    notify: notify ?? ((req) => void sent.push(req)),
    say: (_f, text) => said.push(text),
    now: () => 1_000
  })
  return { pings, asks, sent, said, state }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('SquadPings', () => {
  it('defaults to "needs you" only (U32)', () => {
    expect(DEFAULTS).toEqual({ 'needs-you': true, brief: false, done: false, stuck: false })
  })

  it('pings a single new ask once after the coalescing window, naming Familiar and space', () => {
    const { pings, asks, sent } = setup()
    asks.push(POST)
    pings.sweep()
    pings.sweep()
    vi.advanceTimersByTime(PING_COALESCE_MS - 1)
    expect(sent).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(sent).toHaveLength(1)
    expect(sent[0].type).toBe('familiar')
    expect(sent[0].push?.title).toBe('Pip in kleron')
    expect(sent[0].target).toEqual({ kind: 'familiar', familiar: 'pip', open: 'needs-you' })
    pings.dispose()
  })

  it('coalesces a burst of 23 asks for one (familiar, spaceId) into 1 summary push (SH8, N7)', () => {
    const { pings, asks, sent } = setup()
    for (let i = 0; i < 23; i++) {
      asks.push({
        id: `ask-del-${i}`,
        ask: {
          kind: 'delete',
          jobId: 'j1',
          what: 'Stale secret branch',
          target: `branch pip/secret-${i}`
        },
        familiar: 'pip',
        raisedBy: 'job',
        state: 'open',
        createdAt: 2_000 + i
      })
      pings.sweep()
    }
    vi.advanceTimersByTime(PING_COALESCE_MS - 1)
    expect(sent).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(sent).toHaveLength(1)
    expect(sent[0].push).toEqual({
      title: 'Pip in kleron',
      message: 'Pip in kleron: 23 items waiting in Needs you.',
      priority: 4,
      tags: ['raising_hand']
    })
    expect(JSON.stringify(sent[0].push)).not.toContain('secret')
    pings.dispose()
  })

  it('keeps bursts from different spaces or Familiars separate, and flushes on job end', () => {
    const { pings, asks, sent } = setup()
    asks.push(
      { ...POST, id: 'a1' },
      { ...POST, id: 'a2' },
      {
        ...POST,
        id: 'b1',
        ask: { kind: 'post', jobId: 'j2', target: 'pr 12', draft: 'Looks good' }
      }
    )
    pings.sweep()
    // Ending j1 flushes (pip, s1) immediately without flushing (pip, s2).
    pings.jobChanged({ ...JOB, state: 'done' }, 'running')
    expect(sent).toHaveLength(1)
    expect(sent[0].push?.message).toBe('Pip in kleron: 2 items waiting in Needs you.')

    vi.advanceTimersByTime(PING_COALESCE_MS)
    expect(sent).toHaveLength(2)
    expect(sent[1].push?.title).toBe('Pip in oscine')
    pings.dispose()
  })

  it('skips pushing when buffered asks are resolved before the window elapses', () => {
    const { pings, asks, sent } = setup()
    asks.push({ ...POST })
    pings.sweep()
    asks[0].state = 'done'
    vi.advanceTimersByTime(PING_COALESCE_MS)
    expect(sent).toHaveLength(0)
    pings.dispose()
  })

  it("doesn't ping a finished job with the defaults", () => {
    const { pings, sent, said } = setup()
    pings.jobChanged({ ...JOB, state: 'done' }, 'running')
    expect(sent).toHaveLength(0)
    expect(said).toHaveLength(0)
  })

  it('pings a finished job with done on, keeping its title off the push (N7)', () => {
    const { pings, sent, said } = setup({ ...DEFAULTS, done: true })
    pings.jobChanged({ ...JOB, state: 'in-review' }, 'running')
    expect(sent).toHaveLength(1)
    expect(JSON.stringify(sent[0].push)).not.toContain('secret')
    expect(sent[0].target).toEqual({ kind: 'familiar', familiar: 'pip', open: 'thread' })
    expect(said).toEqual(['Done: Fix the secret thing'])
  })

  it("doesn't ping your own merge", () => {
    const { pings, sent } = setup({ ...DEFAULTS, done: true })
    pings.jobChanged({ ...JOB, state: 'done' }, 'in-review')
    expect(sent).toHaveLength(0)
  })

  it("tells Orin's morning pass apart as the brief", () => {
    const brief = {
      ...JOB,
      familiar: 'orin',
      trigger: { schedule: 'weekdays 08:00', section: ORIN_BRIEF_SECTION },
      state: 'done'
    } as Job
    expect(jobEvent(brief, 'running')).toBe('brief')
    const { pings, sent } = setup({ ...DEFAULTS, done: true })
    pings.jobChanged(brief, 'running')
    expect(sent).toHaveLength(0)
  })

  it('pings the brief when its switch is on, and leaves the chat app line to the brief itself', () => {
    const brief = {
      ...JOB,
      familiar: 'orin',
      trigger: { schedule: 'weekdays 08:00', section: ORIN_BRIEF_SECTION },
      state: 'done'
    } as Job
    const { pings, sent, said } = setup({ ...DEFAULTS, brief: true })
    pings.jobChanged(brief, 'running')
    expect(sent).toHaveLength(1)
    expect(said).toHaveLength(0)
  })

  it("pings a stuck job's ask under stuck alone", () => {
    const { pings, asks, sent } = setup({ ...DEFAULTS, 'needs-you': false, stuck: true })
    asks.push(POST, STUCK)
    pings.sweep()
    vi.advanceTimersByTime(PING_COALESCE_MS)
    expect(sent).toHaveLength(1)
    expect(sent[0].title).toContain('stuck')
    pings.dispose()
  })

  it("stays quiet while you're looking at Kleron (the WS34 focus gate)", () => {
    const { pings, asks, sent, state } = setup()
    state.focused = true
    asks.push(POST)
    pings.sweep()
    vi.advanceTimersByTime(PING_COALESCE_MS)
    expect(sent).toHaveLength(0)
    pings.dispose()
  })

  it("doesn't ping what was already waiting when the squad started", () => {
    const { pings, asks, sent } = setup()
    asks.push({ ...POST, createdAt: 500 })
    pings.sweep()
    vi.advanceTimersByTime(PING_COALESCE_MS)
    expect(sent).toHaveLength(0)
    pings.dispose()
  })

  it('keeps going when the layer throws', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { pings, asks } = setup(DEFAULTS, () => {
      throw new Error('boom')
    })
    asks.push(POST)
    expect(() => {
      pings.sweep()
      vi.advanceTimersByTime(PING_COALESCE_MS)
    }).not.toThrow()
    warn.mockRestore()
    pings.dispose()
  })
})
