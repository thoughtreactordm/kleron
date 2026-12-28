import { describe, expect, it } from 'vitest'
import type { DelegateJobSnapshot } from '../DelegateJobService'
import { earlierJobsLine, idRanges, summarizeJobs } from '../jobSummary'

const job = (
  n: number,
  status: DelegateJobSnapshot['status'],
  extra: Partial<DelegateJobSnapshot> = {}
): DelegateJobSnapshot => ({
  jobId: `dlg-ab12-${n}`,
  model: 'ollama:m',
  status,
  promptHead: `job ${n}`,
  startedAt: n,
  ...(status === 'done' || status === 'failed' ? { finishedAt: n, read: false } : {}),
  ...extra
})

const many = (
  from: number,
  to: number,
  status: DelegateJobSnapshot['status']
): DelegateJobSnapshot[] => Array.from({ length: to - from + 1 }, (_, i) => job(from + i, status))

describe('idRanges', () => {
  it('shortens runs of consecutive ids and keeps the rest', () => {
    expect(idRanges(['dlg-ab12-7', 'dlg-ab12-1', 'dlg-ab12-3', 'dlg-ab12-2'])).toBe(
      'dlg-ab12-1..3, dlg-ab12-7'
    )
    expect(idRanges(['dlg-ab12-9', 'dlg-ab12-10'])).toBe('dlg-ab12-9..10')
    expect(idRanges([])).toBe('')
  })
})

describe('summarizeJobs', () => {
  it('stays under 500 tokens for 150 finished jobs', () => {
    const jobs = many(1, 150, 'done').map((j, i) => ({ ...j, read: i % 10 === 0 }))
    const text = JSON.stringify(summarizeJobs(jobs))
    // About four characters to a token.
    expect(text.length / 4).toBeLessThan(500)
  })

  it('lists every unfinished job, and failures with their error', () => {
    const summary = summarizeJobs([
      job(1, 'done', { read: true }),
      job(2, 'done'),
      job(3, 'failed', { error: 'x'.repeat(1000) }),
      job(4, 'running'),
      job(5, 'queued')
    ])
    expect(summary.counts).toEqual({ running: 1, queued: 1, done: 2, failed: 1, unread: 2 })
    expect(summary.unfinished.map((j) => j.jobId)).toEqual(['dlg-ab12-4', 'dlg-ab12-5'])
    expect(summary.failures).toEqual([{ jobId: 'dlg-ab12-3', error: 'x'.repeat(200), read: false }])
    expect(summary.unreadDone).toBe('dlg-ab12-2')
    expect(summary.readDone).toBe('dlg-ab12-1')
  })

  it('names older failures by id only', () => {
    const summary = summarizeJobs(many(1, 25, 'failed'))
    expect(summary.failures).toHaveLength(20)
    expect(summary.failures[0].jobId).toBe('dlg-ab12-25')
    expect(summary.moreFailures).toBe('dlg-ab12-1..5')
  })
})

describe('earlierJobsLine', () => {
  it('counts what is done, unread, running and queued', () => {
    const done = many(1, 14, 'done').map((j, i) => ({ ...j, read: i < 2 }))
    expect(earlierJobsLine([...done, job(15, 'running'), ...many(16, 18, 'queued')])).toBe(
      '18 delegate jobs from before this session: 14 done (12 unread), 1 running, 3 queued. ' +
        'Use kleron_delegate_status.'
    )
  })

  it('says nothing without jobs', () => {
    expect(earlierJobsLine([])).toBeNull()
  })
})
