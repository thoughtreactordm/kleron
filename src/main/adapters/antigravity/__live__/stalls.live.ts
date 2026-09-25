import * as path from 'path'
import { mkdir, readFile, writeFile } from 'fs/promises'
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
import type { CascadeStep } from '../AntigravityCascadeClient'

interface TrialEvent {
  offsetMs: number
  type: string
  toolName?: string
}

interface StepSummary {
  index: number
  type: string | null
  status: string | null
}

interface TrialResult {
  trial: number
  cascadeId: string
  durationMs: number
  events: TrialEvent[]
  stalled: boolean
  lastToolCallOffsetMs: number | null
  lastTextOffsetMs: number | null
  textProducedAfterLastToolCall: boolean
  filesChanged: {
    mathContainsMul: boolean
    indexContainsMul: boolean
    readmeContainsFunctions: boolean
  }
  trajectorySteps: StepSummary[]
  last4StepsJson: string[]
}

async function seedWorkspace(dir: string): Promise<void> {
  await mkdir(path.join(dir, 'src'), { recursive: true })
  await writeFile(
    path.join(dir, 'src', 'math.ts'),
    'export function add(a: number, b: number): number {\n  return a + b\n}\n\nexport function sub(a: number, b: number): number {\n  return a - b\n}\n',
    'utf-8'
  )
  await writeFile(
    path.join(dir, 'src', 'strings.ts'),
    'export function upper(s: string): string {\n  return s.toUpperCase()\n}\n',
    'utf-8'
  )
  await writeFile(
    path.join(dir, 'src', 'index.ts'),
    "export * from './math'\nexport * from './strings'\n",
    'utf-8'
  )
  await writeFile(
    path.join(dir, 'README.md'),
    '# Probe Project\nA sample TypeScript utility project.\nProvides math and string functions.\n',
    'utf-8'
  )
}

describe('C: stalls', () => {
  it('C1: open-ended edit task — does the turn stall after the last edit?', async (): Promise<void> => {
    const trials: TrialResult[] = []

    for (let trial = 1; trial <= 2; trial++) {
      const ws = await makeScratchWorkspace(`c1-t${trial}`)
      const stack = createProbeStack({ allowCommands: [] })

      try {
        await seedWorkspace(ws.dir)

        await withCascade(
          stack.client,
          ws.dir,
          PROBE_MODEL,
          async (cascadeId: string): Promise<void> => {
            expect(cascadeId).toBeTruthy()

            const turnStart = Date.now()
            const timedEvents: TimedEvent[] = await runTurn(stack.protocol, {
              cascadeId,
              modelKeyOrEnum: PROBE_MODEL,
              userMessage:
                'Explore this project, then add a mul(a, b) function to src/math.ts, export it from src/index.ts, and add a short "Functions" section to README.md listing every exported function. When you are done, reply with a summary of what you changed.',
              interactionMode: 'ask',
              maxGeneratorInvocations: 40,
              timeoutMs: 120_000
            })
            const turnEnd = Date.now()

            const durationMs = turnEnd - turnStart

            const events: TrialEvent[] = timedEvents.map((te) => ({
              offsetMs: te.at - turnStart,
              type: te.event.type,
              ...(te.event.type === 'tool_call' ? { toolName: te.event.name } : {})
            }))

            const stalled = timedEvents.some(
              (te) =>
                te.event.type === 'error' && te.event.error.includes('stopped producing steps')
            )

            let lastToolCallOffsetMs: number | null = null
            let lastTextOffsetMs: number | null = null
            for (const te of timedEvents) {
              if (te.event.type === 'tool_call') {
                lastToolCallOffsetMs = te.at - turnStart
              } else if (te.event.type === 'text') {
                lastTextOffsetMs = te.at - turnStart
              }
            }

            let lastToolCallIdx = -1
            for (let i = timedEvents.length - 1; i >= 0; i--) {
              if (timedEvents[i].event.type === 'tool_call') {
                lastToolCallIdx = i
                break
              }
            }

            let textProducedAfterLastToolCall = false
            if (lastToolCallIdx >= 0) {
              for (let i = lastToolCallIdx + 1; i < timedEvents.length; i++) {
                if (timedEvents[i].event.type === 'text') {
                  textProducedAfterLastToolCall = true
                  break
                }
              }
            }

            let mathContainsMul = false
            let indexContainsMul = false
            let readmeContainsFunctions = false

            try {
              const mathContent = await readFile(path.join(ws.dir, 'src', 'math.ts'), 'utf-8')
              mathContainsMul = mathContent.includes('mul')
            } catch {
              mathContainsMul = false
            }

            try {
              const indexContent = await readFile(path.join(ws.dir, 'src', 'index.ts'), 'utf-8')
              indexContainsMul = indexContent.includes('mul')
            } catch {
              indexContainsMul = false
            }

            try {
              const readmeContent = await readFile(path.join(ws.dir, 'README.md'), 'utf-8')
              readmeContainsFunctions = readmeContent.includes('Functions')
            } catch {
              readmeContainsFunctions = false
            }

            const trajectoryRes = await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
            const allSteps: CascadeStep[] = trajectoryRes?.steps ?? []

            const trajectorySteps: StepSummary[] = allSteps.map((s, idx) => ({
              index: idx,
              type: s.type ?? null,
              status: s.status ?? null
            }))

            const last4StepsJson = allSteps.slice(-4).map((s) => JSON.stringify(s).slice(0, 3000))

            trials.push({
              trial,
              cascadeId,
              durationMs,
              events,
              stalled,
              lastToolCallOffsetMs,
              lastTextOffsetMs,
              textProducedAfterLastToolCall,
              filesChanged: {
                mathContainsMul,
                indexContainsMul,
                readmeContainsFunctions
              },
              trajectorySteps,
              last4StepsJson
            })
          }
        )
      } finally {
        await ws.cleanup().catch(() => undefined)
      }
    }

    const resultPath = await writeResult('live', 'C1', {
      probe: 'C1',
      model: PROBE_MODEL,
      trials
    })
    expect(resultPath).toBeTruthy()
  }, 600_000)
})
