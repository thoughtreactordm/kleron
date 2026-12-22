import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, flushFrame, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useUsageStore } from '../usage'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'
import type { ChatMessage } from '../../types'

// spec-chat-compaction CC2, CC3, CC9: compaction state, the persisted divider
// row and the usage-drop fallback, through the real stdoutParser.

/** Let the divider's hydrate → persist → count chain settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await flushFrame()
}

function dividers(messages: ChatMessage[]): ChatMessage[] {
  return messages.filter((m) => m.parts?.some((p) => p.type === 'compaction-divider'))
}

describe('chat compaction', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let usage: ReturnType<typeof useUsageStore>
  const convId = 'conv-compact'
  const term = streamTerminal(convId)
  const api = (name: string): ReturnType<typeof vi.fn> => h.api[name] as ReturnType<typeof vi.fn>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    usage = useUsageStore()
    initStdoutParser()
    chat.currentConversationId = convId
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  it('drops a /compact bubble that ends empty but keeps its divider', async () => {
    chat.markCommandBubble(chat.startAgentMessage(term, 'Claude'))
    h.emitParserEvent(streamEvent('agent:compaction', term, { compactionPhase: 'started' }))
    h.emitParserEvent(
      streamEvent('agent:compaction', term, {
        compactionPhase: 'completed',
        compactionTrigger: 'manual'
      })
    )
    await settle()
    h.emitParserEvent(streamEvent('turn:end', term))
    await settle()

    const messages = chat.getMessagesFor(convId)
    expect(messages.filter((m) => m.role === 'agent')).toHaveLength(0)
    expect(dividers(messages)).toHaveLength(1)
    expect(api('chatAddMessage')).not.toHaveBeenCalledWith(
      convId,
      expect.objectContaining({ role: 'agent' })
    )
  })

  it('keeps a /compact bubble that showed something', async () => {
    chat.markCommandBubble(chat.startAgentMessage(term, 'Codex'))
    chat.appendPart(term, { type: 'error', text: 'Codex compacted the conversation context.' })
    h.emitParserEvent(streamEvent('turn:end', term))
    await settle()
    expect(chat.getMessagesFor(convId).filter((m) => m.role === 'agent')).toHaveLength(1)
  })

  it('shows compacting while started, then persists a divider and counts it on completed', async () => {
    api('chatRecordCompaction').mockResolvedValueOnce(4)
    chat.startAgentMessage(term, 'Claude')
    h.emitParserEvent(streamEvent('agent:compaction', term, { compactionPhase: 'started' }))
    expect(usage.compactionFor(convId)?.isCompacting).toBe(true)
    expect(usage.isCompactingTerminal(term)).toBe(true)

    h.emitParserEvent(
      streamEvent('agent:compaction', term, {
        compactionPhase: 'completed',
        compactionTrigger: 'auto',
        compactionPreTokens: 142_000,
        compactionPostTokens: 29_000
      })
    )
    await settle()

    const state = usage.compactionFor(convId)
    expect(state).toMatchObject({ isCompacting: false, lastTrigger: 'auto', count: 4 })
    const rows = dividers(chat.getMessagesFor(convId))
    expect(rows).toHaveLength(1)
    expect(rows[0].role).toBe('system')
    expect(rows[0].content).toBe('Context compacted · 142k → 29k tokens · auto')
    // It sits above the reply bubble that had no output yet.
    expect(chat.getMessagesFor(convId).at(-1)?.role).toBe('agent')
    expect(api('chatAddMessage')).toHaveBeenCalledWith(
      convId,
      expect.objectContaining({
        role: 'system',
        parts: [expect.objectContaining({ preTokens: 142_000 })]
      })
    )
    expect(api('chatRecordCompaction')).toHaveBeenCalledWith(convId)
  })

  it('does not add a second divider when the same event replays', async () => {
    const done = streamEvent('agent:compaction', term, {
      compactionPhase: 'completed',
      compactionTrigger: 'manual'
    })
    h.emitParserEvent(done)
    await settle()
    h.emitParserEvent(done)
    await settle()
    expect(dividers(chat.getMessagesFor(convId))).toHaveLength(1)
    expect(api('chatRecordCompaction')).toHaveBeenCalledTimes(1)
  })

  describe('in the middle of a reply', () => {
    const compacted = (extra = {}): ReturnType<typeof streamEvent> =>
      streamEvent('agent:compaction', term, {
        compactionPhase: 'completed',
        compactionTrigger: 'auto',
        ...extra
      })

    /** The reply's parts in order: text as written, anything else by its type. */
    const shape = (m?: ChatMessage): string[] =>
      (m?.parts ?? []).map((p) => (p.type === 'text' ? p.text : p.type))

    it('draws the divider where it happened and saves it with the reply', async () => {
      chat.startAgentMessage(term, 'Claude')
      chat.appendPart(term, { type: 'text', text: 'before' })
      h.emitParserEvent(compacted())
      chat.appendPart(term, { type: 'text', text: 'after' })
      await settle()

      const messages = chat.getMessagesFor(convId)
      expect(messages).toHaveLength(1)
      expect(shape(messages[0])).toEqual(['before', 'compaction-divider', 'after'])
      expect(usage.compactionFor(convId)?.count).toBe(1)
      expect(api('chatRecordCompaction')).not.toHaveBeenCalled()

      h.emitParserEvent(streamEvent('turn:end', term))
      await settle()
      expect(api('chatAddMessage')).toHaveBeenCalledTimes(1)
      expect(api('chatRecordCompaction')).toHaveBeenCalledTimes(1)
      expect(chat.getMessagesFor(convId)[0].content).toBe('before\n\nafter')
    })

    it('adds it once when the event replays, buffered or saved', async () => {
      chat.startAgentMessage(term, 'Claude')
      chat.appendPart(term, { type: 'text', text: 'before' })
      const event = compacted()
      h.emitParserEvent(event)
      h.emitParserEvent(event)
      await settle()
      h.emitParserEvent(event)
      h.emitParserEvent(streamEvent('turn:end', term))
      await settle()
      h.emitParserEvent(event)
      await settle()
      const messages = chat.getMessagesFor(convId)
      expect(messages).toHaveLength(1)
      expect(shape(messages[0])).toEqual(['before', 'compaction-divider'])
      expect(api('chatRecordCompaction')).toHaveBeenCalledTimes(1)
    })

    it('counts every compaction of a long reply', async () => {
      chat.startAgentMessage(term, 'Claude')
      chat.appendPart(term, { type: 'text', text: 'one' })
      h.emitParserEvent({ ...compacted(), timestamp: 1_000 })
      chat.appendPart(term, { type: 'text', text: 'two' })
      h.emitParserEvent({ ...compacted(), timestamp: 2_000 })
      h.emitParserEvent(streamEvent('turn:end', term))
      await settle()
      expect(shape(chat.getMessagesFor(convId)[0])).toEqual([
        'one',
        'compaction-divider',
        'two',
        'compaction-divider'
      ])
      expect(api('chatRecordCompaction')).toHaveBeenCalledTimes(2)
    })

    it('stays a row above a reply that has only thought so far', async () => {
      chat.startAgentMessage(term, 'Claude')
      chat.appendPart(term, { type: 'thinking', text: 'hmm' })
      h.emitParserEvent(compacted())
      await settle()
      expect(chat.getMessagesFor(convId).map((m) => m.role)).toEqual(['system', 'agent'])
    })

    it('keeps the reply live when its summary is edited before it ends', async () => {
      chat.startAgentMessage(term, 'Claude')
      chat.appendPart(term, { type: 'text', text: 'before' })
      h.emitParserEvent(
        compacted({ compactionSummary: 'old summary', compactionCheckpointId: 'cp1' })
      )
      await settle()
      const id = chat.getMessagesFor(convId)[0].id
      await chat.editCompactionSummary(convId, id, 'cp1', 'new summary')
      expect(api('chatUpdateMessage')).not.toHaveBeenCalled()
      chat.appendPart(term, { type: 'text', text: 'after' })
      h.emitParserEvent(streamEvent('turn:end', term))
      await settle()
      const [reply] = chat.getMessagesFor(convId)
      expect(shape(reply)).toEqual(['before', 'compaction-divider', 'after'])
      expect(reply.parts?.[1]).toMatchObject({ summary: 'new summary' })
    })

    it('seeds the last compaction from a saved reply', async () => {
      api('chatGetConversation').mockResolvedValueOnce({ id: 'conv-old', compactionCount: 2 })
      api('chatGetMessages').mockResolvedValueOnce({
        messages: [
          {
            id: 'a1',
            conversationId: 'conv-old',
            role: 'agent',
            content: 'done',
            timestamp: '2026-12-18T10:00:00.000Z',
            sortOrder: 0,
            parts: [
              { type: 'compaction-divider', id: 'x', at: 5_000, trigger: 'auto' },
              { type: 'text', text: 'done' },
              { type: 'compaction-divider', id: 'y', at: 9_000, trigger: 'manual' }
            ]
          }
        ],
        hasMore: false
      })
      await chat.hydrateConversation('conv-old')
      expect(usage.compactionFor('conv-old')).toMatchObject({
        count: 2,
        lastTrigger: 'manual',
        lastCompactedAt: 9_000
      })
    })
  })

  it('clears the compacting state when the turn ends without a completion', () => {
    h.emitParserEvent(streamEvent('agent:compaction', term, { compactionPhase: 'started' }))
    h.emitParserEvent(streamEvent('turn:end', term))
    expect(usage.compactionFor(convId)?.isCompacting).toBe(false)
  })

  it('infers a silent compaction from a sharp usage drop (CC9)', async () => {
    h.emitParserEvent(streamEvent('agent:usage', term, { contextUsedTokens: 120_000 }))
    h.emitParserEvent(streamEvent('agent:usage', term, { contextUsedTokens: 30_000 }))
    await settle()
    expect(usage.compactionFor(convId)).toMatchObject({ count: 1, lastTrigger: 'detected' })
    const rows = dividers(chat.getMessagesFor(convId))
    expect(rows).toHaveLength(1)
    expect(rows[0].content).toBe('Context compacted (detected) · 120k → 30k tokens')
  })

  it('ignores drops under either threshold', () => {
    // 40% but only 8k tokens
    h.emitParserEvent(streamEvent('agent:usage', term, { contextUsedTokens: 20_000 }))
    h.emitParserEvent(streamEvent('agent:usage', term, { contextUsedTokens: 12_000 }))
    // 20k tokens but only 10%
    h.emitParserEvent(streamEvent('agent:usage', term, { contextUsedTokens: 200_000 }))
    h.emitParserEvent(streamEvent('agent:usage', term, { contextUsedTokens: 180_000 }))
    expect(usage.compactionFor(convId)).toBeNull()
  })

  it('does not double-count the drop that follows a native compaction', async () => {
    h.emitParserEvent(streamEvent('agent:usage', term, { contextUsedTokens: 150_000 }))
    h.emitParserEvent(streamEvent('agent:compaction', term, { compactionPhase: 'started' }))
    // A usage report while compacting is not a drop to infer from.
    h.emitParserEvent(streamEvent('agent:usage', term, { contextUsedTokens: 150_000 }))
    h.emitParserEvent(
      streamEvent('agent:compaction', term, {
        compactionPhase: 'completed',
        compactionTrigger: 'auto'
      })
    )
    h.emitParserEvent(streamEvent('agent:usage', term, { contextUsedTokens: 30_000 }))
    await settle()
    expect(api('chatRecordCompaction')).toHaveBeenCalledTimes(1)
    expect(dividers(chat.getMessagesFor(convId))).toHaveLength(1)

    // A later silent drop on the same session is still caught.
    h.emitParserEvent(streamEvent('agent:usage', term, { contextUsedTokens: 140_000 }))
    h.emitParserEvent(streamEvent('agent:usage', term, { contextUsedTokens: 40_000 }))
    await settle()
    expect(api('chatRecordCompaction')).toHaveBeenCalledTimes(2)
  })

  it('counts a Codex compaction closed at turn end once, with no inferred drop after it', async () => {
    // The Codex app-server shape: started, completed without postTokens at the
    // turn's end, then the next turn's usage shows the drop (WS62-7).
    h.emitParserEvent(
      streamEvent('agent:usage', term, { usageSource: 'codex', contextUsedTokens: 150_000 })
    )
    h.emitParserEvent(streamEvent('agent:compaction', term, { compactionPhase: 'started' }))
    h.emitParserEvent(
      streamEvent('agent:compaction', term, {
        compactionPhase: 'completed',
        compactionTrigger: 'manual',
        compactionPreTokens: 150_000
      })
    )
    h.emitParserEvent(streamEvent('turn:end', term))
    h.emitParserEvent(
      streamEvent('agent:usage', term, { usageSource: 'codex', contextUsedTokens: 30_000 })
    )
    await settle()
    expect(api('chatRecordCompaction')).toHaveBeenCalledTimes(1)
    expect(usage.compactionFor(convId)).toMatchObject({ lastTrigger: 'manual' })
    expect(dividers(chat.getMessagesFor(convId))).toHaveLength(1)
  })

  it('saves an edited checkpoint summary and rewrites its divider (CC6)', async () => {
    h.emitParserEvent(
      streamEvent('agent:compaction', term, {
        compactionPhase: 'completed',
        compactionTrigger: 'auto',
        compactionSummary: 'old summary',
        compactionCheckpointId: 'cp1'
      })
    )
    await settle()
    const [row] = dividers(chat.getMessagesFor(convId))
    await chat.editCompactionSummary(convId, row.id, 'cp1', '  new summary  ')
    expect(api('chatUpdateCompactionCheckpoint')).toHaveBeenCalledWith(convId, 'cp1', 'new summary')
    const [edited] = dividers(chat.getMessagesFor(convId))
    expect(edited.parts?.[0]).toMatchObject({ summary: 'new summary', editable: true })
    expect(api('chatUpdateMessage')).toHaveBeenCalledWith(convId, row.id, expect.any(String), [
      expect.objectContaining({ summary: 'new summary' })
    ])
  })

  it('reports a checkpoint the main side would not save, leaving the divider alone', async () => {
    api('chatUpdateCompactionCheckpoint').mockResolvedValueOnce({ ok: false, error: 'gone' })
    h.emitParserEvent(
      streamEvent('agent:compaction', term, {
        compactionPhase: 'completed',
        compactionSummary: 'old summary',
        compactionCheckpointId: 'cp1'
      })
    )
    await settle()
    const [row] = dividers(chat.getMessagesFor(convId))
    await expect(chat.editCompactionSummary(convId, row.id, 'cp1', 'new')).rejects.toThrow('gone')
    expect(dividers(chat.getMessagesFor(convId))[0].parts?.[0]).toMatchObject({
      summary: 'old summary'
    })
  })

  it('does not infer across a new session', () => {
    h.emitParserEvent(
      streamEvent('agent:usage', term, { contextUsedTokens: 150_000, sessionStartedAt: 1 })
    )
    h.emitParserEvent(
      streamEvent('agent:usage', term, { contextUsedTokens: 10_000, sessionStartedAt: 2 })
    )
    expect(usage.compactionFor(convId)).toBeNull()
  })

  it('seeds the persisted count and last divider on hydrate (survives reload)', async () => {
    api('chatGetConversation').mockResolvedValueOnce({ id: 'conv-old', compactionCount: 3 })
    api('chatGetMessages').mockResolvedValueOnce({
      messages: [
        {
          id: 'd1',
          conversationId: 'conv-old',
          role: 'system',
          content: 'Context compacted',
          timestamp: '2026-12-18T10:00:00.000Z',
          sortOrder: 0,
          parts: [{ type: 'compaction-divider', trigger: 'auto', preTokens: 9, postTokens: 1 }]
        }
      ],
      hasMore: false
    })
    await chat.hydrateConversation('conv-old')
    expect(usage.compactionFor('conv-old')).toMatchObject({
      count: 3,
      lastTrigger: 'auto',
      lastCompactedAt: Date.parse('2026-12-18T10:00:00.000Z')
    })
  })
})
