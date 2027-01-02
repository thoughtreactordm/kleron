import { describe, expect, it } from 'vitest'
import {
  SQUAD_FEED_TIME_GAP_MS,
  classifyActiveJobMessage,
  foldSquadFeedRows,
  formatSteerAck,
  matchingOpenAsksForLine,
  summarizeSteerReply,
  type SquadFeedMessageLike
} from '../familiar/squadFeed'
import type { SquadAskView, SquadJobLine } from '../familiar/squadThread'

const BASE_AT = Date.parse('2026-12-09T15:00:00.000Z')

function lineMsg(id: string, line: Partial<SquadJobLine>): SquadFeedMessageLike {
  const full: SquadJobLine = {
    jobId: 'job-1',
    familiar: 'pip',
    event: 'started',
    title: 'Fix JSON bug',
    spaceId: 'kleron',
    at: BASE_AT,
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
  parts?: SquadFeedMessageLike['parts'],
  timestamp = '2026-12-09T15:00:00.000Z'
): SquadFeedMessageLike {
  return {
    id,
    role: 'agent',
    content: 'hi',
    timestamp,
    ...(agentLabel ? { agentLabel } : {}),
    ...(parts ? { parts } : {})
  }
}

function userMsg(
  id: string,
  content = 'hello',
  timestamp = '2026-12-09T15:01:00.000Z'
): SquadFeedMessageLike {
  return { id, role: 'user', content, timestamp }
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
    expect(rows[0].userContext).toBe('Sent to WS43-12')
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

  it('uses line.model for model-aware grouping between replies and job updates', () => {
    const rows = foldSquadFeedRows([
      { msg: agentMsg('a1', 'Sonnet 5.5') },
      { msg: lineMsg('l1', { jobId: 'j1', event: 'started', model: 'Sonnet 5.5' }) },
      { msg: lineMsg('l2', { jobId: 'j2', event: 'started', model: 'GPT 5.4' }) },
      { msg: agentMsg('a2', 'GPT 5.4') },
      { msg: agentMsg('a3', 'Sonnet 5.5') }
    ])

    expect(rows.map((r) => ({ id: r.msg.id, grouped: r.grouped }))).toEqual([
      { id: 'a1', grouped: false },
      { id: 'l1', grouped: true },
      { id: 'l2', grouped: false },
      { id: 'a2', grouped: true },
      { id: 'a3', grouped: false }
    ])
  })

  it('falls back to earlier folded step models when the latest step omits model', () => {
    const rows = foldSquadFeedRows([
      { msg: agentMsg('a1', 'Sonnet 5.5') },
      {
        msg: lineMsg('l1', { jobId: 'j1', event: 'started', model: 'GPT 5.4', at: BASE_AT + 1000 })
      },
      { msg: lineMsg('l2', { jobId: 'j1', event: 'done', at: BASE_AT + 2000 }) },
      { msg: agentMsg('a2', 'GPT 5.4', undefined, new Date(BASE_AT + 3000).toISOString()) }
    ])

    expect(rows.map((r) => ({ id: r.msg.id, grouped: r.grouped }))).toEqual([
      { id: 'a1', grouped: false },
      { id: 'l2', grouped: false },
      { id: 'a2', grouped: true }
    ])
  })

  it('flags replies that called kleron_squad_propose_edit with its target', () => {
    const rows = foldSquadFeedRows([
      {
        msg: agentMsg('a1', 'Claude Sonnet 5.5', [
          {
            type: 'tool-use',
            callId: 'c1',
            toolName: 'kleron_squad_propose_edit',
            toolInput: { target: 'playbook', op: 'append', summary: 'Add rule', content: '- Rule' }
          },
          { type: 'tool-result', callId: 'c1', content: '{"askId":"a1","target":"playbook"}' }
        ])
      },
      {
        msg: agentMsg('a2', 'Claude Sonnet 5.5', [
          {
            type: 'tool-use',
            callId: 'c2',
            toolName: 'kleron_squad_propose_edit',
            toolInput: { target: 'you', op: 'append', summary: 'Pref', content: '- Pref' }
          },
          { type: 'tool-result', callId: 'c2', content: '{"askId":"a2","target":"you"}' }
        ])
      },
      {
        msg: agentMsg('a3', 'Claude Sonnet 5.5', [
          {
            type: 'tool-use',
            callId: 'c3',
            toolName: 'kleron_squad_propose_edit',
            toolInput: {
              target: 'playbook',
              op: 'replace',
              summary: 'Bad',
              find: 'missing',
              content: 'x'
            }
          },
          { type: 'tool-result', callId: 'c3', content: 'Edit proposal rejected', isError: true }
        ])
      }
    ])
    expect(rows[0].editProposed).toBe('playbook')
    expect(rows[1].editProposed).toBe('you')
    expect(rows[2].editProposed).toBeUndefined()
  })

  it('extracts userContext from squad-ask-answer user bubbles and breaks grouping', () => {
    const rows = foldSquadFeedRows([
      { msg: lineMsg('l1', { jobId: 'j1', event: 'asked', note: 'Wants to delete: branch old' }) },
      {
        msg: {
          id: 'u1',
          role: 'user',
          content: 'Delete',
          timestamp: '2026-12-09T15:02:00.000Z',
          parts: [
            {
              type: 'squad-ask-answer',
              context: 'Answered Fix JSON bug'
            }
          ]
        }
      },
      { msg: agentMsg('a1', 'Claude Sonnet 5.5') }
    ])

    expect(rows).toHaveLength(3)
    expect(rows[1].userContext).toBe('Answered Fix JSON bug')
    expect(rows[1].grouped).toBe(false)
    expect(rows[2].grouped).toBe(false)
  })

  it('folds an earlier standalone started row into the final done/in-review row across intervening messages (FP1)', () => {
    const rows = foldSquadFeedRows([
      {
        msg: lineMsg('l1', {
          jobId: 'j1',
          event: 'started',
          branch: 'ws60/soft-feed',
          model: 'Claude Sonnet 5.5',
          at: BASE_AT
        })
      },
      {
        msg: agentMsg('a1', 'Claude Sonnet 5.5', undefined, new Date(BASE_AT + 1000).toISOString())
      },
      {
        msg: lineMsg('l2', {
          jobId: 'j1',
          event: 'in-review',
          note: 'Softened SquadJobLine and updated the prompts.',
          at: BASE_AT + 2000
        })
      }
    ])

    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.msg.id)).toEqual(['a1', 'l2'])
    expect(rows[1].jobSteps?.map((s) => s.event)).toEqual(['started', 'in-review'])
    expect(rows[1].jobSteps?.[0].branch).toBe('ws60/soft-feed')
    // Model inherited from the folded started step groups smoothly with the prior agent post
    expect(rows[1].grouped).toBe(true)
  })

  it('folds started into done across a steered user turn while keeping the steered context', () => {
    const rows = foldSquadFeedRows([
      { msg: lineMsg('l1', { jobId: 'j1', event: 'started', at: 1000 }) },
      { msg: userMsg('u1', 'Also cover fallback cases') },
      {
        msg: lineMsg('l2', {
          jobId: 'j1',
          event: 'steered',
          title: 'WS60-1',
          note: 'Also cover fallback cases',
          at: 1500
        })
      },
      { msg: lineMsg('l3', { jobId: 'j1', event: 'done', note: 'All set.', at: 2000 }) }
    ])

    expect(rows).toHaveLength(2)
    expect(rows[0].msg.id).toBe('u1')
    expect(rows[0].userContext).toBe('Sent to WS60-1')
    expect(rows[1].msg.id).toBe('l3')
    expect(rows[1].jobSteps?.map((s) => s.event)).toEqual(['started', 'done'])
  })

  it('breaks Familiar grouping across time gaps (>= 20m) and day boundaries', () => {
    const t1 = new Date(2026, 11, 9, 15, 0).getTime()
    const t2 = new Date(2026, 11, 9, 15, 10).getTime()
    const t3 = t2 + SQUAD_FEED_TIME_GAP_MS
    const beforeMidnight = new Date(2026, 11, 9, 23, 55).getTime()
    const afterMidnight = new Date(2026, 11, 10, 0, 5).getTime()
    const rows = foldSquadFeedRows([
      { msg: agentMsg('a1', 'Sonnet 5.5', undefined, new Date(t1).toISOString()) },
      { msg: agentMsg('a2', 'Sonnet 5.5', undefined, new Date(t2).toISOString()) },
      { msg: agentMsg('a3', 'Sonnet 5.5', undefined, new Date(t3).toISOString()) },
      { msg: agentMsg('a4', 'Sonnet 5.5', undefined, new Date(beforeMidnight).toISOString()) },
      { msg: agentMsg('a5', 'Sonnet 5.5', undefined, new Date(afterMidnight).toISOString()) }
    ])

    expect(rows.map((r) => ({ id: r.msg.id, grouped: r.grouped }))).toEqual([
      { id: 'a1', grouped: false },
      { id: 'a2', grouped: true },
      { id: 'a3', grouped: false },
      { id: 'a4', grouped: false },
      { id: 'a5', grouped: false }
    ])
  })

  it('does not discard an earlier non-started milestone row (such as asked) when done arrives', () => {
    const rows = foldSquadFeedRows([
      { msg: lineMsg('l1', { jobId: 'j1', event: 'started', at: 1000 }) },
      { msg: lineMsg('l2', { jobId: 'j1', event: 'asked', note: 'Wants to delete: x', at: 1500 }) },
      { msg: userMsg('u1', 'Delete') },
      { msg: lineMsg('l3', { jobId: 'j1', event: 'done', note: 'Deleted x.', at: 2000 }) }
    ])

    expect(rows.map((r) => r.msg.id)).toEqual(['l2', 'u1', 'l3'])
  })
})

function askView(id: string, ask: SquadAskView['ask'], familiarId = 'pip'): SquadAskView {
  return {
    id,
    ask,
    familiar: { id: familiarId, name: familiarId, avatar: { species: 'fox', color: 'amber' } },
    spaceId: 'kleron',
    label: id,
    job:
      'jobId' in ask
        ? { id: ask.jobId, title: 'Fix JSON bug', chatId: 'chat-1', state: 'running' }
        : null,
    options: [],
    createdAt: 1_700_000_000_000
  }
}

describe('matchingOpenAsksForLine', () => {
  const baseLine: SquadJobLine = {
    jobId: 'job-1',
    familiar: 'pip',
    event: 'asked',
    title: 'Fix JSON bug',
    spaceId: 'kleron',
    at: 1_700_000_000_000
  }

  it('returns empty for non-asked events', () => {
    const asks = [
      askView('a1', { kind: 'delete', jobId: 'job-1', what: 'old branch', target: 'branch old' })
    ]
    expect(matchingOpenAsksForLine({ ...baseLine, event: 'started' }, asks)).toEqual([])
  })

  it('matches a single open ask by exact askNote and ignores resolved siblings', () => {
    const postAsk = askView('a-post', {
      kind: 'post',
      jobId: 'job-1',
      target: 'pr 42',
      draft: 'LGTM'
    })
    const otherJobAsk = askView('a-other', {
      kind: 'post',
      jobId: 'job-2',
      target: 'pr 42',
      draft: 'Other'
    })

    expect(
      matchingOpenAsksForLine({ ...baseLine, note: 'Wants to post on pr 42' }, [
        postAsk,
        otherJobAsk
      ])
    ).toEqual([postAsk])

    // Already-resolved delete ask on the same job must NOT match the open post ask
    expect(
      matchingOpenAsksForLine({ ...baseLine, note: 'Wants to delete: stale branch' }, [postAsk])
    ).toEqual([])
  })

  it('matches coalesced batch notes to all open asks of that kind on the job', () => {
    const d1 = askView('d1', { kind: 'delete', jobId: 'job-1', what: 'b1', target: 'branch b1' })
    const d2 = askView('d2', { kind: 'delete', jobId: 'job-1', what: 'b2', target: 'branch b2' })
    const p1 = askView('p1', { kind: 'post', jobId: 'job-1', target: 'pr 1', draft: 'hi' })

    expect(
      matchingOpenAsksForLine({ ...baseLine, note: 'Wants to delete 2 remote branches' }, [
        d1,
        d2,
        p1
      ])
    ).toEqual([d1, d2])

    // Once all delete asks are resolved, batch note returns []
    expect(
      matchingOpenAsksForLine({ ...baseLine, note: 'Wants to delete 2 remote branches' }, [p1])
    ).toEqual([])
  })

  it("matches a job's proposed edit, whose ask names no job, by its note", () => {
    const ask: SquadAskView['ask'] = {
      kind: 'doc-edit',
      target: 'playbook',
      op: 'append',
      summary: 'Add a rule',
      content: '- Rule',
      after: '- Rule'
    }
    const edit = askView('e1', ask)
    const asks = [
      edit,
      askView('e2', { ...ask, summary: 'Add another rule' }),
      askView('e3', ask, 'nora')
    ]
    const note = 'Wants to update its playbook: Add a rule'
    expect(matchingOpenAsksForLine({ ...baseLine, note }, asks)).toEqual([edit])
  })

  it('falls back to open job asks when note is omitted', () => {
    const spendAsk = askView('s1', { kind: 'spend', jobId: 'job-1', why: 'Run extra check' })
    expect(matchingOpenAsksForLine(baseLine, [spendAsk])).toEqual([spendAsk])
  })
})

describe('steering bridge helpers', () => {
  it('distinguishes quick questions and greetings from active job steers', () => {
    expect(classifyActiveJobMessage({ text: 'Hey!' })).toBe('question')
    expect(classifyActiveJobMessage({ text: 'Thanks!' })).toBe('question')
    expect(classifyActiveJobMessage({ text: 'What are you working on?' })).toBe('question')
    expect(classifyActiveJobMessage({ text: 'How does compaction work?' })).toBe('question')

    expect(classifyActiveJobMessage({ text: 'Also cover null timestamps' })).toBe('steer')
    expect(classifyActiveJobMessage({ text: 'Can you add a unit test?' })).toBe('steer')
    expect(classifyActiveJobMessage({ text: 'Why did you change squadFeed.ts?' })).toBe('steer')
    expect(
      classifyActiveJobMessage({ text: 'What do you think?', parts: [{ type: 'kanban-card' }] })
    ).toBe('steer')
  })

  it('formats grounded steer acknowledgments and trims long job replies cleanly', () => {
    expect(formatSteerAck('Polish feed', true)).toContain('Polish feed')
    expect(formatSteerAck('Polish feed', false)).toContain('Polish feed')

    const short = summarizeSteerReply('Added the null guard and test.')
    expect(short).toEqual({ text: 'Added the null guard and test.', truncated: false })

    const long = summarizeSteerReply(
      'First sentence is clear. Second sentence explains the fix in detail. ' + 'x'.repeat(600),
      120
    )
    expect(long.truncated).toBe(true)
    expect(long.text.length).toBeLessThanOrEqual(121)
    expect(long.text.endsWith('…')).toBe(true)
  })
})
