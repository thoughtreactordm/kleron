import { describe, expect, it } from 'vitest'
import type { Job } from '../familiar/squad'
import {
  compactionTranscript,
  estimateTokens,
  isJobLineMessage,
  jobLine,
  jobLineEvent,
  addressOf,
  parseAddress,
  planCompaction,
  type ThreadMessageLike
} from '../familiar/squadThread'

const SQUAD = [
  { id: 'pip', name: 'Pip' },
  { id: 'orin', name: 'Orin' }
]

describe('jobLineEvent', () => {
  it('posts a start only from the queue, not on a resume', () => {
    expect(jobLineEvent('running', 'queued')).toBe('started')
    expect(jobLineEvent('running', 'parked')).toBeNull()
    // A job a pause held before it ever ran starts on resume.
    expect(jobLineEvent('running', 'parked', true)).toBe('started')
  })

  it('posts checks-failed when an in-review or done job bounces back to queued (SH10, SH11)', () => {
    expect(jobLineEvent('queued', 'in-review')).toBe('checks-failed')
    expect(jobLineEvent('queued', 'done')).toBe('checks-failed')
    expect(jobLineEvent('queued', 'running')).toBeNull()
    expect(jobLineEvent('queued', 'stuck')).toBeNull()
  })

  it('posts the ends and stuck, and nothing for a park or no change', () => {
    expect(jobLineEvent('in-review', 'running')).toBe('in-review')
    expect(jobLineEvent('done', 'in-review')).toBe('done')
    expect(jobLineEvent('stuck', 'running')).toBe('stuck')
    expect(jobLineEvent('parked', 'running')).toBeNull()
    expect(jobLineEvent('running', 'running')).toBeNull()
  })
})

describe('jobLine', () => {
  it('keeps the links a line needs and drops empty ones', () => {
    const job = {
      id: 'j1',
      familiar: 'pip',
      title: 'Dock tabs',
      spaceId: 's1',
      chatId: 'c1',
      branch: 'pip/ws9-4-dock-tabs',
      prUrl: undefined
    } as unknown as Job
    expect(jobLine(job, 'started', { at: 5 })).toEqual({
      jobId: 'j1',
      familiar: 'pip',
      event: 'started',
      title: 'Dock tabs',
      spaceId: 's1',
      chatId: 'c1',
      branch: 'pip/ws9-4-dock-tabs',
      at: 5
    })
    expect(
      jobLine(job, 'checks-failed', {
        note: 'Checks failed — retrying (attempt 2/3)',
        detail: '✗ lint',
        at: 9
      })
    ).toEqual({
      jobId: 'j1',
      familiar: 'pip',
      event: 'checks-failed',
      title: 'Dock tabs',
      spaceId: 's1',
      chatId: 'c1',
      branch: 'pip/ws9-4-dock-tabs',
      note: 'Checks failed — retrying (attempt 2/3)',
      detail: '✗ lint',
      at: 9
    })
  })

  it('carries the resolved model from agentId, falling back to agent or opts.model', () => {
    const base = {
      id: 'j1',
      familiar: 'pip',
      title: 'Dock tabs',
      spaceId: 's1',
      chatId: 'c1',
      branch: 'pip/ws9-4-dock-tabs'
    } as unknown as Job
    expect(
      jobLine({ ...base, agentId: 'claude-sonnet-5.5', agent: 'claude-haiku' }, 'started', {
        at: 1
      }).model
    ).toBe('claude-sonnet-5.5')
    expect(jobLine({ ...base, agent: 'codex-gpt-5.4' }, 'started', { at: 1 }).model).toBe(
      'codex-gpt-5.4'
    )
    expect(
      jobLine({ ...base, agentId: 'claude-sonnet-5.5' }, 'started', { model: 'Sonnet 5.5', at: 1 })
        .model
    ).toBe('Sonnet 5.5')
  })
})

describe('parseAddress', () => {
  it('finds the Familiar by id or name, any case, and strips the address', () => {
    expect(parseAddress('!orin what is next?', SQUAD)).toEqual({
      familiar: 'orin',
      text: 'what is next?'
    })
    expect(parseAddress('  !Pip, fix the lint ', SQUAD)).toEqual({
      familiar: 'pip',
      text: 'fix the lint'
    })
  })

  it('leaves alone an unknown name, a bare address, ! mid-text, and @ (files)', () => {
    expect(parseAddress('!bob hi', SQUAD)).toBeNull()
    expect(parseAddress('!orin', SQUAD)).toBeNull()
    expect(parseAddress('ask !orin about it', SQUAD)).toBeNull()
    expect(parseAddress('@orin what is next?', SQUAD)).toBeNull()
  })

  it("takes @ too where it's asked for (the chat app), and reads a name it doesn't know", () => {
    expect(parseAddress('@orin what is next?', SQUAD, '@!')).toEqual({
      familiar: 'orin',
      text: 'what is next?'
    })
    expect(addressOf('@Bob hi there', '@!')).toEqual({ name: 'bob', text: 'hi there' })
    expect(addressOf('@orin', '@!')).toEqual({ name: 'orin', text: '' })
    expect(addressOf("@orin's thing", '@!')).toBeNull()
    expect(addressOf('#orin hi', '@!')).toBeNull()
  })
})

function msg(id: string, role: string, chars: number, line = false): ThreadMessageLike {
  return {
    id,
    role,
    content: 'x'.repeat(chars),
    ...(line ? { parts: [{ type: 'squad-job-line' }] } : {})
  }
}

describe('planCompaction', () => {
  it('leaves a thread under its budget alone', () => {
    expect(planCompaction([msg('u1', 'user', 40), msg('a1', 'agent', 40)], 100)).toBeNull()
  })

  it('folds the oldest talk, keeps the newest within half the budget, and never folds job lines', () => {
    // 100 tokens each: 400 over a 300 budget.
    const thread = [
      msg('u1', 'user', 400),
      msg('j1', 'system', 400, true),
      msg('a1', 'agent', 400),
      msg('u2', 'user', 400),
      msg('a2', 'agent', 400)
    ]
    expect(planCompaction(thread, 300)?.map((m) => m.id)).toEqual(['u1', 'a1', 'u2'])
  })

  it('always keeps the last message, however long', () => {
    const thread = [msg('u1', 'user', 40), msg('a1', 'agent', 4000)]
    expect(planCompaction(thread, 100)?.map((m) => m.id)).toEqual(['u1'])
  })

  it('counts tokens at about four characters each', () => {
    expect(estimateTokens('abcdefgh')).toBe(2)
  })
})

describe('compactionTranscript', () => {
  it('names who spoke and clips long messages', () => {
    const out = compactionTranscript(
      [
        { id: 'u', role: 'user', content: 'hi' },
        { id: 'a', role: 'agent', content: 'y'.repeat(2500) }
      ],
      'Pip'
    )
    expect(out.startsWith('Owner: hi\n\nPip: ')).toBe(true)
    expect(out.endsWith('…')).toBe(true)
  })

  it('knows a job line', () => {
    expect(isJobLineMessage(msg('j', 'system', 1, true))).toBe(true)
    expect(isJobLineMessage(msg('s', 'system', 1))).toBe(false)
  })
})
