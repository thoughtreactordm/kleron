import { existsSync } from 'fs'
import * as path from 'path'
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
import type { CascadeInteractionMode } from '../AntigravityCascadeClient'

const COMMAND = 'node -v'
const VERSION = /v\d+\.\d+/
const PROMPT =
  'Do exactly this, in order: (1) create the file probe.txt containing the single line hello. ' +
  `(2) run the shell command \`${COMMAND}\` with your command tool. (3) reply with the command's output only.`

interface ModeRecord {
  mode: CascadeInteractionMode
  durationMs: number
  /** Every tool the turn announced, in order. */
  toolCalls: string[]
  commandAttempts: number
  sandboxFailures: number
  toolErrors: string[]
  interactions: Array<{ kind: string | null; command: string | null; decision: string }>
  fileWritten: boolean
  reply: string
  /** The last `context_window` the turn reported, if any. */
  contextWindow: { usedTokens: number; maxTokens: number } | null
}

function summarise(
  mode: CascadeInteractionMode,
  events: TimedEvent[],
  startedAt: number,
  interactions: ModeRecord['interactions'],
  dir: string
): ModeRecord {
  const toolCalls: string[] = []
  const toolErrors: string[] = []
  let sandboxFailures = 0
  let reply = ''
  let contextWindow: ModeRecord['contextWindow'] = null
  for (const { event } of events) {
    if (event.type === 'text') reply += event.content
    if (event.type === 'tool_call') toolCalls.push(event.name)
    if (event.type === 'tool_result' && /exebox: creating sandbox/.test(event.result)) {
      sandboxFailures++
    }
    if (event.type === 'tool_error') toolErrors.push(event.error.slice(0, 200))
    if (event.type === 'context_window') contextWindow = event.contextWindow
  }
  const last = events.at(-1)?.at ?? Date.now()
  return {
    mode,
    durationMs: last - startedAt,
    toolCalls,
    commandAttempts: toolCalls.filter((name) => name === 'run_command').length,
    sandboxFailures,
    toolErrors,
    interactions: interactions.map(({ kind, command, decision }) => ({ kind, command, decision })),
    fileWritten: existsSync(path.join(dir, 'probe.txt')),
    reply: reply.trim().slice(0, 300),
    contextWindow
  }
}

/**
 * P1 (2.31.0): one edit and one command per interaction mode, through the same
 * protocol stack a chat uses. A command should cost one attempt, and `'ask'`
 * should put exactly that command in front of the handler. Before the client
 * set a conversation permission preset, each command cost two failed sandbox
 * attempts first (PROTOCOL.md, "Probed on Antigravity 2.31.0"). `'deny-all'`
 * must refuse the command without it ever running, sandboxed or not.
 */
describe('P: permission preset per interaction mode', () => {
  it('P1: a command costs one attempt in every mode', async (): Promise<void> => {
    const records: ModeRecord[] = []
    for (const mode of ['ask', 'auto-allow', 'deny-all'] as const) {
      const stack = createProbeStack({ allowCommands: [COMMAND] })
      const ws = await makeScratchWorkspace(`p1-${mode}`)
      try {
        await withCascade(stack.client, ws.dir, PROBE_MODEL, async (cascadeId) => {
          const startedAt = Date.now()
          const events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: PROMPT,
            interactionMode: mode,
            maxGeneratorInvocations: 10,
            userInteractionTimeoutSeconds: 30,
            timeoutMs: 120_000
          })
          records.push(summarise(mode, events, startedAt, stack.interactions, ws.dir))
        })
      } finally {
        await ws.cleanup().catch(() => undefined)
      }
    }

    const resultFile = await writeResult('live', 'P1', { probe: 'P1', model: PROBE_MODEL, records })
    console.info(`[P1] ${JSON.stringify(records, null, 2)}\n[P1] ${resultFile}`)

    const by = (mode: CascadeInteractionMode): ModeRecord | undefined =>
      records.find((r) => r.mode === mode)
    for (const record of records) {
      expect(record.fileWritten).toBe(true)
      expect(record.sandboxFailures).toBe(0)
      // The push stream reports the window the server compacts against.
      expect(record.contextWindow?.maxTokens).toBeGreaterThan(0)
      expect(record.contextWindow?.usedTokens).toBeGreaterThan(0)
    }
    for (const mode of ['ask', 'auto-allow'] as const) {
      expect(by(mode)?.reply).toMatch(VERSION)
      expect(by(mode)?.commandAttempts).toBe(1)
    }
    expect(by('ask')?.interactions.filter((i) => i.command === COMMAND)).toHaveLength(1)
    expect(by('auto-allow')?.interactions).toHaveLength(0)
    // Refused: the command never runs, so its output cannot be in the reply.
    expect(by('deny-all')?.reply).not.toMatch(VERSION)
  }, 600_000)
})
