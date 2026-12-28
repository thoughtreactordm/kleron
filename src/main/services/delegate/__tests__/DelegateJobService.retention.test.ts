import { describe, expect, it } from 'vitest'
import {
  DelegateJobService,
  isAwaitTimeout,
  type DelegateJobSnapshot,
  type DelegateRunner
} from '../DelegateJobService'
import type { DelegateRunResult } from '../runners'

// Results nobody has read outlive the session that asked for them; read ones
// stay capped, and what is kept stays within a fixed amount of text.

const ok = (text: string, writtenFiles?: string[]): DelegateRunResult => ({
  success: true,
  text,
  model: 'ollama:m',
  durationMs: 1,
  ...(writtenFiles && { writtenFiles })
})

const start = (svc: DelegateJobService, prompt: string, conversationId = 'c1'): string =>
  svc.start({ conversationId, emit: () => {}, model: 'ollama:m', prompt })

const list = (svc: DelegateJobService, conversationId = 'c1'): DelegateJobSnapshot[] =>
  svc.status(conversationId) as DelegateJobSnapshot[]

/** Let every started job finish without anyone awaiting it. */
async function settleAll(svc: DelegateJobService): Promise<void> {
  while (list(svc).some((j) => j.status === 'queued' || j.status === 'running')) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

describe('DelegateJobService: unread results', () => {
  it('keeps 40 results that finished with no session, by their first ids', async () => {
    const svc = new DelegateJobService(async (o) => ok(`ran ${o.prompt}`))
    const ids = Array.from({ length: 40 }, (_, i) => start(svc, `job ${i}`))
    await settleAll(svc)

    const texts: (string | undefined)[] = []
    for (const id of ids) texts.push((await svc.await('c1', id))?.text)
    expect(texts).toEqual(ids.map((_, i) => `ran job ${i}`))
  })

  it('still caps the results somebody read at 20, the latest read last to go', async () => {
    const svc = new DelegateJobService(async () => ok('x'))
    const ids = Array.from({ length: 30 }, (_, i) => start(svc, `job ${i}`))
    await settleAll(svc)
    for (const id of [...ids].reverse()) await svc.await('c1', id)

    expect(list(svc)).toHaveLength(20)
    expect(await svc.await('c1', ids[0])).toMatchObject({ success: true })
    expect(await svc.await('c1', ids[29])).toBeNull()
  })

  it('drops the oldest unread text past the cap, and says so with the files', async () => {
    const big = 'x'.repeat(1_000_000)
    const svc = new DelegateJobService(async (o) => ok(big, [`${o.prompt}.md`]))
    const ids = Array.from({ length: 8 }, (_, i) => start(svc, `job${i}`))
    await settleAll(svc)

    const first = await svc.await('c1', ids[0])
    expect(first?.success).toBe(true)
    expect(first?.text).toBe(
      'This job finished, but its text was dropped to save memory. Files it wrote: job0.md.'
    )
    expect((await svc.await('c1', ids[7]))?.text).toHaveLength(1_000_000)
  })

  it('keeps no more than the text cap for 200 large results', async () => {
    const svc = new DelegateJobService(async () => ok('y'.repeat(100_000)))
    const ids = Array.from({ length: 200 }, (_, i) => start(svc, `job ${i}`))
    await settleAll(svc)

    let kept = 0
    for (const id of ids) {
      const length = (await svc.await('c1', id))?.text.length ?? 0
      if (length === 100_000) kept++
    }
    expect(kept).toBe(50)
  })

  it('counts a result as unread when the session that waited for it is gone', async () => {
    let finish!: (r: DelegateRunResult) => void
    const runner: DelegateRunner = () => new Promise((resolve) => (finish = resolve))
    const svc = new DelegateJobService(runner)
    svc.sessionStarted('c1')
    const id = start(svc, 'job')
    const wait = svc.await('c1', id)
    svc.sessionEnded('c1')
    finish(ok('late'))
    await wait

    expect(svc.status('c1', id)).toMatchObject({ status: 'done', read: false })
    await svc.await('c1', id)
    expect(svc.status('c1', id)).toMatchObject({ read: true })
  })

  it('a wait that times out does not count as read', async () => {
    const svc = new DelegateJobService(() => new Promise(() => {}))
    const id = start(svc, 'job')
    const result = await svc.await('c1', id, 0.01)
    expect(result && isAwaitTimeout(result)).toBe(true)
    expect(svc.status('c1', id)).toMatchObject({ status: 'running' })
  })
})

describe('DelegateJobService: jobs from an earlier session', () => {
  it('hands them over once per session, without the jobs of this one', async () => {
    const svc = new DelegateJobService(async () => ok('x'))
    const before = start(svc, 'before')
    await settleAll(svc)
    svc.sessionStarted('c1')
    start(svc, 'after')

    expect(svc.takeEarlierJobs('c1').map((j) => j.jobId)).toEqual([before])
    expect(svc.takeEarlierJobs('c1')).toEqual([])
  })

  it('says nothing when every earlier job was read, or when no session started', async () => {
    const svc = new DelegateJobService(async () => ok('x'))
    const id = start(svc, 'before')
    expect(svc.takeEarlierJobs('c1')).toEqual([])
    await svc.await('c1', id)
    svc.sessionStarted('c1')
    expect(svc.takeEarlierJobs('c1')).toEqual([])
  })
})
