import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CheckFailure, CheckResult } from '../../../../shared/checks'
import type { SteeringGate } from '../../../../shared/delegate/steering'
import { gatesPerJob, type GateJob } from '../steering/attribution'

// One check run covers several jobs; each must answer for its own failures only.

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'kleron-trace-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

let clock = 0
/** A job that turned each file's text from `before` to `after`, which is what is on disk now. */
function job(
  jobId: string,
  files: Record<string, [before: string | null, after: string]>
): GateJob {
  return {
    jobId,
    startedAt: ++clock,
    writes: Object.entries(files).map(([file, [before, after]]) => {
      const path = join(dir, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, after)
      return { path, before, after }
    })
  }
}

const failed = (
  fresh: CheckFailure[] | undefined,
  over: Partial<CheckResult> = {}
): CheckResult => ({
  name: 'test',
  command: 'x',
  parser: 'vitest',
  blocking: 'hard',
  status: 'failed',
  exitCode: 1,
  failures: fresh ?? [],
  failureCount: fresh?.length ?? 0,
  ...(fresh && { fresh, freshCount: fresh.length }),
  ...over
})

async function gate(result: CheckResult, jobs: GateJob[], others?: GateJob[]) {
  const all = await gatesPerJob(dir, [result], jobs, others)
  return (id: string): SteeringGate => all.get(id)![0]
}

describe('gatesPerJob', () => {
  it('pins a failure on the job that wrote the failing line of a shared file', async () => {
    const a = job('a', { 'src/x.ts': ['one', 'one\nconst a = bad'] })
    const b = job('b', { 'src/x.ts': ['one\nconst a = bad', 'one\nconst a = bad\nconst b = 2'] })
    const of = await gate(failed([{ file: 'src/x.ts', line: 2, message: 'no' }]), [a, b])
    expect(of('a')).toMatchObject({ passed: false, summary: expect.stringContaining('this job') })
    expect(of('a').unclear).toBeUndefined()
    expect(of('b')).toMatchObject({ passed: true, summary: expect.stringContaining('traced to a') })
  })

  it('pins a failure on the only job that touched the file', async () => {
    const a = job('a', { 'src/x.ts': ['old line', 'new line'] })
    const b = job('b', { 'src/y.ts': [null, 'y'] })
    const of = await gate(failed([{ file: 'src/x.ts', message: 'no' }]), [a, b])
    expect(of('a').passed).toBe(false)
    expect(of('b').passed).toBe(true)
  })

  it('is unclear when two jobs could have caused it, or the file changed since', async () => {
    const a = job('a', { 'src/x.ts': ['1', '2'] })
    const b = job('b', { 'src/x.ts': ['2', '3'] })
    const c = job('c', { 'src/z.ts': ['1', '2'] })
    writeFileSync(join(dir, 'src/z.ts'), 'edited by hand')
    const failures = [
      { file: 'src/x.ts', message: 'no' },
      { file: 'src/z.ts', message: 'no' }
    ]
    const of = await gate(failed(failures), [a, b, c])
    expect(of('a')).toMatchObject({ unclear: true, summary: expect.stringContaining('or b') })
    expect(of('b')).toMatchObject({ unclear: true, summary: expect.stringContaining('or a') })
    expect(of('c')).toMatchObject({ unclear: true, summary: expect.stringContaining('after it') })
  })

  it('follows imports from a failing test to the job that broke its subject', async () => {
    writeFileSync(join(dir, 'x.test.ts'), `import { m } from './mid'`)
    writeFileSync(join(dir, 'mid.ts'), `export { m } from '@shared/deep/leaf'\nimport './near'`)
    writeFileSync(join(dir, 'near.ts'), '')
    const a = job('a', { 'src/shared/deep/leaf.ts': ['1', '2'] })
    const b = job('b', { 'src/other.ts': ['1', '2'] })
    const of = await gate(failed([{ file: 'x.test.ts', test: 't', message: 'no' }]), [a, b])
    expect(of('a')).toMatchObject({ passed: false })
    expect(of('a').unclear).toBeUndefined()
    expect(of('b').passed).toBe(true)
  })

  it('names a file from the message when the failure carries none', async () => {
    const a = job('a', { 'src/x.ts': ['1', '2'] })
    const of = await gate(failed([{ message: 'Error in src/x.ts: no' }]), [a])
    expect(of('a')).toMatchObject({ passed: false })
  })

  it('does not take the end of another path for a file the job wrote', async () => {
    const a = job('a', { 'index.ts': ['1', '2'] })
    const of = async (message: string): Promise<SteeringGate> =>
      (await gate(failed([{ message }]), [a]))('a')
    expect(await of('Cannot find src/lib/index.ts')).toMatchObject({ unclear: true })
    expect(await of('Cannot find index.tsx')).toMatchObject({ unclear: true })
    for (const named of ['index.ts:4 no', "import './index.ts' failed", `${dir}/index.ts: no`]) {
      expect((await of(named)).unclear).toBeUndefined()
    }
  })

  it('passes a job when every failure is from before', async () => {
    const a = job('a', { 'src/x.ts': ['1', '2'] })
    const old = [{ file: 'src/x.ts', message: 'old' }]
    const of = await gate(failed([], { failures: old, failureCount: 28 }), [a])
    expect(of('a')).toMatchObject({ passed: true, summary: 'no new failures (28 from before)' })
  })

  it('leaves a failure nobody can be linked to unclear for all', async () => {
    const a = job('a', { 'src/x.ts': ['1', '2'] })
    const of = await gate(failed([{ message: 'out of memory' }]), [a])
    expect(of('a')).toMatchObject({ unclear: true, summary: expect.stringContaining('not traced') })
  })

  it("clears a job of another one's failure, even one judged elsewhere", async () => {
    const other = job('running', { 'src/y.ts': ['1', '2'] })
    const a = job('a', { 'src/x.ts': ['1', '2'] })
    const of = await gate(failed([{ file: 'src/y.ts', message: 'no' }]), [a], [other])
    expect(of('a')).toMatchObject({
      passed: true,
      summary: expect.stringContaining('traced to running')
    })
  })

  describe('when someone else may have edited since the last run', () => {
    const LAST_RUN = 1_000_000
    const EARLIER = LAST_RUN - 500
    const LATER = LAST_RUN + 500

    /** `job` whose files last changed at `changedAt` before it wrote them. */
    const after = (changedAt: number, ...args: Parameters<typeof job>): GateJob => {
      const made = job(...args)
      return { ...made, writes: made.writes.map((w) => ({ ...w, changedAt })) }
    }
    const verdict = async (a: GateJob, failure: CheckFailure): Promise<SteeringGate> =>
      (await gate(failed([failure], { comparedAt: LAST_RUN }), [a]))('a')

    const kept: [string, string] = ["import { r } from './r'\nr(kept)", 'r(kept)']

    it('is unclear about a line the job left alone', async () => {
      const g = await verdict(
        after(LATER, 'a', { 'src/x.ts': ['1\nbroken line', '2\nbroken line'] }),
        {
          file: 'src/x.ts',
          line: 2,
          message: 'no'
        }
      )
      expect(g).toMatchObject({
        unclear: true,
        summary: expect.stringContaining('before or after')
      })
    })

    it('still blames the job when the file had not changed since that run', async () => {
      const failure = { file: 'src/x.ts', line: 1, message: 'Cannot find name r' }
      expect(
        (await verdict(after(EARLIER, 'a', { 'src/x.ts': kept }), failure)).unclear
      ).toBeUndefined()
      expect((await verdict(after(LATER, 'a', { 'src/x.ts': kept }), failure)).unclear).toBe(true)
    })

    it('still blames the job for a line it wrote', async () => {
      const a = after(LATER, 'a', { 'src/x.ts': ['fine', 'fine\nbad line'] })
      const g = await verdict(a, { file: 'src/x.ts', line: 2, message: 'no' })
      expect(g).toMatchObject({ passed: false, summary: expect.stringContaining('from this job:') })
      expect(g.unclear).toBeUndefined()
    })

    it('keeps the blame when the edit was only seen once it was done', async () => {
      const a = after(LATER, 'a', { 'src/x.ts': ['same text', 'same text'] })
      const g = await verdict(a, { file: 'src/x.ts', line: 1, message: 'no' })
      expect(g.unclear).toBeUndefined()
    })

    it.each([
      [EARLIER, undefined],
      [LATER, true]
    ])('looks at a file that imports what the job wrote (%i)', async (changedAt, unclear) => {
      const a = after(EARLIER, 'a', { 'src/r.ts': ['1', '2'] })
      const caller = join(dir, 'src/caller.ts')
      writeFileSync(caller, "import { r } from './r'\nr(kept)")
      utimesSync(caller, changedAt / 1000, changedAt / 1000)
      const g = await verdict(a, { file: 'src/caller.ts', line: 2, message: 'no' })
      expect(g).toMatchObject({ passed: false })
      expect(g.unclear).toBe(unclear)
    })
  })

  it('with no earlier run, blames only a line the job wrote', async () => {
    const a = job('a', { 'src/x.ts': ['kept line', 'kept line\nbad line'] })
    const b = job('b', { 'src/y.ts': ['kept line', 'kept line\nfine line'] })
    const failures = [
      { file: 'src/x.ts', line: 2, message: 'no' },
      { file: 'src/y.ts', line: 1, message: 'no' }
    ]
    const of = await gate(failed(undefined, { failures, failureCount: 2 }), [a, b])
    expect(of('a')).toMatchObject({ passed: false })
    expect(of('a').unclear).toBeUndefined()
    expect(of('b')).toMatchObject({
      unclear: true,
      summary: expect.stringContaining('no earlier run')
    })
  })

  it('a check that broke without failures to read is unclear', async () => {
    const a = job('a', { 'src/x.ts': ['1', '2'] })
    const of = await gate(failed(undefined, { note: 'timed out' }), [a])
    expect(of('a')).toMatchObject({ unclear: true, summary: expect.stringContaining('timed out') })
  })
})
