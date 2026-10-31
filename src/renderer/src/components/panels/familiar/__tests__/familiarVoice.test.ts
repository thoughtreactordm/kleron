import { describe, it, expect } from 'vitest'
import type { Approval, FamiliarFeedCard, Run } from '@shared/familiar/types'
import { approvalVoice, cardVoice, needsYou, proposalVoice } from '../familiarVoice'
import { requestAskText, requestTranscript } from '../familiarFormat'

const labels = { goalLabel: (run: Run) => run.goalRef ?? 'No goal' }

function run(over: Partial<Run> = {}): Run {
  return {
    id: 'r1',
    accessId: 'm1',
    trigger: 'goal',
    goalRef: 'Fix lint',
    state: 'running',
    worktree: null,
    recovery: null,
    costUsd: 0,
    summary: null,
    createdAt: 0,
    startedAt: 0,
    finishedAt: null,
    ...over
  }
}

function card(over: Partial<FamiliarFeedCard> = {}): FamiliarFeedCard {
  return {
    id: 'run:r1',
    kind: 'run',
    runId: 'r1',
    accessId: 'm1',
    updates: [{ at: 1, author: 'host', headline: 'Started' }],
    readAt: null,
    createdAt: 0,
    updatedAt: 1,
    pinned: false,
    item: null,
    run: run(),
    chain: null,
    ...over
  }
}

describe('cardVoice', () => {
  it('says a run in the first person, not its headline', () => {
    expect(cardVoice(card(), labels)).toEqual({
      text: "I'm working on **Fix lint**.",
      ask: false,
      note: undefined
    })
  })

  it('says a resumed run by why it stopped and what became of it', () => {
    const resumed = (state: Run['state'], stopReason?: string): string =>
      cardVoice(
        card({ run: run({ state, recovery: { resolution: 'resumed', stopReason } }) }),
        labels
      ).text
    expect(resumed('interrupted', 'Kleron quit')).toBe(
      '**Fix lint** stopped: kleron quit, so I picked it back up.'
    )
    expect(resumed('waiting-approval')).toBe(
      'I stopped **Fix lint** for your OK, then picked it back up.'
    )
  })

  it('names the model plainly, without its effort', () => {
    const working = card({ run: run({ recovery: { agentId: 'claude', effort: 'high' } }) })
    expect(cardVoice(working, labels).text).toBe("I'm working on **Fix lint** with Claude.")
  })

  it("asks when the item has something to press, and keeps the agent's words as the note", () => {
    const interrupted = run({ state: 'interrupted', recovery: { stopReason: 'App closed' } })
    const voice = cardVoice(
      card({
        run: interrupted,
        item: { kind: 'run', id: 'i', createdAt: 0, run: interrupted, actions: ['resume'] },
        updates: [{ at: 1, author: 'agent', headline: 'Stopped', body: 'Got **halfway**.' }]
      }),
      labels
    )
    expect(voice).toEqual({
      text: '**Fix lint** got interrupted: app closed. Want me to pick it back up?',
      ask: true,
      note: 'Got halfway.'
    })
  })

  it("leaves Kleron's own notes out of the note: the sentence already says them", () => {
    const voice = cardVoice(
      card({
        updates: [{ at: 1, author: 'host', headline: 'Resumed', body: 'A new run picked it up.' }]
      }),
      labels
    )
    expect(voice.note).toBeUndefined()
  })

  it('replies to a Tell prompt', () => {
    const steer = card({
      kind: 'steer',
      run: run({ state: 'done', recovery: { supervise: { text: 'pause WS31' } } }),
      updates: [
        {
          at: 1,
          author: 'supervisor',
          headline: 'Paused',
          actions: [{ tool: 'chain', summary: 'Paused WS31' }]
        }
      ]
    } as Partial<FamiliarFeedCard>)
    expect(cardVoice(steer, labels).text).toBe("Done. Here's what I did:")
  })

  it("says a request's reply is waiting, not the last answer, until the next turn answers", () => {
    const thread = [
      { at: 1, author: 'owner' as const, headline: 'Why does sync flake?' },
      {
        at: 2,
        author: 'supervisor' as const,
        headline: 'Pip changed nothing',
        body: 'A 1s timer.'
      },
      { at: 3, author: 'owner' as const, headline: 'Raise it' }
    ]
    const waiting = card({
      id: 'request:r2',
      kind: 'request',
      run: run({ id: 'r2', state: 'queued', recovery: { supervise: { text: 'Raise it' } } }),
      updates: thread
    })
    expect(cardVoice(waiting, labels)).toEqual({
      text: "Got it. I'll get to that shortly.",
      ask: false
    })
    const answered = card({
      ...waiting,
      run: run({ id: 'r2', state: 'done', recovery: { supervise: { text: 'Raise it' } } }),
      updates: [
        ...thread,
        { at: 4, author: 'supervisor', headline: 'Pip did one thing', body: 'Raised it.' }
      ]
    })
    expect(cardVoice(answered, labels)).toEqual({ text: 'Done.', ask: false, note: 'Raised it.' })
  })
})

describe('a request Kleron opened (spec-familiar-p3 P1, P2)', () => {
  const scheduled = (over: Partial<FamiliarFeedCard> = {}): FamiliarFeedCard =>
    card({
      id: 'request:brief-2026-10-20',
      kind: 'request',
      runId: null,
      run: null,
      request: {
        source: 'schedule',
        filing: { by: 'explicit', directiveId: 'd1' },
        pins: [],
        origin: { schedule: { sourceId: 'brief', slotAt: 1 } },
        digest: { day: '2026-10-20' }
      },
      updates: [{ at: 1, author: 'host', headline: 'Brief for 2026-10-20', body: 'Quiet day.' }],
      ...over
    })

  it('speaks as the digest until a reply starts a turn, then as that turn', () => {
    expect(cardVoice(scheduled(), labels).text).toBe('Your brief for 2026-10-20 is ready.')
    const replied = scheduled({
      run: run({ state: 'queued', recovery: { supervise: { text: 'Why?' } } }),
      updates: [
        { at: 1, author: 'host', headline: 'Brief for 2026-10-20', body: 'Quiet day.' },
        { at: 2, author: 'owner', headline: 'Why?' }
      ]
    })
    expect(cardVoice(replied, labels).text).toBe("Got it. I'll get to that shortly.")
    // Its ask is Kleron's line, never your reply.
    expect(requestAskText(replied)).toBe('Brief for 2026-10-20')
  })

  it("opens the transcript with Kleron's message", () => {
    expect(requestTranscript(scheduled(), 'Pip')).toBe(
      '**Kleron:** Brief for 2026-10-20\n\nQuiet day.'
    )
  })
})

describe('recurring and deferred requests (spec-familiar-p3 §4.2)', () => {
  it('says when a scheduled request starts, until it does', () => {
    const at = new Date()
    at.setHours(23, 0, 0, 0)
    const time = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    const scheduled = card({
      id: 'request:d1',
      kind: 'request',
      runId: null,
      run: null,
      scheduledAt: at.getTime(),
      updates: [{ at: 1, author: 'owner', headline: 'Run the doc-drift check.' }]
    })
    expect(cardVoice(scheduled, labels).text).toBe(`I'll start this at ${time}.`)
  })

  it('asks to schedule a recurring request by its cadence', () => {
    const job = {
      id: 'rj1',
      kind: 'request' as const,
      text: 'Check open PRs and summarize.',
      pins: [],
      weekdays: [1, 2, 3, 4, 5] as const,
      times: ['08:00'],
      enabled: true
    }
    const proposal = {
      target: { kind: 'directive' as const, id: 'd1' },
      before: {},
      after: { job: { ...job, weekdays: [...job.weekdays] }, zone: 'UTC' },
      effect: 'loosen' as const,
      status: 'pending' as const
    }
    expect(proposalVoice(proposal, 'Research')).toBe(
      "I'd like to schedule this under **Research**, every weekday at 08:00. OK?"
    )
    expect(proposalVoice({ ...proposal, status: 'applied' }, 'Research')).toBe(
      'I scheduled it under **Research**, every weekday at 08:00.'
    )
  })

  it("asks to schedule a chat agent's one-off request by its start", () => {
    const at = new Date()
    at.setHours(23, 0, 0, 0)
    const time = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    const proposal = {
      target: { kind: 'directive' as const, id: 'd1' },
      before: {},
      after: {
        deferred: {
          text: 'Re-run the audit.',
          at: at.getTime(),
          zone: 'UTC',
          pins: [],
          conversationId: 'c1'
        }
      },
      effect: 'loosen' as const,
      status: 'pending' as const
    }
    expect(proposalVoice(proposal, 'Research')).toBe(
      `A chat asked me to do this under **Research**, at ${time}. OK?`
    )
    expect(proposalVoice({ ...proposal, status: 'applied' }, 'Research')).toBe(
      `I'll start it under **Research**, at ${time}.`
    )
  })
})

describe('requestTranscript', () => {
  it('reads the thread oldest first, with pins, actions and the runs it started', () => {
    const request = card({
      id: 'request:r1',
      kind: 'request',
      request: {
        source: 'tell',
        filing: { by: 'explicit', directiveId: 'd1' },
        pins: [{ kind: 'directive', id: 'd1', label: '@directive Sidekick' }]
      },
      updates: [
        { at: 1, author: 'owner', headline: 'Redo 01CARD' },
        {
          at: 2,
          author: 'supervisor',
          headline: 'Pip did one thing',
          body: 'Requeued it.',
          actions: [{ tool: 'run_control', runId: 'r9', summary: 'Requeue: queued run r9' }]
        }
      ]
    })
    expect(requestTranscript(request, 'Pip', ['Fix lint: queued (run r9)'])).toBe(
      [
        'Pinned to: @directive Sidekick',
        '**You:** Redo 01CARD',
        '**Pip:** Requeued it.\n- Requeue: queued run r9 (run r9)',
        'Runs it started:\n- Fix lint: queued (run r9)'
      ].join('\n\n')
    )
  })
})

describe('approvalVoice', () => {
  it('asks to do what the grant allows', () => {
    const approval = {
      status: 'pending',
      grant: { kind: 'git', action: 'push', target: 'ws31/p2', remote: 'origin' }
    } as unknown as Approval
    const voice = approvalVoice(card({ approvalId: 'a1' }), approval)
    expect(voice).toEqual({ text: 'Can I push `ws31/p2` to `origin`?', ask: true })
  })
})

describe('needsYou', () => {
  it('is false for a run nothing waits on', () => {
    expect(needsYou(card())).toBe(false)
  })
})
