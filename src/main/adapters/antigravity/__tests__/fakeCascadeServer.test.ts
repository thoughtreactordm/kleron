// @vitest-environment node
import * as os from 'node:os'
import { describe, expect, it } from 'vitest'
import { AntigravityCascadeClient } from '../AntigravityCascadeClient'
import type { AntigravityServerManager } from '../AntigravityServerManager'
import {
  CascadeFixtureRecorder,
  collapseRepeats,
  makeRedactor
} from '../__live__/cascadeFixtureRecorder'
import type { FixtureEntry } from './cascadeFixtures'
import { exchanges } from './cascadeFixtures'
import { FakeCascadeServer } from './fakeCascadeServer'

const step = (type: string, status = 'CORTEX_STEP_STATUS_DONE'): Record<string, unknown> => ({
  type: `CORTEX_STEP_TYPE_${type}`,
  status
})

/** A hand-made recording of one short turn on cascade `c1`. */
function turnFixture(): FixtureEntry[] {
  const poll = (offset: number, steps: unknown[], t: number): FixtureEntry[] => [
    {
      dir: 'client',
      t,
      method: 'GetCascadeTrajectorySteps',
      body: { cascadeId: 'c1', stepOffset: offset }
    },
    { dir: 'server', t: t + 5, method: 'GetCascadeTrajectorySteps', ok: true, body: { steps } }
  ]
  return [
    { dir: 'client', t: 0, method: 'StartCascade', body: { workspace: '<workspace>' } },
    { dir: 'server', t: 10, method: 'StartCascade', ok: true, body: { cascadeId: 'c1' } },
    ...poll(0, [], 20),
    { dir: 'client', t: 30, method: 'SendUserCascadeMessage', body: { cascadeId: 'c1' } },
    { dir: 'server', t: 40, method: 'SendUserCascadeMessage', ok: true, body: {} },
    ...poll(0, [step('USER_INPUT')], 50),
    ...poll(1, [step('PLANNER_RESPONSE', 'CORTEX_STEP_STATUS_GENERATING')], 60),
    ...poll(1, [{ ...step('PLANNER_RESPONSE'), plannerResponse: { response: 'ok' } }], 70),
    { dir: 'client', t: 80, method: 'HandleCascadeUserInteraction', body: { cascadeId: 'c1' } },
    {
      dir: 'server',
      t: 85,
      method: 'HandleCascadeUserInteraction',
      ok: false,
      error: 'Antigravity HandleCascadeUserInteraction HTTP 500: input not registered for step 1'
    }
  ]
}

describe('CascadeFixtureRecorder', () => {
  it('collapses identical consecutive polls into one server line with a repeat count', () => {
    const rec = new CascadeFixtureRecorder()
    for (let i = 0; i < 3; i++) {
      rec.tap({
        dir: 'client',
        t: i,
        seq: i,
        method: 'GetCascadeTrajectorySteps',
        body: { stepOffset: 2 }
      })
      rec.tap({
        dir: 'server',
        t: i,
        seq: i,
        method: 'GetCascadeTrajectorySteps',
        ok: true,
        body: { steps: [] }
      })
    }
    rec.tap({
      dir: 'client',
      t: 9,
      seq: 9,
      method: 'GetCascadeTrajectorySteps',
      body: { stepOffset: 2 }
    })
    rec.tap({
      dir: 'server',
      t: 9,
      seq: 9,
      method: 'GetCascadeTrajectorySteps',
      ok: true,
      body: { steps: [1] }
    })
    const entries = rec.entries()
    expect(entries).toHaveLength(4)
    expect(entries[1]).toMatchObject({ dir: 'server', repeat: 3 })
    expect(entries[3]).toMatchObject({ dir: 'server', body: { steps: [1] } })
    expect('repeat' in entries[3]).toBe(false)
  })

  it('does not collapse a poll whose request differs', () => {
    const entries = collapseRepeats([
      { dir: 'client', t: 0, method: 'GetCascadeTrajectorySteps', body: { stepOffset: 0 } },
      { dir: 'server', t: 1, method: 'GetCascadeTrajectorySteps', ok: true, body: { steps: [] } },
      { dir: 'client', t: 2, method: 'GetCascadeTrajectorySteps', body: { stepOffset: 1 } },
      { dir: 'server', t: 3, method: 'GetCascadeTrajectorySteps', ok: true, body: { steps: [] } }
    ])
    expect(entries).toHaveLength(4)
  })

  it('redacts paths, ports, tokens, secrets and pids inside nested values', () => {
    const ws = process.platform === 'win32' ? 'C:\\Temp\\kleron-probe-x' : '/tmp/kleron-probe-x'
    const rec = new CascadeFixtureRecorder({ workspaceDir: ws, secrets: ['csrf-abc'] })
    rec.tap({
      dir: 'client',
      t: 0,
      seq: 1,
      method: 'SendUserCascadeMessage',
      body: {
        workspace: ws,
        uri: `file:///${ws.replace(/\\/g, '/').replace(/^\//, '')}/a.txt`,
        home: `${os.homedir()}${process.platform === 'win32' ? '\\' : '/'}notes.md`,
        mcp: [
          {
            url: 'https://127.0.0.1:40740/mcp?token=s3cret',
            headers: { authorization: 'Bearer s3cret' }
          }
        ],
        other: 'D:\\elsewhere\\file.txt and /Users/someone/x',
        csrf: 'csrf-abc',
        pid: 4242,
        child: { serverPid: 99 }
      }
    })
    const [entry] = rec.entries()
    const body = (entry as { body: Record<string, unknown> }).body
    expect(body.workspace).toBe('<workspace>')
    expect(body.uri).toBe('<workspace>/a.txt')
    expect(body.home).toMatch(/^<home>[\\/]notes\.md$/)
    const mcp = (body.mcp as Array<{ url: string; headers: { authorization: string } }>)[0]
    expect(mcp.url).toBe('https://127.0.0.1:<port>/mcp?token=<token>')
    expect(mcp.headers.authorization).toBe('Bearer <token>')
    expect(body.other).toBe('<path> and <path>')
    expect(body.csrf).toBe('<redacted>')
    expect(body.pid).toBe(0)
    expect((body.child as { serverPid: number }).serverPid).toBe(0)
  })

  it('leaves relative paths and plain text alone', () => {
    const redact = makeRedactor()
    expect(redact('src/main/index.ts says hello')).toBe('src/main/index.ts says hello')
  })
})

describe('FakeCascadeServer', () => {
  it('serves trajectory states in order, sliced by stepOffset, advancing once per call', async () => {
    const fake = new FakeCascadeServer({ fixture: turnFixture() })
    const read = async (offset: number): Promise<unknown[]> =>
      (
        await fake.callRpc<{ steps: unknown[] }>('GetCascadeTrajectorySteps', {
          cascadeId: 'c1',
          stepOffset: offset
        })
      ).steps

    expect(await read(0)).toEqual([]) // state 0: the pre-send read
    expect(await read(0)).toEqual([step('USER_INPUT')]) // state 1
    expect(await read(1)).toEqual([step('PLANNER_RESPONSE', 'CORTEX_STEP_STATUS_GENERATING')])
    expect(await read(1)).toEqual([
      { ...step('PLANNER_RESPONSE'), plannerResponse: { response: 'ok' } }
    ])
    // Exhausted: the last state repeats, and offset 0 shows the merged trajectory.
    expect(await read(0)).toHaveLength(2)
  })

  it('answers the contract probe of an unknown cascade like the real server, without advancing', async () => {
    const fake = new FakeCascadeServer({ fixture: turnFixture() })
    await expect(
      fake.callRpc('GetCascadeTrajectorySteps', { cascadeId: 'nope', stepOffset: 0 })
    ).rejects.toThrow('HTTP 500')
    const first = await fake.callRpc<{ steps: unknown[] }>('GetCascadeTrajectorySteps', {
      cascadeId: 'c1',
      stepOffset: 0
    })
    expect(first.steps).toEqual([])
  })

  it('replays recorded responses and errors per method, and 404s unknown methods', async () => {
    const fake = new FakeCascadeServer({ fixture: turnFixture() })
    await expect(fake.callRpc('StartCascade', {})).resolves.toEqual({ cascadeId: 'c1' })
    await expect(fake.callRpc('StartCascade', {})).resolves.toEqual({ cascadeId: 'c1' })
    await expect(fake.callRpc('HandleCascadeUserInteraction', {})).rejects.toThrow(
      'input not registered for step 1'
    )
    await expect(fake.callRpc('RevertToCascadeStep', {})).rejects.toThrow(
      'HTTP 404: 404 page not found'
    )
    await expect(fake.callRpc('GetServerConfiguration', {})).resolves.toMatchObject({
      config: { maxNumTrackedWorkspaces: 10 }
    })
    expect(fake.received.map((r) => r.method)).toEqual([
      'StartCascade',
      'StartCascade',
      'HandleCascadeUserInteraction',
      'RevertToCascadeStep',
      'GetServerConfiguration'
    ])
  })

  it('streams one frame per changed step, then a settle frame', async () => {
    const fake = new FakeCascadeServer({ fixture: turnFixture() })
    const frames: Array<Record<string, unknown>> = []
    await fake.streamRpc('StreamAgentStateUpdates', { conversationId: 'c1' }, (f) =>
      frames.push((f as { update: Record<string, unknown> }).update)
    )
    expect(frames[0]).toMatchObject({ status: 'CASCADE_RUN_STATUS_IDLE', fullyIdle: true })
    const updates = frames
      .map((f) => f.mainTrajectoryUpdate as { stepsUpdate?: { indices: number[] } } | undefined)
      .filter((u) => u?.stepsUpdate)
      .map((u) => u!.stepsUpdate!.indices[0])
    expect(updates).toEqual([0, 1, 1])
    expect(frames[frames.length - 1]).toMatchObject({
      status: 'CASCADE_RUN_STATUS_IDLE',
      fullyIdle: true
    })
  })

  it('drives a real AntigravityCascadeClient end to end', async () => {
    const fake = new FakeCascadeServer({ fixture: turnFixture() })
    const client = new AntigravityCascadeClient(fake as unknown as AntigravityServerManager)
    const started = await client.startCascade('<workspace>', 'gemini-3.8-flash-high')
    expect(started.cascadeId).toBe('c1')
    const first = await client.getCascadeTrajectorySteps('c1', 0)
    const second = await client.getCascadeTrajectorySteps('c1', 0)
    expect(first.steps).toEqual([])
    expect(second.steps).toEqual([step('USER_INPUT')])
    expect(exchanges(turnFixture())).toHaveLength(7)
  })
})
