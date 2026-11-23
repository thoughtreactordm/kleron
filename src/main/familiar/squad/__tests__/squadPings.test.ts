// squadPings.test.ts — WS37-25: the squad's ntfy pings follow one event set,
// with only "needs you" on by default (U32), and none while Kleron has focus.

import { describe, expect, it, vi } from 'vitest'
import type {
  Job,
  SquadAskRecord,
  SquadEventSwitches,
  SquadSnapshot
} from '../../../../shared/familiar/squad'
import type { NotifyRequest } from '../../../../shared/notifications'
import { SETTINGS_DEFAULTS } from '../../../../shared/settings/defaults'
import { CID_BRIEF_SECTION } from '../builtIns'
import { SquadPings, jobEvent } from '../squadPings'

const DEFAULTS: SquadEventSwitches = {
  'needs-you': SETTINGS_DEFAULTS['familiar.notify.needsYou'],
  brief: SETTINGS_DEFAULTS['familiar.notify.brief'],
  done: SETTINGS_DEFAULTS['familiar.notify.done'],
  stuck: SETTINGS_DEFAULTS['familiar.notify.stuck']
}

const JOB = {
  id: 'j1',
  familiar: 'vivi',
  spaceId: 's1',
  trigger: 'agent-todo',
  title: 'Fix the secret thing',
  state: 'running'
} as Job

const POST: SquadAskRecord = {
  id: 'ask-post',
  ask: { kind: 'post', jobId: 'j1', target: 'pr 12', draft: 'Looks good' },
  familiar: 'vivi',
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
      getJob: (id: string) => (id === JOB.id ? JOB : null)
    } as never,
    squad: () => ({ familiars: [{ id: 'vivi', name: 'Vivi' }] }) as unknown as SquadSnapshot,
    events: () => state.events,
    focused: () => state.focused,
    spaceName: (id) => (id === 's1' ? 'kleron' : undefined),
    notify: notify ?? ((req) => void sent.push(req)),
    say: (_f, text) => said.push(text),
    now: () => 1_000
  })
  return { pings, asks, sent, said, state }
}

describe('SquadPings', () => {
  it('defaults to "needs you" only (U32)', () => {
    expect(DEFAULTS).toEqual({ 'needs-you': true, brief: false, done: false, stuck: false })
  })

  it('pings a new ask once with the defaults, naming the Familiar and the space', () => {
    const { pings, asks, sent } = setup()
    asks.push(POST)
    pings.sweep()
    pings.sweep()
    expect(sent).toHaveLength(1)
    expect(sent[0].type).toBe('familiar')
    expect(sent[0].push?.title).toBe('Vivi in kleron')
    expect(sent[0].target).toEqual({ kind: 'familiar', familiar: 'vivi', open: 'needs-you' })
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
    expect(sent[0].target).toEqual({ kind: 'familiar', familiar: 'vivi', open: 'thread' })
    expect(said).toEqual(['Done: Fix the secret thing'])
  })

  it("doesn't ping your own merge", () => {
    const { pings, sent } = setup({ ...DEFAULTS, done: true })
    pings.jobChanged({ ...JOB, state: 'done' }, 'in-review')
    expect(sent).toHaveLength(0)
  })

  it("tells Cid's morning pass apart as the brief", () => {
    const brief = {
      ...JOB,
      familiar: 'cid',
      trigger: { schedule: 'weekdays 08:00', section: CID_BRIEF_SECTION },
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
      familiar: 'cid',
      trigger: { schedule: 'weekdays 08:00', section: CID_BRIEF_SECTION },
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
    expect(sent).toHaveLength(1)
    expect(sent[0].title).toContain('stuck')
  })

  it("stays quiet while you're looking at Kleron (the WS34 focus gate)", () => {
    const { pings, asks, sent, state } = setup()
    state.focused = true
    asks.push(POST)
    pings.sweep()
    expect(sent).toHaveLength(0)
  })

  it("doesn't ping what was already waiting when the squad started", () => {
    const { pings, asks, sent } = setup()
    asks.push({ ...POST, createdAt: 500 })
    pings.sweep()
    expect(sent).toHaveLength(0)
  })

  it('keeps going when the layer throws', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { pings, asks } = setup(DEFAULTS, () => {
      throw new Error('boom')
    })
    asks.push(POST)
    expect(() => pings.sweep()).not.toThrow()
    warn.mockRestore()
  })
})
