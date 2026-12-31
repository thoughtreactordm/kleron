import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreloadDoc } from '../../services/delegate/runners'

const h = vi.hoisted(() => ({
  preload: [] as PreloadDoc[],
  settings: {} as Record<string, unknown>
}))

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => h.settings[key],
    getMode: () => 'advanced',
    onChange: () => () => undefined
  }
}))
vi.mock('../../services/projectState', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPmRoot: () => tmpdir()
}))
vi.mock('../../services/CapabilityService', async (importOriginal) => {
  const found = { 'cli.claude': { available: true } }
  return {
    ...(await importOriginal<object>()),
    cachedCapabilities: () => found,
    detectCapabilities: async () => found
  }
})
vi.mock('../../services/delegate/claudeRunner', () => ({
  runClaudeDelegate: async (params: { preload: PreloadDoc[] }) => {
    h.preload = params.preload
    return { success: true, text: 'fixed', model: 'claude:haiku', durationMs: 1 }
  }
}))

import type { KleronToolContext } from '../core'
import { delegate, delegateAwait, delegatePlan } from '../delegate'

const source = (lines: number): string =>
  Array.from({ length: lines }, (_, i) => `line ${i + 1}\n`).join('')

let dir = ''
const ctx = (): KleronToolContext =>
  ({ conversationId: 'c1', emit: () => {}, cwd: dir }) as unknown as KleronToolContext

async function runJob(args: object): Promise<PreloadDoc[]> {
  const started = await delegate.handler({ model: 'claude:haiku', ...args } as never, ctx())
  expect(started.isError, started.content).toBe(false)
  const { jobId } = JSON.parse(started.content) as { jobId: string }
  const done = await delegateAwait.handler({ jobId, timeoutSeconds: 5 }, ctx())
  expect(JSON.parse(done.content)).toMatchObject({ success: true })
  return h.preload
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'rework-job-'))
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src/long.ts'), source(600))
  writeFileSync(join(dir, 'src/short.ts'), source(20))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))
beforeEach(() => {
  h.preload = []
  h.settings = { 'agents.delegator.enabled': true, 'agents.delegator.postWriteChecks': false }
})

describe('a rework job', () => {
  const rework = {
    prompt: 'Fix this:\nsrc/long.ts(300,5): error TS2322\nsrc/short.ts:4:1',
    reworkOf: 'dlg-1',
    needs: ['write'],
    files: ['src/long.ts']
  }

  it('gets the lines around the error, not the long file it listed', async () => {
    const [long, short, ...rest] = await runJob(rework)
    expect(rest).toEqual([])
    expect(long.label).toMatch(/^src\/long\.ts \(lines 270-330 of 600;/)
    expect(long.content.split('\n')).toHaveLength(61)
    expect(long.content).toContain('300| line 300')
    expect(short).toEqual({ label: 'src/short.ts', content: source(20) })
  })

  it('shows the same windows in the plan', async () => {
    const reply = await delegatePlan.handler({ model: 'claude:haiku', ...rework } as never, ctx())
    const { plan } = JSON.parse(reply.content)
    expect(plan.reworkFiles).toMatchObject([
      { path: 'src/long.ts', lines: [300], totalLines: 600, ranges: [[270, 330]] },
      { path: 'src/short.ts', lines: [4], totalLines: 20 }
    ])
  })

  it('is the only kind that reads the prompt for files', async () => {
    const docs = await runJob({ ...rework, reworkOf: undefined, jobKind: 'patch' })
    expect(docs).toEqual([{ label: 'src/long.ts', content: source(600) }])
  })

  it('keeps the listed files when steering is off', async () => {
    h.settings['agents.delegator.steering.enabled'] = false
    expect(await runJob(rework)).toEqual([{ label: 'src/long.ts', content: source(600) }])
  })
})
