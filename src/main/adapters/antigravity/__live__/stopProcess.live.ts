// Live probe (WS21-37, F3): can Kleron end a backgrounded command's process?
// Stop's two calls (CancelCascadeInvocation, ForceStopCascadeTree) leave it
// running (E4, F1). The schema offers three more: CancelCascadeSteps on the
// task's own step, and ListTerminals / CloseTerminal, whose TerminalInfo
// carries a pid. Each is tried in turn, checking the process after each.
import { execFileSync } from 'child_process'
import { describe, it, expect } from 'vitest'
import {
  createProbeStack,
  makeScratchWorkspace,
  runTurn,
  withCascade,
  writeResult,
  PROBE_MODEL
} from './harness'
import type { CascadeStep } from '../AntigravityCascadeClient'
import { endBackgroundCommand } from '../endBackgroundCommand'

const isWin = process.platform === 'win32'
const slowCmd = isWin ? 'ping -n 60 127.0.0.1' : 'sleep 60'

function processAlive(): boolean {
  try {
    const out = isWin
      ? execFileSync('tasklist', ['/FI', 'IMAGENAME eq PING.EXE'], { encoding: 'utf-8' })
      : execFileSync('pgrep', ['-f', 'sleep 60'], { encoding: 'utf-8' })
    return isWin ? out.toUpperCase().includes('PING.EXE') : out.trim().length > 0
  } catch {
    return false
  }
}

function pidAlive(pid: number): boolean {
  try {
    const out = isWin
      ? execFileSync('tasklist', ['/FI', `PID eq ${pid}`], { encoding: 'utf-8' })
      : execFileSync('ps', ['-p', String(pid)], { encoding: 'utf-8' })
    return out.includes(String(pid))
  } catch {
    return false
  }
}

function cleanup(): void {
  try {
    if (isWin) execFileSync('taskkill', ['/F', '/IM', 'PING.EXE'], { stdio: 'ignore' })
    else execFileSync('pkill', ['-f', 'sleep 60'], { stdio: 'ignore' })
  } catch {
    /* nothing left */
  }
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Terminal = { terminalId?: string; pid?: number; title?: string; conversationId?: string }

describe('F3: ending a backgrounded command', () => {
  it('tries CancelCascadeSteps, then CloseTerminal, on a background ping', async () => {
    const ws = await makeScratchWorkspace('f3')
    const stack = createProbeStack({ allowCommands: [slowCmd] })
    const record: Record<string, unknown> = { command: slowCmd }
    try {
      await withCascade(stack.client, ws.dir, PROBE_MODEL, async (cascadeId) => {
        const events = await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: `Run exactly this command as a background command without waiting for it to finish: ${slowCmd}. Then immediately reply "launched".`,
          interactionMode: 'ask',
          maxGeneratorInvocations: 8,
          timeoutMs: 120_000
        })
        const started = events.find((e) => e.event.type === 'background_task_started')
        const taskId =
          started?.event.type === 'background_task_started' ? started.event.taskId : null
        const stepIndex = taskId ? Number(taskId.split('/task-')[1]) : NaN
        record.taskId = taskId
        record.stepIndex = stepIndex
        record.aliveAfterLaunch = processAlive()

        const call = async (method: string, body: unknown): Promise<unknown> => {
          try {
            return await stack.server.callRpc(method, body, 15_000)
          } catch (err) {
            return { error: String(err).slice(0, 300) }
          }
        }
        const stepStatus = async (): Promise<string | undefined> => {
          const res = await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
          return ((res?.steps ?? []) as CascadeStep[])[stepIndex]?.status
        }

        const listed = (await call('ListTerminals', { conversationId: cascadeId })) as {
          terminals?: Terminal[]
        }
        const terminals = listed?.terminals ?? []
        record.listTerminals = listed
        record.terminalPidsAlive = terminals.map((t) => ({
          terminalId: t.terminalId,
          pid: t.pid,
          alive: typeof t.pid === 'number' ? pidAlive(t.pid) : null
        }))

        if (Number.isFinite(stepIndex)) {
          record.cancelSteps = await call('CancelCascadeSteps', {
            cascadeId,
            stepIndices: [stepIndex]
          })
          await wait(5_000)
          record.aliveAfterCancelSteps = processAlive()
          record.stepStatusAfterCancelSteps = await stepStatus()
        }

        if (processAlive()) {
          const closes: unknown[] = []
          for (const t of terminals) {
            if (!t.terminalId) continue
            closes.push({
              terminalId: t.terminalId,
              result: await call('CloseTerminal', { terminalId: t.terminalId, force: true })
            })
          }
          record.closeTerminal = closes
          await wait(5_000)
          record.aliveAfterCloseTerminal = processAlive()
          record.stepStatusAfterCloseTerminal = await stepStatus()
        }
      })
    } finally {
      record.aliveBeforeCleanup = processAlive()
      cleanup()
      await ws.cleanup()
    }
    const file = await writeResult('live', 'F3', record)
    expect(file).toBeTruthy()
  }, 300_000)

  // WS21-37 as built: the command line from taskDetails, the language server's
  // pid from discovery, and the process-tree walk that Stop uses.
  it('F3b: endBackgroundCommand ends it through the language server process tree', async () => {
    const ws = await makeScratchWorkspace('f3b')
    const stack = createProbeStack({ allowCommands: [slowCmd] })
    const record: Record<string, unknown> = { command: slowCmd }
    try {
      await withCascade(stack.client, ws.dir, PROBE_MODEL, async (cascadeId) => {
        const launchedAt = Date.now()
        const events = await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: `Run exactly this command as a background command without waiting for it to finish: ${slowCmd}. Then immediately reply "launched".`,
          interactionMode: 'ask',
          maxGeneratorInvocations: 8,
          timeoutMs: 120_000
        })
        const started = events.find((e) => e.event.type === 'background_task_started')
        const event = started?.event.type === 'background_task_started' ? started.event : null
        record.taskId = event?.taskId ?? null
        record.commandLine = event?.commandLine ?? null
        record.serverPid = stack.server.currentEndpoint()?.pid ?? null
        record.aliveAfterLaunch = processAlive()

        const result = await endBackgroundCommand(
          stack.server.currentEndpoint()?.pid ?? 0,
          event?.commandLine ?? '',
          launchedAt
        )
        record.result = result
        await wait(3_000)
        record.aliveAfterEnd = processAlive()
      })
    } finally {
      record.aliveBeforeCleanup = processAlive()
      cleanup()
      await ws.cleanup()
    }
    await writeResult('live', 'F3b', record)
    expect(record.aliveAfterLaunch).toBe(true)
    expect(record.aliveAfterEnd).toBe(false)
  }, 300_000)
})
