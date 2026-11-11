import { describe, it, expect } from 'vitest'
import {
  createProbeStack,
  makeScratchWorkspace,
  runTurn,
  withCascade,
  writeResult,
  PROBE_MODEL
} from './harness'

const TOKEN = 'PINEAPPLE'

/**
 * S2 (2.31.0): `SendAgentMessage` delivered into a turn the protocol is
 * consuming. The message is not a user turn: it lands as a SYSTEM_MESSAGE
 * step, which the protocol reports as `system_message`, and the reply that
 * closes the turn follows it. The turn is a run of file writes, so it never
 * parks on a background command and one leg sees both the message and the
 * reply. This is the server half of sending a queued message without
 * interrupting the turn; nothing in the app calls it yet.
 */
describe('S: steering a running turn', () => {
  it('S2: an agent message sent mid-turn reaches the model and the event stream', async (): Promise<void> => {
    const stack = createProbeStack()
    const ws = await makeScratchWorkspace('s2')
    try {
      await withCascade(stack.client, ws.dir, PROBE_MODEL, async (cascadeId) => {
        const startedAt = Date.now()
        const turn = runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage:
            'Create eight files named step1.txt to step8.txt, each containing its own number, one file per tool call and strictly one after another. Then reply with one short sentence saying they exist.',
          interactionMode: 'auto-allow',
          maxGeneratorInvocations: 10,
          timeoutMs: 120_000
        })
        await new Promise((resolve) => setTimeout(resolve, 4000))
        const sentAtMs = Date.now() - startedAt
        await stack.server.callRpc(
          'SendAgentMessage',
          {
            content: `Additional instruction from the user: end your final reply with the exact word ${TOKEN}.`,
            recipient: cascadeId,
            senderId: 'kleron-user',
            displayTitle: 'Message from the user'
          },
          10_000
        )
        const events = await turn
        const systemMessages = events.flatMap((e) =>
          e.event.type === 'system_message'
            ? [{ atMs: e.at - startedAt, sender: e.event.sender, content: e.event.content }]
            : []
        )
        const reply = events.map((e) => (e.event.type === 'text' ? e.event.content : '')).join('')
        const record = {
          probe: 'S2',
          model: PROBE_MODEL,
          sentAtMs,
          durationMs: (events.at(-1)?.at ?? Date.now()) - startedAt,
          eventTypes: events
            .map((e) => e.event.type)
            .filter((type) => type !== 'text' && type !== 'thinking'),
          systemMessages,
          reply: reply.trim().slice(-300)
        }
        const resultFile = await writeResult('live', 'S2', record)
        console.info(`[S2] ${JSON.stringify(record, null, 2)}\n[S2] ${resultFile}`)

        expect(systemMessages.some((m) => m.content.includes(TOKEN))).toBe(true)
        expect(reply).toContain(TOKEN)
      })
    } finally {
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)
})
