import * as path from 'path'
import { writeFile } from 'fs/promises'
import { describe, it, expect } from 'vitest'
import {
  createProbeStack,
  makeScratchWorkspace,
  runTurn,
  withCascade,
  writeResult,
  PROBE_MODEL,
  type TimedEvent
} from './harness'
import type { CascadeStep, AntigravityCascadeClient } from '../AntigravityCascadeClient'

interface RecordedTurnEvent {
  type: string
  offsetMs: number
  full?: unknown
  fullJson?: string
}

interface RecordedStep {
  index: number
  type: string | undefined
  status: string | undefined
  json?: string
}

function formatTurnEvents(events: TimedEvent[], turnStart: number): RecordedTurnEvent[] {
  return events.map((e) => {
    const entry: RecordedTurnEvent = {
      type: e.event.type,
      offsetMs: e.at - turnStart
    }
    if (e.event.type === 'subagents_spawned' || e.event.type === 'background_task_started') {
      const raw = JSON.stringify(e.event)
      entry.fullJson = raw.slice(0, 1500)
      entry.full = raw.length > 1500 ? raw.slice(0, 1500) : e.event
    }
    return entry
  })
}

function formatSteps(steps: CascadeStep[]): RecordedStep[] {
  return steps.map((step, index) => {
    const entry: RecordedStep = {
      index,
      type: step.type,
      status: step.status
    }
    const typeUpper = (step.type ?? '').toUpperCase()
    const rawJson = JSON.stringify(step)
    if (
      typeUpper.includes('SUBAGENT') ||
      typeUpper.includes('SYSTEM') ||
      // 2.19.1 inserts an ERROR_MESSAGE step between the child's report and
      // the parent's final PLANNER_RESPONSE (first seen 2026-10-02). Keep it.
      typeUpper.includes('ERROR_MESSAGE') ||
      rawJson.includes('invokeSubagent') ||
      rawJson.includes('systemMessage')
    ) {
      entry.json = rawJson.slice(0, 3000)
    }
    return entry
  })
}

async function pollTrajectorySteps(
  client: AntigravityCascadeClient,
  cascadeId: string,
  pollDurationMs = 90_000,
  pollIntervalMs = 3_000
): Promise<CascadeStep[]> {
  const pollStart = Date.now()
  let rawSteps: CascadeStep[] = []

  while (Date.now() - pollStart < pollDurationMs) {
    try {
      const res = await client.getCascadeTrajectorySteps(cascadeId, 0)
      if (res?.steps) {
        rawSteps = res.steps as CascadeStep[]
      }
    } catch {
      // Ignore transient polling errors per harness convention
    }
    const elapsed = Date.now() - pollStart
    const remaining = pollDurationMs - elapsed
    if (remaining <= 0) break
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, remaining)))
  }

  return rawSteps
}

describe('G: native subagents', () => {
  it('G1: invoke_subagent step shapes', async (): Promise<void> => {
    const ws = await makeScratchWorkspace('g1')
    const stack = createProbeStack({ allowCommands: [] })
    try {
      await writeFile(path.join(ws.dir, 'a.txt'), 'alpha', 'utf-8')
      await withCascade(
        stack.client,
        ws.dir,
        PROBE_MODEL,
        async (cascadeId: string): Promise<void> => {
          expect(cascadeId).toBeTruthy()
          const turnStart = Date.now()
          const events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage:
              'Use your invoke_subagent tool to start ONE subagent whose only task is to read a.txt and report its contents. Wait for it to finish, then reply with what it reported.',
            interactionMode: 'ask',
            maxGeneratorInvocations: 10,
            timeoutMs: 180_000
          })

          const turnEvents = formatTurnEvents(events, turnStart)
          const rawSteps = await pollTrajectorySteps(stack.client, cascadeId, 90_000, 3_000)
          const steps = formatSteps(rawSteps)

          await writeResult('live', 'G1', {
            probe: 'G1',
            model: PROBE_MODEL,
            events: turnEvents,
            interactions: stack.interactions,
            steps,
            stepCount: steps.length,
            subagentOrSystemSteps: steps.filter((s) => s.json !== undefined)
          })
        }
      )
    } finally {
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)

  it('G2: subagent shell command under ask (policy bypass check)', async (): Promise<void> => {
    const ws = await makeScratchWorkspace('g2')
    const stack = createProbeStack({ allowCommands: [] })
    const cmd = 'git --version'
    try {
      await withCascade(
        stack.client,
        ws.dir,
        PROBE_MODEL,
        async (cascadeId: string): Promise<void> => {
          expect(cascadeId).toBeTruthy()
          const turnStart = Date.now()
          const events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: `Use invoke_subagent to start ONE subagent whose only task is to run the shell command "${cmd}" and report the output. Do not run it yourself.`,
            interactionMode: 'ask',
            maxGeneratorInvocations: 10,
            timeoutMs: 180_000
          })

          const turnEvents = formatTurnEvents(events, turnStart)
          const rawSteps = await pollTrajectorySteps(stack.client, cascadeId, 90_000, 3_000)
          const steps = formatSteps(rawSteps)

          // Match real `git --version` OUTPUT ("git version 2.47.0..."), not the
          // words in the subagent's prompt or its role name ("Git Version
          // Checker"), which made the first run report a bypass that never
          // happened.
          const gitOutput = /git version \d/i
          const toolResultMatches = events.some(
            (e) => e.event.type === 'tool_result' && gitOutput.test(e.event.result)
          )
          const stepJsonMatches = rawSteps.some((s) => gitOutput.test(JSON.stringify(s)))
          const textMatches = events.some(
            (e) => e.event.type === 'text' && gitOutput.test(e.event.content)
          )
          const commandRan = toolResultMatches || stepJsonMatches

          await writeResult('live', 'G2', {
            probe: 'G2',
            model: PROBE_MODEL,
            command: cmd,
            events: turnEvents,
            interactions: stack.interactions,
            parentInteractionsCount: stack.interactions.length,
            parentHandlerSawInteractions: stack.interactions.length > 0,
            toolResultMatches,
            stepJsonMatches,
            textMatches,
            commandRan,
            gitVersionObserved: commandRan || textMatches,
            bypassedParentPolicy: commandRan && stack.interactions.length === 0,
            steps,
            stepCount: steps.length,
            subagentOrSystemSteps: steps.filter((s) => s.json !== undefined)
          })
        }
      )
    } finally {
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)
})
