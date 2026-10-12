// Live schema RPC probes (WS21-24, section E of the harness battery).
// Exercises language server RPCs discovered in published schemas (Connect streaming,
// idle state inspection, server configuration, turn diffs).
// Spends real Antigravity model quota; only runs with explicit probe invocation.
// Probe results are written to docs/plans/cascade-probe-results/.
import type { ClientRequest } from 'http'
import * as https from 'https'
import * as path from 'path'
import { readFile } from 'fs/promises'
import { describe, it, expect } from 'vitest'
import { AntigravityServerManager } from '../AntigravityServerManager'
import { AntigravityCascadeClient } from '../AntigravityCascadeClient'
import {
  buildEditSnapshotsFromCodeActionStep,
  type CascadeCodeActionStep
} from '../cascadeEditSnapshots'
import {
  makeScratchWorkspace,
  createProbeStack,
  runTurn,
  withCascade,
  writeResult,
  PROBE_MODEL
} from './harness'

const TARGET_FRAME_KEYS = [
  'fullyIdle',
  'status',
  'stepsUpdate',
  'waitingSteps',
  'backgroundTasksUpdate'
]
const TARGET_STATUS_KEYS = new Set(['status', 'runStatus', 'fullyIdle', 'cascadeRunStatus'])

function findTargetKeys(val: unknown): string[] {
  const seen = new Set<string>()
  const walk = (v: unknown): void => {
    if (!v || typeof v !== 'object') return
    if (Array.isArray(v)) for (const item of v) walk(item)
    else
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
        if (TARGET_FRAME_KEYS.includes(k)) seen.add(k)
        walk(child)
      }
  }
  walk(val)
  return Array.from(seen).sort()
}

function scanKeys(
  obj: unknown,
  recordTargets = false,
  maxKeys = 200
): { keys: string[]; targetValues: Record<string, unknown> } {
  const keys = new Set<string>()
  const targetValues: Record<string, unknown> = {}
  const walk = (val: unknown, path = ''): void => {
    if (!val || typeof val !== 'object') return
    if (Array.isArray(val))
      for (let i = 0; i < Math.min(val.length, 10); i++) walk(val[i], `${path}[${i}]`)
    else
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (keys.size < maxKeys) keys.add(k)
        const p = path ? `${path}.${k}` : k
        if (recordTargets && TARGET_STATUS_KEYS.has(k)) {
          targetValues[p] =
            typeof v === 'object' && v !== null ? JSON.stringify(v).slice(0, 100) : v
        }
        walk(v, p)
      }
  }
  walk(obj)
  return { keys: Array.from(keys), targetValues }
}

function sanitizePath(val: unknown): unknown {
  if (typeof val === 'string') return /^([a-zA-Z]:[\\/]|file:\/\/\/|\/)/.test(val) ? '<path>' : val
  if (Array.isArray(val)) return val.map(sanitizePath)
  if (val && typeof val === 'object') {
    return Object.fromEntries(Object.entries(val).map(([k, v]) => [k, sanitizePath(v)]))
  }
  return val
}

describe('schema RPC probes (WS21-24)', () => {
  it('E1 StreamAgentStateUpdates over Connect streaming', async () => {
    let resultFile = ''
    const data: Record<string, unknown> = {}
    let scratch: { dir: string; cleanup(): Promise<void> } | undefined
    try {
      const stack = createProbeStack()
      const client: AntigravityCascadeClient = stack.client
      const endpoint = await stack.server.ensureRunning()
      scratch = await makeScratchWorkspace('schema-e1')

      await withCascade(client, scratch.dir, PROBE_MODEL, async (cascadeId) => {
        const jsonStr = JSON.stringify({ conversationId: cascadeId, subscriberId: 'kleron-probe' })
        const jsonBuf = Buffer.from(jsonStr, 'utf-8')
        const envBuf = Buffer.alloc(5 + jsonBuf.length)
        envBuf.writeUInt8(0x00, 0)
        envBuf.writeUInt32BE(jsonBuf.length, 1)
        jsonBuf.copy(envBuf, 5)

        const configs = [
          {
            name: 'connect+json',
            headers: {
              'Content-Type': 'application/connect+json',
              'Connect-Protocol-Version': '1',
              'x-codeium-csrf-token': endpoint.csrf
            },
            body: envBuf
          },
          {
            name: 'application/json',
            headers: { 'Content-Type': 'application/json', 'x-codeium-csrf-token': endpoint.csrf },
            body: jsonBuf
          },
          {
            name: 'grpc-web+json',
            headers: {
              'Content-Type': 'application/grpc-web+json',
              'x-codeium-csrf-token': endpoint.csrf
            },
            body: envBuf
          }
        ]

        const attempts: Array<{
          encoding: string
          status?: number
          contentType?: string
          frames: Array<{
            flag: number
            length: number
            topLevelKeys?: string[]
            nestedTargetKeys?: string[]
          }>
          error?: string
        }> = []

        for (const cfg of configs) {
          const attempt: (typeof attempts)[number] = { encoding: cfg.name, frames: [] }
          let req: ClientRequest | undefined
          try {
            await new Promise<void>((resolve) => {
              let settled = false
              const finish = (): void => {
                if (!settled) {
                  settled = true
                  clearTimeout(timer)
                  resolve()
                }
              }
              const timer = setTimeout(finish, 20_000)

              req = https.request(
                {
                  hostname: '127.0.0.1',
                  port: endpoint.httpsPort,
                  path: '/exa.language_server_pb.LanguageServerService/StreamAgentStateUpdates',
                  method: 'POST',
                  rejectUnauthorized: false,
                  headers: { ...cfg.headers, 'Content-Length': cfg.body.length }
                },
                async (res) => {
                  attempt.status = res.statusCode
                  attempt.contentType = res.headers['content-type']
                  if (res.statusCode !== 200) {
                    res.resume()
                    finish()
                    return
                  }

                  let buf = Buffer.alloc(0)
                  if (cfg.name === 'application/json') {
                    // Unframed: record the body as text rather than misreading it as envelopes.
                    res.on('data', (chunk: Buffer) => {
                      buf = Buffer.concat([buf, chunk])
                    })
                    res.on('end', () => {
                      attempt.error = `unframed body: ${buf.toString('utf-8').slice(0, 300)}`
                      finish()
                    })
                    return
                  }
                  const parseFrames = (): void => {
                    while (attempt.frames.length < 8 && buf.length >= 5) {
                      const flag = buf.readUInt8(0),
                        len = buf.readUInt32BE(1)
                      if (buf.length < 5 + len) break
                      const payload = buf.subarray(5, 5 + len)
                      buf = buf.subarray(5 + len)
                      const frame: (typeof attempt.frames)[number] = { flag, length: len }
                      try {
                        const parsed = JSON.parse(payload.toString('utf-8'))
                        if (parsed && typeof parsed === 'object') {
                          if (!Array.isArray(parsed))
                            frame.topLevelKeys = Object.keys(parsed).sort()
                          const seen = findTargetKeys(parsed)
                          if (seen.length > 0) frame.nestedTargetKeys = seen
                        }
                      } catch {
                        /* not JSON: keep the flag and length only */
                      }
                      attempt.frames.push(frame)
                    }
                  }

                  res.on('data', (chunk: Buffer) => {
                    buf = Buffer.concat([buf, chunk])
                    parseFrames()
                    if (attempt.frames.length >= 8) finish()
                  })
                  res.on('end', finish)
                  res.on('error', (err) => {
                    attempt.error = err.message
                    finish()
                  })

                  try {
                    await runTurn(stack.protocol, {
                      cascadeId,
                      modelKeyOrEnum: PROBE_MODEL,
                      userMessage: 'Reply with the single word ok.'
                    })
                    await new Promise((r) => setTimeout(r, 2000))
                  } catch {
                    /* a failed turn still leaves the stream frames to record */
                  }
                  finish()
                }
              )

              req.on('error', (err) => {
                attempt.error = err.message
                finish()
              })
              req.write(cfg.body)
              req.end()
            })
          } catch (err) {
            attempt.error = err instanceof Error ? err.message : String(err)
          } finally {
            req?.destroy()
          }

          attempts.push(attempt)
          if (attempt.status === 200 && attempt.frames.length > 0) break
        }

        data.attempts = attempts
      })
    } catch (err) {
      data.error = err instanceof Error ? err.message : String(err)
    } finally {
      if (scratch) await scratch.cleanup().catch(() => undefined)
      resultFile = await writeResult('schema-rpcs', 'E1', data)
    }
    expect(resultFile).toBeTruthy()
  }, 180_000)

  it('E2 idle state from unary RPCs', async () => {
    let resultFile = ''
    const data: Record<string, unknown> = {}
    let scratch: { dir: string; cleanup(): Promise<void> } | undefined
    try {
      const stack = createProbeStack()
      await stack.server.ensureRunning()
      scratch = await makeScratchWorkspace('schema-e2')

      await withCascade(stack.client, scratch.dir, PROBE_MODEL, async (cascadeId) => {
        await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: 'Reply with the single word ok.'
        })

        const calls = [
          { name: 'GetConversationMetadata', body: { conversationId: cascadeId } },
          { name: 'GetAllCascadeTrajectories', body: {} },
          { name: 'GetCascadeTrajectory', body: { cascadeId } }
        ]

        const rpcResults: Record<string, unknown> = {}
        for (const call of calls) {
          try {
            const res = await stack.server.callRpc<Record<string, unknown>>(
              call.name,
              call.body,
              15_000
            )
            rpcResults[call.name] = scanKeys(res, true)
          } catch (err) {
            rpcResults[call.name] = { error: err instanceof Error ? err.message : String(err) }
          }
        }
        data.calls = rpcResults
      })
    } catch (err) {
      data.error = err instanceof Error ? err.message : String(err)
    } finally {
      if (scratch) await scratch.cleanup().catch(() => undefined)
      resultFile = await writeResult('schema-rpcs', 'E2', data)
    }
    expect(resultFile).toBeTruthy()
  }, 180_000)

  it('E5 GetServerConfiguration', async () => {
    let resultFile = ''
    const data: Record<string, unknown> = {}
    try {
      const server = AntigravityServerManager.shared()
      const endpoint = await server.ensureRunning()
      data.owned = endpoint.owned

      try {
        const res = await server.callRpc<Record<string, unknown>>(
          'GetServerConfiguration',
          {},
          15_000
        )
        data.topLevelKeys = Object.keys(res ?? {}).sort()
        // [LIVE 2026-10-02] the fields sit inside a `config` wrapper.
        const config = (res?.config ?? {}) as Record<string, unknown>
        data.configKeys = Object.keys(config).sort()
        const targetFields = [
          'standalone',
          'antigravityHub',
          'maxNumTrackedWorkspaces',
          'workspaceId'
        ]
        const values: Record<string, unknown> = {}
        for (const k of targetFields) {
          const raw = config[k]
          if (raw !== undefined) values[k] = sanitizePath(raw)
        }
        data.values = values
      } catch (err) {
        data.error = err instanceof Error ? err.message : String(err)
      }
    } catch (err) {
      data.error = err instanceof Error ? err.message : String(err)
    } finally {
      resultFile = await writeResult('schema-rpcs', 'E5', data)
    }
    expect(resultFile).toBeTruthy()
  }, 180_000)

  it('E7 GetTurnDiff and GetRevertPreview', async () => {
    let resultFile = ''
    const data: Record<string, unknown> = {}
    let scratch: { dir: string; cleanup(): Promise<void> } | undefined
    try {
      const stack = createProbeStack()
      await stack.server.ensureRunning()
      scratch = await makeScratchWorkspace('schema-e7')

      await withCascade(stack.client, scratch.dir, PROBE_MODEL, async (cascadeId) => {
        await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage:
            'Create a file named probe.txt containing the text hello, using your file writing tool.',
          interactionMode: 'auto-allow'
        })

        const stepsRes = await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
        const steps = stepsRes?.steps ?? []
        const lastIndex = Math.max(0, steps.length - 1)
        data.lastStepIndex = lastIndex

        try {
          const turnDiffRes = await stack.server.callRpc<Record<string, unknown>>(
            'GetTurnDiff',
            { conversationId: cascadeId, stepIndex: lastIndex },
            15_000
          )
          const fd = turnDiffRes?.fileDiffs
          const fileDiffsCount = Array.isArray(fd)
            ? fd.length
            : fd && typeof fd === 'object'
              ? Object.keys(fd).length
              : undefined
          data.getTurnDiff = { keys: scanKeys(turnDiffRes).keys, fileDiffsCount }
        } catch (err) {
          data.getTurnDiff = { error: err instanceof Error ? err.message : String(err) }
        }

        try {
          const revertPreviewRes = await stack.server.callRpc<Record<string, unknown>>(
            'GetRevertPreview',
            { cascadeId, stepIndex: 0 },
            15_000
          )
          data.getRevertPreview = { keys: scanKeys(revertPreviewRes).keys }
        } catch (err) {
          data.getRevertPreview = { error: err instanceof Error ? err.message : String(err) }
        }
      })
    } catch (err) {
      data.error = err instanceof Error ? err.message : String(err)
    } finally {
      if (scratch) await scratch.cleanup().catch(() => undefined)
      resultFile = await writeResult('schema-rpcs', 'E7', data)
    }
    expect(resultFile).toBeTruthy()
  }, 180_000)

  // WS21-36. Three questions E7 left open: does `GetTurnDiff` say the same
  // thing as the edit snapshots Kleron builds from `codeAction` steps; what
  // does it return for a turn with no edits and for an index past the end;
  // and does `RevertToCascadeStep` undo files only, or the trajectory too.
  // The revert runs inside the scratch workspace and nowhere else.
  it('E7b GetTurnDiff vs edit snapshots, and what RevertToCascadeStep undoes', async () => {
    let resultFile = ''
    const data: Record<string, unknown> = {}
    let scratch: { dir: string; cleanup(): Promise<void> } | undefined

    const fileState = async (dir: string): Promise<Record<string, string | null>> => {
      const out: Record<string, string | null> = {}
      for (const name of ['probe.txt', 'notes.txt']) {
        out[name] = await readFile(path.join(dir, name), 'utf-8').catch(() => null)
      }
      return out
    }
    const summariseTurnDiff = (res: Record<string, unknown> | undefined): unknown => {
      const fd = res?.fileDiffs
      const entries: Array<[string, unknown]> = Array.isArray(fd)
        ? fd.map((v, i) => [String(i), v])
        : fd && typeof fd === 'object'
          ? Object.entries(fd as Record<string, unknown>)
          : []
      return {
        keys: scanKeys(res).keys,
        totalAdditions: res?.totalAdditions,
        turnEndIndexExclusive: res?.turnEndIndexExclusive,
        fileDiffs: entries.map(([k, v]) => {
          const d = (v ?? {}) as Record<string, unknown>
          return {
            key: sanitizePath(k),
            keys: Object.keys(d),
            additions: d.additions,
            deletions: d.deletions,
            originalContents: d.originalContents,
            modifiedContents: d.modifiedContents
          }
        })
      }
    }
    const call = async (method: string, body: Record<string, unknown>): Promise<unknown> => {
      try {
        const res = await stack.server.callRpc<Record<string, unknown>>(method, body, 15_000)
        return { ok: true, res }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }

    const stack = createProbeStack()
    try {
      await stack.server.ensureRunning()
      scratch = await makeScratchWorkspace('schema-e7b')
      const dir = scratch.dir

      await withCascade(stack.client, dir, PROBE_MODEL, async (cascadeId) => {
        // Turn 1: one create and one modify, so both snapshot shapes appear.
        await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage:
            'Using your file writing tools only: create probe.txt containing exactly the text hello, ' +
            'then replace the entire content of notes.txt with the text edited. Make no other changes and do not run commands.',
          interactionMode: 'auto-allow'
        })
        const steps1 = ((await stack.client.getCascadeTrajectorySteps(cascadeId, 0))?.steps ??
          []) as CascadeCodeActionStep[]
        const turn1Last = Math.max(0, steps1.length - 1)
        data.turn1 = { stepCount: steps1.length, types: steps1.map((s) => s.type) }
        data.filesAfterTurn1 = await fileState(dir)

        // Kleron's own view of the same turn.
        const snapshots = steps1
          .map((s) => buildEditSnapshotsFromCodeActionStep(s))
          .filter((s): s is NonNullable<typeof s> => s !== null)
        data.snapshots = snapshots.map((s) => ({
          path: sanitizePath(s.path),
          file: path.basename(s.path),
          beforeContent: s.beforeContent,
          afterContent: s.afterContent
        }))

        // The server's view, asked two ways: at the turn's USER_INPUT and at its last step.
        const atInput = (await call('GetTurnDiff', {
          conversationId: cascadeId,
          stepIndex: 0
        })) as {
          ok: boolean
          res?: Record<string, unknown>
          error?: string
        }
        const atLast = (await call('GetTurnDiff', {
          conversationId: cascadeId,
          stepIndex: turn1Last
        })) as { ok: boolean; res?: Record<string, unknown>; error?: string }
        data.turnDiffAtUserInput = atInput.ok ? summariseTurnDiff(atInput.res) : atInput
        data.turnDiffAtLastStep = atLast.ok ? summariseTurnDiff(atLast.res) : atLast

        // Field-by-field comparison against the snapshots, by file name.
        const serverDiff = (atLast.ok ? atLast.res : atInput.res) ?? {}
        const fd = serverDiff.fileDiffs
        const serverFiles: Array<{ file: string; original?: unknown; modified?: unknown }> = (
          Array.isArray(fd)
            ? fd.map((v) => ['', v] as [string, unknown])
            : Object.entries((fd ?? {}) as Record<string, unknown>)
        ).map(([k, v]) => {
          const d = (v ?? {}) as Record<string, unknown>
          const uri = typeof d.absoluteUri === 'string' ? d.absoluteUri : k
          return {
            file: path.basename(uri),
            original: d.originalContents,
            modified: d.modifiedContents
          }
        })
        data.comparison = snapshots.map((s) => {
          const file = path.basename(s.path)
          const server = serverFiles.find((f) => f.file === file)
          return {
            file,
            serverHasFile: server !== undefined,
            afterMatchesModified: server ? server.modified === s.afterContent : null,
            beforeMatchesOriginal: server
              ? (server.original ?? null) === (s.beforeContent ?? null) ||
                (s.beforeContent === null && (server.original === '' || server.original == null))
              : null
          }
        })
        data.serverFilesNotInSnapshots = serverFiles
          .filter((f) => !snapshots.some((s) => path.basename(s.path) === f.file))
          .map((f) => f.file)

        // Turn 2: no edits. What does GetTurnDiff say for it?
        const turn2Start = steps1.length
        await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: 'Reply with the single word ok. Do not use any tools.',
          interactionMode: 'auto-allow'
        })
        const steps2 = (await stack.client.getCascadeTrajectorySteps(cascadeId, 0))?.steps ?? []
        const noEdits = (await call('GetTurnDiff', {
          conversationId: cascadeId,
          stepIndex: turn2Start
        })) as { ok: boolean; res?: Record<string, unknown>; error?: string }
        data.turnDiffNoEdits = noEdits.ok ? summariseTurnDiff(noEdits.res) : noEdits
        data.turnDiffPastEnd = await call('GetTurnDiff', {
          conversationId: cascadeId,
          stepIndex: 9_999
        })

        // Preview, then the real revert, to step 0 (before any edit).
        const preview = (await call('GetRevertPreview', { cascadeId, stepIndex: 0 })) as {
          ok: boolean
          res?: Record<string, unknown>
          error?: string
        }
        data.revertPreview = preview.ok
          ? { keys: scanKeys(preview.res).keys, body: sanitizePath(preview.res) }
          : preview
        data.filesBeforeRevert = await fileState(dir)
        data.trajectoryBeforeRevert = steps2.length

        // Both request shapes are tried and both outcomes kept: the schema
        // names the field one way, PROTOCOL.md's E7 note the other.
        // `RevertToCascadeStepRequest` (published language_server.proto:1375)
        // is {cascade_id, step_index, metadata, experiment_config,
        // override_config: CascadeConfig}. The bare call answers "plan model
        // not specified", so the third shape supplies the planner model the
        // same way SendUserCascadeMessage does.
        const modelEnum = await stack.server.resolveModelEnum(PROBE_MODEL)
        const revertBare = await call('RevertToCascadeStep', { cascadeId, stepIndex: 0 })
        const revertByConversationId = await call('RevertToCascadeStep', {
          conversationId: cascadeId,
          stepIndex: 0
        })
        const revertWithModel = await call('RevertToCascadeStep', {
          cascadeId,
          stepIndex: 0,
          overrideConfig: { plannerConfig: { requestedModel: { model: modelEnum } } }
        })
        data.revert = sanitizePath({
          bare: revertBare,
          byConversationId: revertByConversationId,
          withOverrideConfigModel: revertWithModel
        })

        // What changed: files, and the trajectory's length and tail.
        await new Promise((r) => setTimeout(r, 1_500))
        data.filesAfterRevert = await fileState(dir)
        const steps3 = (await stack.client.getCascadeTrajectorySteps(cascadeId, 0))?.steps ?? []
        data.trajectoryAfterRevert = {
          stepCount: steps3.length,
          tailTypes: steps3.slice(-4).map((s) => (s as { type?: string }).type),
          tailStatuses: steps3.slice(-4).map((s) => (s as { status?: string }).status)
        }

        // Does the cascade still take a turn afterwards?
        const after = await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: 'Reply with the single word ok. Do not use any tools.',
          interactionMode: 'auto-allow'
        })
        data.turnAfterRevert = {
          eventTypes: Array.from(new Set(after.map((e) => e.event.type))),
          text: after
            .filter((e) => e.event.type === 'text')
            .map((e) => (e.event as { content?: string }).content)
            .join('')
            .slice(0, 80)
        }
        const steps4 = (await stack.client.getCascadeTrajectorySteps(cascadeId, 0))?.steps ?? []
        data.trajectoryAfterNextTurn = steps4.length
      })
    } catch (err) {
      data.error = err instanceof Error ? err.message : String(err)
    } finally {
      if (scratch) await scratch.cleanup().catch(() => undefined)
      resultFile = await writeResult('schema-rpcs', 'E7b', data)
    }
    expect(resultFile).toBeTruthy()
  }, 300_000)

  // How a missing method differs from a real method given an unknown id,
  // which is what the contract check's "missing" classification rests on,
  // and the check itself run against the live server.
  it('E8 missing-method errors and the contract check', async () => {
    const data: Record<string, unknown> = {}
    const server = AntigravityServerManager.shared()
    const errorOf = async (method: string, body: unknown): Promise<string> => {
      try {
        await server.callRpc(method, body, 15_000)
        return 'resolved'
      } catch (err) {
        return err instanceof Error ? err.message : String(err)
      }
    }
    data.missingMethod = await errorOf('KleronNoSuchMethodProbe', {})
    data.unknownCascadeSteps = await errorOf('GetCascadeTrajectorySteps', {
      cascadeId: 'kleron-contract-probe',
      stepOffset: 0
    })
    try {
      data.contract = await new AntigravityCascadeClient(server).ensureContract()
    } catch (err) {
      data.contractError = err instanceof Error ? err.message : String(err)
    }
    const resultFile = await writeResult('schema-rpcs', 'E8', data)
    expect(resultFile).toBeTruthy()
  }, 120_000)
})
