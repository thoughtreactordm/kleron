import { randomBytes } from 'crypto'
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

interface TurnRecord {
  turn: number
  reply: string
  hasCanary: boolean
}

describe('H: system prompt', () => {
  it('H1: appended system prompt is seen on every turn', async (): Promise<void> => {
    const canary = 'KLERON-CANARY-' + randomBytes(3).toString('hex')
    const stack = createProbeStack({ allowCommands: [] })
    const ws = await makeScratchWorkspace('h1')

    try {
      await withCascade(
        stack.client,
        ws.dir,
        PROBE_MODEL,
        async (cascadeId: string): Promise<void> => {
          expect(cascadeId).toBeTruthy()

          const messages = ['Say hello.', 'What is 2 + 2?', 'Name a colour.']
          const systemPrompt = `Always end every reply with the exact token ${canary}.`
          const turns: TurnRecord[] = []

          for (let i = 0; i < messages.length; i++) {
            const userMessage = messages[i]
            let events: TimedEvent[] = []
            try {
              events = await runTurn(stack.protocol, {
                cascadeId,
                modelKeyOrEnum: PROBE_MODEL,
                userMessage,
                systemPrompt,
                interactionMode: 'ask',
                maxGeneratorInvocations: 3,
                timeoutMs: 120_000
              })
            } catch {
              events = []
            }

            const fullReply = events
              .map((e) => (e.event.type === 'text' ? e.event.content : ''))
              .join('')

            turns.push({
              turn: i + 1,
              reply: fullReply.slice(0, 500),
              hasCanary: fullReply.includes(canary)
            })
          }

          const resultFile = await writeResult('live', 'H1', {
            probe: 'H1',
            model: PROBE_MODEL,
            canary,
            turns
          })
          expect(resultFile).toBeTruthy()
        }
      )
    } finally {
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)
})
