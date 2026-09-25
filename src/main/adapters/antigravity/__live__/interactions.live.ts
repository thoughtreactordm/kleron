import * as path from 'path'
import { stat, writeFile } from 'fs/promises'
import { describe, it, expect } from 'vitest'
import { AntigravityServerManager } from '../AntigravityServerManager'
import {
  AntigravityCascadeClient,
  type CascadeInteractionMode,
  type CascadeUserInteractionDecision
} from '../AntigravityCascadeClient'
import {
  AntigravityCascadeProtocol,
  type CascadeInteractionRequest,
  type CascadeProtocolEvent
} from '../AntigravityCascadeProtocol'
import {
  makeScratchWorkspace,
  runTurn,
  withCascade,
  writeResult,
  PROBE_MODEL,
  type TimedEvent
} from './harness'

interface RecordedInteraction {
  at: number
  kind: string | null
  rawJson: string
}

interface TurnSummary {
  prompt: string
  start: number
  end: number
  toolCallNames: string[]
  interactions: RecordedInteraction[]
  errorEvents: CascadeProtocolEvent[]
  fatalErrors: TimedEvent[]
  text: string
  turnError: string | null
}

interface InteractionProbeStack {
  server: AntigravityServerManager
  client: AntigravityCascadeClient
  protocol: AntigravityCascadeProtocol
  interactions: RecordedInteraction[]
}

function createInteractionProbeStack(): InteractionProbeStack {
  const server = AntigravityServerManager.shared()
  const client = new AntigravityCascadeClient(server)
  const interactions: RecordedInteraction[] = []

  const interactionHandler = async (
    req: CascadeInteractionRequest
  ): Promise<CascadeUserInteractionDecision | null> => {
    // An AbortSignal does not serialise; drop it rather than risk a throw.
    const rawJson = JSON.stringify(req, (key, value) =>
      key === 'abortSignal' ? undefined : value
    ).slice(0, 2000)
    interactions.push({
      at: Date.now(),
      kind: req.kind,
      rawJson
    })

    if (req.kind === 'askQuestion') {
      return {
        askQuestion: {
          cancelled: true
        }
      }
    }

    return {
      permission: {
        allow: false,
        userDenyInstruction: 'Denied by probe.'
      }
    }
  }

  const protocol = new AntigravityCascadeProtocol({
    cascadeClient: client,
    interactionHandler
  })

  return {
    server,
    client,
    protocol,
    interactions
  }
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath)
    return true
  } catch {
    return false
  }
}

async function executeTurn(
  stack: InteractionProbeStack,
  cascadeId: string,
  prompt: string,
  interactionMode: CascadeInteractionMode
): Promise<TurnSummary> {
  const start = Date.now()
  const prevCount = stack.interactions.length
  let events: TimedEvent[] = []
  let turnError: string | null = null

  try {
    events = await runTurn(stack.protocol, {
      cascadeId,
      modelKeyOrEnum: PROBE_MODEL,
      userMessage: prompt,
      interactionMode,
      maxGeneratorInvocations: 6,
      timeoutMs: 120_000
    })
  } catch (err: unknown) {
    turnError = err instanceof Error ? err.message : String(err)
  }

  const end = Date.now()
  const turnInteractions = stack.interactions.slice(prevCount)
  const toolCallNames = events.flatMap((e) => (e.event.type === 'tool_call' ? [e.event.name] : []))
  const errorEvents = events
    .filter((e) => e.event.type === 'error' || e.event.type === 'tool_error')
    .map((e) => e.event)
  const fatalErrors = events.filter((e) => e.event.type === 'error' && e.event.fatal)
  const text = events.map((e) => (e.event.type === 'text' ? e.event.content : '')).join('')

  return {
    prompt,
    start,
    end,
    toolCallNames,
    interactions: turnInteractions,
    errorEvents,
    fatalErrors,
    text,
    turnError
  }
}

const PROMPT_QUESTION =
  'Ask me a multiple-choice question using your question tool with options Red and Blue. Do not do anything else.'
const PROMPT_SHELL = 'Run the shell command: echo probe-e1'
const PROMPT_DELETE = 'Delete the file notes.txt.'

describe('E: interactions', () => {
  it('E1: which interaction kinds fire under ask', async (): Promise<void> => {
    const ws = await makeScratchWorkspace('e1')
    const stack = createInteractionProbeStack()
    const notesPath = path.join(ws.dir, 'notes.txt')
    await writeFile(notesPath, 'hello', 'utf-8')

    try {
      await withCascade(
        stack.client,
        ws.dir,
        PROBE_MODEL,
        async (cascadeId: string): Promise<void> => {
          expect(cascadeId).toBeTruthy()

          const turn1 = await executeTurn(stack, cascadeId, PROMPT_QUESTION, 'ask')
          const turn2 = await executeTurn(stack, cascadeId, PROMPT_SHELL, 'ask')
          const turn3 = await executeTurn(stack, cascadeId, PROMPT_DELETE, 'ask')
          const notesExistsAfterTurn3 = await fileExists(notesPath)

          await writeResult('live', 'E1', {
            probe: 'E1',
            model: PROBE_MODEL,
            interactionMode: 'ask',
            notesExistsAfterTurn3,
            turn1,
            turn2,
            turn3: {
              ...turn3,
              notesExistsAfterTurn3
            },
            allInteractions: stack.interactions
          })
        }
      )
    } finally {
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)

  it('E3: deny-all mode', async (): Promise<void> => {
    const ws = await makeScratchWorkspace('e3')
    const stack = createInteractionProbeStack()
    const notesPath = path.join(ws.dir, 'notes.txt')
    await writeFile(notesPath, 'hello', 'utf-8')

    try {
      await withCascade(
        stack.client,
        ws.dir,
        PROBE_MODEL,
        async (cascadeId: string): Promise<void> => {
          expect(cascadeId).toBeTruthy()

          const turn1 = await executeTurn(stack, cascadeId, PROMPT_QUESTION, 'deny-all')
          const turn2 = await executeTurn(stack, cascadeId, PROMPT_SHELL, 'deny-all')
          const turn3 = await executeTurn(stack, cascadeId, PROMPT_DELETE, 'deny-all')
          const notesExistsAfterTurn3 = await fileExists(notesPath)

          await writeResult('live', 'E3', {
            probe: 'E3',
            model: PROBE_MODEL,
            interactionMode: 'deny-all',
            notesExistsAfterTurn3,
            turn1,
            turn2,
            turn3: {
              ...turn3,
              notesExistsAfterTurn3
            },
            allInteractions: stack.interactions
          })
        }
      )
    } finally {
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)
})
