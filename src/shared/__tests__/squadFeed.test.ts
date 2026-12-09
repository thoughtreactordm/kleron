import { describe, expect, it } from 'vitest'
import { foldSquadFeedRows, type SquadFeedMessageLike } from '../familiar/squadFeed'
import type { SquadJobLine } from '../familiar/squadThread'

function lineMsg(id: string, line: Partial<SquadJobLine>): SquadFeedMessageLike {
  const full: SquadJobLine = {
    jobId: 'job-1',
    familiar: 'pip',
    event: 'started',
    title: 'Fix JSON bug',
    spaceId: 'kleron',
    at: 1_700_000_000_000,
    ...line
  }
  return {
    id,
    role: 'system',
    content: full.title,
    timestamp: new Date(full.at).toISOString(),
    parts: [{ type: 'squad-job-line', line: full }]
  }
}

function agentMsg(
  id: string,
  agentLabel?: string,
  parts?: SquadFeedMessageLike['parts']
): SquadFeedMessageLike {
  return {
    id,
    role: 'agent',
    content: 'hi',
    timestamp: '2026-12-09T15:00:00.000Z',
    ...(agentLabel ? { agentLabel } : {}),
    ...(parts ? { parts } : {})
  }
}

function userMsg(id: string, content = 'hello'): SquadFeedMessageLike {
  return { id, role: 'user', content, timestamp: '2026-12-09T15:01:00.000Z' }
}

describe('foldSquadFeedRows', () => {
  it('collapses consecutive job lines for the same jobId into one row with steps', () => {
    const rows = foldSquadFeedRows([
      { msg: lineMsg('l1', { jobId: 'j1', event: 'started', at: 1000 }) },
      { msg: lineMsg('l2', { jobId: 'j1', event: 'in-review', at: 2000, prUrl: 'https://pr/1' }) },
      { msg: lineMsg('l3', { jobId: 'j1', event: 'done', at: 3000 }) }
    ])

    expect(rows).toHaveLength(1)
    expect(rows[0].msg.id).toBe('l3')
    expect(rows[0].jobSteps?.map((s) => s.event)).toEqual(['started', 'in-review', 'done'])
  })

  it('attaches a steered job line onto the preceding user bubble', () => {
    const rows = foldSquadFeedRows([
      { msg: userMsg('u1', 'Keep it simple') },
      {
        msg: lineMsg('l1', {
          jobId: 'j1',
          event: 'steered',
          title: 'WS43-12',
          note: 'Keep it simple'
        })
      }
    ])

    expect(rows).toHaveLength(1)
    expect(rows[0].msg.id).toBe('u1')
    expect(rows[0].userContext).toBe('Steered WS43-12')
  })

  it('groups consecutive Familiar posts unless a user intervenes or the model changes', () => {
    const rows = foldSquadFeedRows([
      { msg: agentMsg('a1', 'Claude Sonnet 5.5') },
      { msg: agentMsg('a2', 'Claude Sonnet 5.5') },
      { msg: agentMsg('a3', 'GPT-5.4') },
      { msg: userMsg('u1') },
      { msg: agentMsg('a4', 'GPT-5.4') }
    ])

    expect(rows.map((r) => ({ id: r.msg.id, grouped: r.grouped }))).toEqual([
      { id: 'a1', grouped: false },
      { id: 'a2', grouped: true },
      { id: 'a3', grouped: false },
      { id: 'u1', grouped: false },
      { id: 'a4', grouped: false }
    ])
  })

  it('flags replies that called kleron_squad_remember', () => {
    const rows = foldSquadFeedRows([
      {
        msg: agentMsg('a1', 'Claude Sonnet 5.5', [
          { type: 'tool-result', toolName: 'kleron_squad_remember', isError: false }
        ])
      }
    ])
    expect(rows[0].memorySaved).toBe(true)
  })
})
