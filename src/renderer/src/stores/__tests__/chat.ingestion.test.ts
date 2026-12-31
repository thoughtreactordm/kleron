import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isReactive } from 'vue'
import { setupHarness, streamEvent, streamTerminal, flushFrame, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import { useUsageStore } from '../usage'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'

// Characterization of StreamEvent ingestion through the real stdoutParser into the chat store,
// locking single-stream foreground behavior. Multi-stream concurrency is not asserted here; the
// per-conversation refactor adds its guards as new tests.

describe('stdoutParser → chat ingestion (single foreground stream)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    // stdoutParser binds to the active pinia stores at init time.
    initStdoutParser()
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  it('corrects an interleaved segment before persisting one answer', async () => {
    chat.currentConversationId = 'codex'
    const term = streamTerminal('codex')
    const id = chat.startAgentMessage(term, 'Codex')
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'draft', segmentId: 'm' }))
    h.emitParserEvent(streamEvent('agent:thinking', term, { content: 'plan', segmentId: 'r' }))
    await flushFrame()
    h.emitParserEvent(
      streamEvent('agent:reasoning', term, {
        content: 'answer',
        segmentId: 'm',
        replaceSegment: true
      })
    )
    h.emitParserEvent(streamEvent('turn:end', term))
    expect(chat.messages.find((m) => m.id === id)?.parts).toMatchObject([
      { type: 'text', text: 'answer' },
      { type: 'thinking', text: 'plan' }
    ])
    await vi.waitFor(() => expect(h.api.chatAddMessage).toHaveBeenCalledOnce())
  })

  it('drops a segment that was taken back, leaving no empty block', async () => {
    chat.currentConversationId = 'local'
    const term = streamTerminal('local')
    const id = chat.startAgentMessage(term, 'Ollama')
    const thinking = (content: string, segmentId: string, replaceSegment?: true): void =>
      h.emitParserEvent(streamEvent('agent:thinking', term, { content, segmentId, replaceSegment }))
    thinking('first try', '1:1')
    await flushFrame()
    thinking('', '1:1', true)
    thinking('second try', '1:2')
    h.emitParserEvent(streamEvent('turn:end', term))
    expect(chat.messages.find((m) => m.id === id)?.parts).toMatchObject([
      { type: 'thinking', text: 'second try' }
    ])
  })

  it('registers exactly one parser listener and tears it down on destroy', () => {
    expect(h.parserListenerCount()).toBe(1)
    destroyStdoutParser()
    expect(h.parserListenerCount()).toBe(0)
    // re-init so afterEach's destroy is a no-op-safe double call
    initStdoutParser()
  })

  it('send → stream → tool-use → complete builds the part sequence in order', async () => {
    const convId = 'conv-A'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    // Chat.vue kicks off a turn by creating the streaming agent message.
    const msgId = chat.startAgentMessage(term, 'Claude', 'simple-icons:claude')
    expect(chat.ensureViewState(chat.currentConversationId).streamingTurnTerminalId).toBe(term)
    expect(chat.isStreaming).toBe(true)

    // turn:start carries the CLI session id.
    h.emitParserEvent(streamEvent('turn:start', term, { sessionId: 'sess-123' }))
    expect(chat.chatSession.claudeSessionId).toBe('sess-123')

    // reasoning deltas coalesce into a single text part.
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'Hello ' }))
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'world' }))
    h.emitParserEvent(streamEvent('agent:thinking', term, { content: 'pondering' }))
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, { toolName: 'Read', callId: 't1', message: 'Read file' })
    )
    h.emitParserEvent(
      streamEvent('agent:tool-result', term, { callId: 't1', content: 'file contents' })
    )

    await flushFrame()
    const msg = chat.messages.find((m) => m.id === msgId)!
    expect(msg.parts?.map((p) => p.type)).toEqual(['text', 'thinking', 'tool-use', 'tool-result'])
    expect((msg.parts![0] as { text: string }).text).toBe('Hello world')

    // agent:complete finalizes the message and ends the session.
    h.emitParserEvent(streamEvent('agent:complete', term))
    expect(msg.streaming).toBe(false)
    expect(chat.ensureViewState(chat.currentConversationId).streamingTurnTerminalId).toBeNull()
    expect(chat.isStreaming).toBe(false)
    expect(chat.getSessionStatus(convId)).toBe('closed')

    // The completed message is persisted to the owning conversation.
    await vi.waitFor(() => expect(h.api.chatAddMessage).toHaveBeenCalled())
    expect((h.api.chatAddMessage as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(convId)
  })

  it('corrects the row a tool call already has instead of adding a second one', async () => {
    const term = streamTerminal('conv-A')
    chat.currentConversationId = 'conv-A'
    const id = chat.startAgentMessage(term, 'Gemini', 'simple-icons:googlegemini')
    h.emitParserEvent(streamEvent('turn:start', term))
    h.emitParserEvent(
      streamEvent('agent:shell-cmd', term, { toolName: 'Bash', callId: 'c1', message: 'Shell' })
    )
    await flushFrame()
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'mcp__kleron__kleron_task_create',
        callId: 'c1',
        message: 'Create task',
        toolInput: { subject: 'One' },
        replacesCall: true
      })
    )
    h.emitParserEvent(streamEvent('agent:tool-result', term, { callId: 'c1', content: 'ok' }))
    await flushFrame()
    expect(chat.messages.find((m) => m.id === id)?.parts).toMatchObject([
      {
        type: 'tool-use',
        toolName: 'mcp__kleron__kleron_task_create',
        summary: 'Create task',
        toolInput: { subject: 'One' }
      },
      { type: 'tool-result', callId: 'c1' }
    ])
  })

  it('restores scoped progress onto the original card and persists one result', async () => {
    const id = 'activity'
    const term = streamTerminal(id)
    chat.currentConversationId = id
    chat.markPersistentStream(id)
    chat.startAgentMessage(term, 'Codex')
    const callId = JSON.stringify([id, 'thread', 'turn', 'item'])
    const replay = [
      streamEvent('agent:tool-use', term, {
        toolName: 'command_execution',
        callId,
        toolInput: { command: 'build' }
      }),
      streamEvent('agent:tool-progress', term, { callId, content: 'building' })
    ]
    for (const event of JSON.parse(JSON.stringify(replay))) h.emitParserEvent(event)
    await flushFrame()
    h.emitParserEvent(streamEvent('agent:tool-progress', term, { callId, content: 'built' }))
    h.emitParserEvent(streamEvent('agent:tool-result', term, { callId, content: 'done' }))
    h.emitParserEvent(streamEvent('turn:end', term))
    await vi.waitFor(() => expect(h.api.chatAddMessage).toHaveBeenCalled())
    const saved = (h.api.chatAddMessage as ReturnType<typeof vi.fn>).mock.calls[0]![1]
    expect(JSON.parse(JSON.stringify(saved.parts))).toMatchObject([
      { type: 'tool-use', callId, toolInput: { command: 'build', progress: 'built' } },
      { type: 'tool-result', callId, content: 'done' }
    ])
  })

  it('turn:end finalizes the message but leaves a persistent session idle, not closed', () => {
    const convId = 'conv-B'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.markPersistentStream(convId)
    const msgId = chat.startAgentMessage(term, 'Claude')

    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'done' }))
    h.emitParserEvent(streamEvent('turn:end', term))

    const msg = chat.messages.find((m) => m.id === msgId)!
    expect(msg.streaming).toBe(false)
    expect(chat.ensureViewState(chat.currentConversationId).streamingTurnTerminalId).toBeNull()
    // turn:end does NOT record a session-end reason — the process stays alive.
    expect(chat.hasPersistentStream(convId)).toBe(true)
    expect(chat.getSessionStatus(convId)).toBe('idle')
  })

  it('Auto mode silently approves a gated write for a selector-bearing brand (Claude)', () => {
    const convId = 'conv-auto-claude'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'opus', 'claude')
    // Seed Auto via the sticky global default (avoids the composer setter's IPC).
    useSettingsStore().set('chat.permissionMode', 'auto')

    h.emitParserEvent(
      streamEvent('agent:permission-request', term, {
        permission: { requestId: 'r1', toolName: 'write_file', toolInput: { path: 'x' } }
      })
    )
    // Auto is a mode the user can see/control for Claude → silent approve, no card.
    expect(chat.focusedPermissions).toHaveLength(0)
    expect(h.api.claudeStreamRespondToPermission).toHaveBeenCalled()
  })

  it('HTTP-agentic brands do NOT inherit a cross-brand Auto default — they surface a card', () => {
    const convId = 'conv-auto-ollama'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    // Global default is Auto (set on, say, a Claude thread), but Ollama must not
    // inherit it — getPermissionMode defaults HTTP-agentic threads to 'default'.
    chat.startAgentMessage(term, 'qwen', 'simple-icons:ollama', 'qwen', 'ollama')
    useSettingsStore().set('chat.permissionMode', 'auto')

    h.emitParserEvent(
      streamEvent('agent:permission-request', term, {
        permission: {
          requestId: 'r2',
          toolName: 'kleron_kanban_create_card',
          toolInput: { title: 'X' }
        }
      })
    )
    expect(chat.focusedPermissions.map((p) => p.requestId)).toEqual(['r2'])
    expect(h.api.claudeStreamRespondToPermission).not.toHaveBeenCalled()
  })

  it('HTTP-agentic brands honor an Auto mode the user explicitly chose for the thread', () => {
    const convId = 'conv-explicit-auto-ollama'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'qwen', 'simple-icons:ollama', 'qwen', 'ollama')
    // Deliberate per-thread choice on the (now-exposed) Ollama selector.
    chat.focusedPermissionMode = 'auto'

    h.emitParserEvent(
      streamEvent('agent:permission-request', term, {
        permission: {
          requestId: 'r3',
          toolName: 'kleron_kanban_create_card',
          toolInput: { title: 'Y' }
        }
      })
    )
    // Explicit Auto → silent approve, no card.
    expect(chat.focusedPermissions).toHaveLength(0)
    expect(h.api.claudeStreamRespondToPermission).toHaveBeenCalled()
  })

  it('agent:error finalizes with an error session-end state', () => {
    const convId = 'conv-C'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Claude')
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'oops' }))
    h.emitParserEvent(streamEvent('agent:error', term, { message: 'boom' }))
    expect(chat.getSessionStatus(convId)).toBe('error')
  })

  it('a new turn on a soft-stopped stream terminal is not discarded as the old turn tail', async () => {
    // Stop, then send again before the interrupted turn's turn:end arrives. The session queues the
    // new turn and suppresses the old turn:end, the only other thing that clears the soft-stop
    // flag, so startAgentMessage must clear it or the new reply is dropped and closes as 'no text
    // output'.
    const convId = 'conv-S'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Gemini')
    h.emitParserEvent(streamEvent('turn:start', term, { sessionId: 'cascade-1' }))
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'first turn' }))
    await flushFrame()

    chat.stopCurrentTurn(convId)
    expect(h.api.claudeStreamInterrupt).toHaveBeenCalledWith(convId, { endCommands: true })

    const msgId = chat.startAgentMessage(term, 'Gemini')
    h.emitParserEvent(streamEvent('turn:start', term, { sessionId: 'cascade-1' }))
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'second reply' }))
    await flushFrame()
    h.emitParserEvent(streamEvent('turn:end', term))

    const msg = chat.messages.find((m) => m.id === msgId)!
    expect(msg.parts?.map((p) => (p.type === 'text' ? p.text : p.type))).toEqual(['second reply'])
    expect(msg.content).toBe('second reply')
  })

  it('agent:warning shows in the bubble without ending the turn', async () => {
    // A dropped stream event must be visible, and later output must still land
    // in the same live turn rather than the turn closing as "no text output".
    const convId = 'conv-W'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const msgId = chat.startAgentMessage(term, 'Claude')
    h.emitParserEvent(streamEvent('agent:tool-use', term, { toolName: 'Read', callId: 't1' }))
    h.emitParserEvent(streamEvent('agent:warning', term, { message: 'dropped one event' }))
    expect(chat.isStreaming).toBe(true)
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'Nothing is stuck' }))
    await flushFrame()
    h.emitParserEvent(streamEvent('turn:end', term))

    const msg = chat.messages.find((m) => m.id === msgId)!
    expect(msg.parts?.map((p) => p.type)).toEqual(['tool-use', 'error', 'text'])
    expect(msg.content).toContain('Nothing is stuck')
  })

  it('completion with no content parts gets a fallback content string', () => {
    const convId = 'conv-D'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const msgId = chat.startAgentMessage(term, 'Claude')
    h.emitParserEvent(streamEvent('agent:complete', term))
    const msg = chat.messages.find((m) => m.id === msgId)!
    expect(msg.content).toBe('Agent completed with no text output.')
  })

  // The bubble shows the no-output note for this turn (useMessageSegments), but the stored content
  // stays empty. Written as NO_OUTPUT_PLACEHOLDER, it would be replayed to the agent as 'output
  // lost by client', which is untrue here.
  it('completion with only thinking keeps empty content and sets no placeholder', async () => {
    const convId = 'conv-T'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const msgId = chat.startAgentMessage(term, 'Claude')
    h.emitParserEvent(streamEvent('agent:thinking', term, { content: 'pondering' }))
    await flushFrame()
    const msg = chat.messages.find((m) => m.id === msgId)!
    expect(msg.streaming).toBe(true)
    expect(msg.content).toBe('')

    h.emitParserEvent(streamEvent('agent:complete', term))
    expect(msg.streaming).toBe(false)
    expect(msg.parts?.map((p) => p.type)).toEqual(['thinking'])
    expect(msg.content).toBe('')
  })

  it('a stream turn in a non-focused conversation streams live and finalizes by terminal', () => {
    // A stream terminal belongs to the conversation encoded in `stream:{convId}`, independent of
    // UI focus. A background turn therefore streams into its own message and finalizes on
    // completion; events route by the emitting terminal, never by `currentConversationId`.
    const fg = 'conv-foreground'
    chat.currentConversationId = fg
    chat.startAgentMessage(streamTerminal(fg), 'Claude')
    const fgParts = chat.messages.at(-1)!.parts!.length

    const bg = 'conv-background'
    const term = streamTerminal(bg)
    const bgMsgId = chat.startAgentMessage(term, 'Claude')
    // The background message is owned by `bg`, not the focused thread.
    expect(chat.hasActiveTerminal(term)).toBe(true)
    expect(chat.messages.some((m) => m.id === bgMsgId)).toBe(false)

    // Content for the background terminal lands in the background message, and
    // does not leak into the focused conversation's transcript.
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'background token' }))
    expect(chat.messages.at(-1)!.parts!.length).toBe(fgParts)

    h.emitParserEvent(streamEvent('agent:complete', term))
    expect(chat.getSessionStatus(bg)).toBe('closed')
  })

  it('agent:usage routes to the usage store, not the chat transcript', () => {
    const usage = useUsageStore()
    const convId = 'conv-U'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Claude')

    h.emitParserEvent(
      streamEvent('agent:usage', term, {
        usageSource: 'codex',
        inputTokens: 1200,
        outputTokens: 345,
        costUsd: 0.0123,
        contextUsedTokens: 1234,
        contextLimit: 200_000
      })
    )
    expect(usage.get(term)?.contextUsedTokens).toBe(1234)
    expect(usage.get(term)).toMatchObject({
      usageSource: 'codex',
      inputTokens: 1200,
      outputTokens: 345,
      costUsd: 0.0123
    })
    // No usage part leaks into the message.
    const msg = chat.messages.at(-1)!
    expect(msg.parts ?? []).toHaveLength(0)
  })

  it('clearing a conversation drops its usage snapshot so the HUD timer cannot resume', () => {
    const usage = useUsageStore()
    const convId = 'conv-TIMER'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Claude')

    h.emitParserEvent(
      streamEvent('agent:usage', term, {
        inputTokens: 100,
        sessionStartedAt: 1_000
      })
    )
    expect(usage.get(term)?.sessionStartedAt).toBe(1_000)

    // Clearing the focused conversation must evict the snapshot; otherwise its
    // stale sessionStartedAt keeps the session-lifetime timer counting under the
    // next chat.
    chat.clearChat()
    expect(usage.get(term)).toBeNull()
  })

  it('agent:error reaps the CLI process and freezes the session timer, keeping cost', () => {
    const usage = useUsageStore()
    const convId = 'conv-CRASH'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Claude')

    h.emitParserEvent(
      streamEvent('agent:usage', term, {
        inputTokens: 500,
        costUsd: 0.05,
        sessionStartedAt: 2_000
      })
    )
    expect(usage.get(term)?.sessionStartedAt).toBe(2_000)

    // A network outage ends the turn with an error but leaves the CLI process
    // alive. The renderer must tell main to tear it down (no orphan) and stop
    // the live session-lifetime clock.
    h.emitParserEvent(streamEvent('agent:error', term, { message: 'network error' }))

    expect(h.api.claudeStreamEnd).toHaveBeenCalledWith(convId, 'error-reap')
    // Timer stopped, but the final cost/token summary survives for review.
    expect(usage.get(term)?.sessionStartedAt).toBeUndefined()
    expect(usage.get(term)?.costUsd).toBe(0.05)
    expect(chat.getSessionStatus(convId)).toBe('error')

    // Reaping the process makes it exit cleanly → a follow-up agent:complete.
    // That must NOT downgrade the recorded 'error' to a clean finish.
    h.emitParserEvent(streamEvent('agent:complete', term, { message: 'Agent session ended' }))
    expect(chat.getSessionStatus(convId)).toBe('error')
  })

  it('agent:artifact lands an inline artifact part carrying the published version', () => {
    const convId = 'conv-ART'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const msgId = chat.startAgentMessage(term, 'Claude')

    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'Here it is.' }))
    h.emitParserEvent(
      streamEvent('agent:artifact', term, {
        message: 'Artifact published: Sales chart',
        artifact: { id: '01abc-sales-chart', type: 'svg', title: 'Sales chart', version: 2 }
      })
    )
    // Buffered deltas flush and flat content is built at completion.
    h.emitParserEvent(streamEvent('agent:complete', term))

    const msg = chat.messages.find((m) => m.id === msgId)!
    expect(msg.parts?.map((p) => p.type)).toEqual(['text', 'artifact'])
    expect(msg.parts![1]).toEqual({
      type: 'artifact',
      artifactId: '01abc-sales-chart',
      artifactType: 'svg',
      title: 'Sales chart',
      version: 2
    })
    // Flat content keeps a readable trace of the artifact for search / replay.
    expect(msg.content).toContain('[Artifact: Sales chart (svg, v2)]')
  })

  it('an artifact event with no payload is ignored rather than pushing an empty part', () => {
    const convId = 'conv-ART-EMPTY'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const msgId = chat.startAgentMessage(term, 'Claude')

    h.emitParserEvent(streamEvent('agent:artifact', term, { message: 'malformed' }))

    const msg = chat.messages.find((m) => m.id === msgId)!
    expect(msg.parts ?? []).toHaveLength(0)
  })

  it('an MCQ at the end of the response is injected as a multiple-choice part on completion', () => {
    const convId = 'conv-MCQ'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const msgId = chat.startAgentMessage(term, 'Claude')
    h.emitParserEvent(
      streamEvent('agent:reasoning', term, {
        content: 'Which option do you prefer?\nA) First\nB) Second\nC) Third'
      })
    )
    h.emitParserEvent(streamEvent('agent:complete', term))
    const msg = chat.messages.find((m) => m.id === msgId)!
    const mcq = msg.parts?.find((p) => p.type === 'multiple-choice')
    expect(mcq).toBeTruthy()
    expect((mcq as { choices: unknown[] }).choices).toHaveLength(3)
  })

  it('refuses a second AskUserQuestion while one is already pending', () => {
    const convId = 'conv-ask-stack'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'opus', 'claude')

    h.emitParserEvent(
      streamEvent('agent:permission-request', term, {
        permission: {
          requestId: 'q1',
          toolName: 'AskUserQuestion',
          toolInput: { questions: [{ question: 'Color?', options: [{ label: 'Blue' }] }] }
        }
      })
    )
    h.emitParserEvent(
      streamEvent('agent:permission-request', term, {
        permission: {
          requestId: 'q2',
          toolName: 'AskUserQuestion',
          toolInput: { questions: [{ question: 'Size?', options: [{ label: 'L' }] }] }
        }
      })
    )

    expect(chat.focusedPermissions.map((p) => p.requestId)).toEqual(['q1'])
    expect(h.api.claudeStreamRespondToPermission).toHaveBeenCalledTimes(1)
    const decision = (h.api.claudeStreamRespondToPermission as ReturnType<typeof vi.fn>).mock
      .calls[0][1]
    expect(decision).toMatchObject({ requestId: 'q2', behavior: 'deny' })
    expect(decision.message).toMatch(/already awaiting the user/)
  })

  it('still queues two generic gated writes in Default mode', () => {
    const convId = 'conv-write-queue'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'opus', 'claude')
    useSettingsStore().set('chat.permissionMode', 'default')

    h.emitParserEvent(
      streamEvent('agent:permission-request', term, {
        permission: { requestId: 'w1', toolName: 'write_file', toolInput: { path: 'a' } }
      })
    )
    h.emitParserEvent(
      streamEvent('agent:permission-request', term, {
        permission: { requestId: 'w2', toolName: 'write_file', toolInput: { path: 'b' } }
      })
    )

    expect(chat.focusedPermissions.map((p) => p.requestId)).toEqual(['w1', 'w2'])
    expect(h.api.claudeStreamRespondToPermission).not.toHaveBeenCalled()
  })

  // The agent's MCP client abandons a tool call after 60s, so a card the user
  // sat with for longer answers into a dead request. The store has to say so,
  // or ChatPermissionPrompt echoes the answer and nothing ever sends it.
  it('reports needsResume when the answer missed its tool call', async () => {
    const convId = 'conv-detached'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Grok 4.5', 'simple-icons:x', 'grok-4.5', 'cursor')

    h.emitParserEvent(
      streamEvent('agent:permission-request', term, {
        permission: {
          requestId: 'kleron-mcp:1-abc',
          toolName: 'AskUserQuestion',
          toolInput: { questions: [{ question: 'Stack?', options: [{ label: 'Vue 3' }] }] }
        }
      })
    )
    ;(h.api.claudeStreamRespondToPermission as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      delivered: false,
      needsResume: true
    })

    const delivery = await chat.answerQuestions(convId, 'kleron-mcp:1-abc', {
      'Stack?': 'Vue 3'
    })
    expect(delivery).toBe('resume')
    expect(chat.focusedPermissions).toEqual([])
  })

  it('reports no resume needed when the decision lands in-band', async () => {
    const convId = 'conv-inband'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Grok 4.5', 'simple-icons:x', 'grok-4.5', 'cursor')

    h.emitParserEvent(
      streamEvent('agent:permission-request', term, {
        permission: {
          requestId: 'kleron-mcp:2-abc',
          toolName: 'AskUserQuestion',
          toolInput: { questions: [{ question: 'Stack?', options: [{ label: 'Vue 3' }] }] }
        }
      })
    )

    const delivery = await chat.answerQuestions(convId, 'kleron-mcp:2-abc', {
      'Stack?': 'Vue 3'
    })
    expect(delivery).toBe('delivered')
  })

  it('appends a late tool result into the completed launching message (WS31-13)', async () => {
    const convId = 'conv-A'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const msgId = chat.startAgentMessage(term, 'Muse', 'simple-icons:muse')

    h.emitParserEvent(streamEvent('turn:start', term, { sessionId: 'sess-1' }))
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'workflow',
        callId: 'run-1',
        message: 'Workflow trivial-return-one'
      })
    )
    await flushFrame()
    // Launching turn ends with the background call unsettled: the message
    // completes (and freezes) with a dangling tool-use.
    h.emitParserEvent(streamEvent('turn:end', term, {}))
    await flushFrame()
    const launched = chat.messages.find((m) => m.id === msgId)!
    expect(launched.streaming).toBe(false)
    expect(launched.parts?.map((p) => p.type)).toEqual(['tool-use'])

    // The run's terminal update arrives out-of-turn: no streaming message
    // exists, but the result belongs to the launching card by callId.
    h.emitParserEvent(
      streamEvent('agent:tool-result', term, { callId: 'run-1', content: 'late outcome' })
    )
    await flushFrame()

    const settled = chat.messages.find((m) => m.id === msgId)!
    expect(settled.streaming).toBe(false)
    expect(settled.parts?.map((p) => p.type)).toEqual(['tool-use', 'tool-result'])
    expect((settled.parts![1] as { content: string }).content).toBe('late outcome')
    // Still exactly one message — no orphan bubble was created.
    expect(chat.messages.filter((m) => m.id === msgId)).toHaveLength(1)
  })

  it('regression: ignores trailing reasoning after turn:end and stopCurrentTurn', async () => {
    const convId = 'conv-A'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Muse', 'simple-icons:muse')
    h.emitParserEvent(streamEvent('turn:start', term, { sessionId: 'sess-1' }))
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'launching' }))
    await flushFrame()
    h.emitParserEvent(streamEvent('turn:end', term, {}))
    await flushFrame()

    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'late trailing text' }))
    await flushFrame()
    expect(chat.messages).toHaveLength(1)
    expect(chat.isStreaming).toBe(false)

    // Start a new turn and stop it
    chat.startAgentMessage(term, 'Muse', 'simple-icons:muse')
    chat.stopCurrentTurn(convId)
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'trailing after stop' }))
    await flushFrame()

    expect(chat.messages).toHaveLength(2) // original + new message from startAgentMessage
    expect(chat.isStreaming).toBe(false)
  })

  it('regression: handles late tool result with cross-conversation isolation (WS31-13)', async () => {
    const convA = 'conv-A'
    const convB = 'conv-B'
    const termA = streamTerminal(convA)
    const termB = streamTerminal(convB)

    chat.currentConversationId = convA
    const msgIdA = chat.startAgentMessage(termA, 'Muse', 'simple-icons:muse')
    h.emitParserEvent(streamEvent('turn:start', termA, { sessionId: 'sess-A' }))
    h.emitParserEvent(
      streamEvent('agent:tool-use', termA, {
        toolName: 'workflow',
        callId: 'call_1',
        message: 'Workflow A'
      })
    )
    await flushFrame()
    h.emitParserEvent(streamEvent('turn:end', termA, {}))
    await flushFrame()

    // Setup conversation B with same callId
    chat.currentConversationId = convB
    const msgIdB = chat.startAgentMessage(termB, 'Muse', 'simple-icons:muse')
    h.emitParserEvent(streamEvent('turn:start', termB, { sessionId: 'sess-B' }))
    h.emitParserEvent(
      streamEvent('agent:tool-use', termB, {
        toolName: 'workflow',
        callId: 'call_1',
        message: 'Workflow B'
      })
    )
    await flushFrame()
    h.emitParserEvent(streamEvent('turn:end', termB, {}))
    await flushFrame()

    const msgA = chat.getMessagesFor(convA).find((m) => m.id === msgIdA)!
    const msgB = chat.getMessagesFor(convB).find((m) => m.id === msgIdB)!
    expect(msgA.streaming).toBe(false)
    expect(msgB.streaming).toBe(false)
    expect(msgA.parts?.map((p) => p.type)).toEqual(['tool-use'])
    expect(msgB.parts?.map((p) => p.type)).toEqual(['tool-use'])

    // Send late tool result for call_1 to conv-A (should not affect conv-B)
    h.emitParserEvent(
      streamEvent('agent:tool-result', termA, { callId: 'call_1', content: 'late outcome' })
    )
    await flushFrame()

    const updatedMsgA = chat.getMessagesFor(convA).find((m) => m.id === msgIdA)!
    expect(updatedMsgA.parts?.map((p) => p.type)).toEqual(['tool-use', 'tool-result'])
    expect((updatedMsgA.parts![1] as { content: string }).content).toBe('late outcome')
    expect(isReactive(updatedMsgA)).toBe(false)

    const unchangedMsgB = chat.getMessagesFor(convB).find((m) => m.id === msgIdB)!
    expect(unchangedMsgB.parts?.map((p) => p.type)).toEqual(['tool-use'])

    // Also verify a late result on conv-C (no matching call) never touches conv-B
    h.emitParserEvent(
      streamEvent('agent:tool-result', streamTerminal('conv-C'), {
        callId: 'call_1',
        content: 'other conv outcome'
      })
    )
    await flushFrame()
    expect(
      chat
        .getMessagesFor(convB)
        .find((m) => m.id === msgIdB)!
        .parts?.map((p) => p.type)
    ).toEqual(['tool-use'])

    await vi.waitFor(() => expect(h.api.chatUpdateMessage).toHaveBeenCalled())
    const calls = (h.api.chatUpdateMessage as ReturnType<typeof vi.fn>).mock.calls
    expect(calls.some((call) => call[0] === convA && call[1] === msgIdA)).toBe(true)
  })

  it('handles agent:background-complete for out-of-turn completion (WS31-12)', async () => {
    const convId = 'conv-A'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const msgId = chat.startAgentMessage(term, 'Muse', 'simple-icons:muse')
    h.emitParserEvent(streamEvent('turn:start', term, { sessionId: 'sess-1' }))
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'launching' }))
    await flushFrame()
    h.emitParserEvent(streamEvent('turn:end', term, {}))
    await flushFrame()

    // Background completion line (no turn active): a new bubble opens for it.
    const backgroundComplete = streamEvent('agent:background-complete', term, {
      content: 'Workflow trivial-return-one finished: workflow result: 1',
      message: 'Workflow completed'
    })
    h.emitParserEvent(backgroundComplete)
    await flushFrame()

    expect(chat.messages).toHaveLength(2) // original + background complete
    const completion = chat.messages[chat.messages.length - 1]!
    expect(completion.id).not.toBe(msgId)
    expect(completion.streaming).toBe(false)
    expect(completion.parts?.map((p) => p.type)).toEqual(['text'])
    expect((completion.parts![0] as { text: string }).text).toContain(
      'Workflow trivial-return-one finished'
    )

    const { isReactive } = await import('vue')
    expect(isReactive(completion)).toBe(false)

    await vi.waitFor(() => expect(h.api.chatAddMessage).toHaveBeenCalled())
    expect((h.api.chatAddMessage as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(convId)

    expect(chat.isStreaming).toBe(false)

    // MCQ injection should NOT occur for background complete
    const mcqContent = 'Which option do you prefer?\nA) First\nB) Second\nC) Third'
    h.emitParserEvent(
      streamEvent('agent:background-complete', term, {
        content: mcqContent,
        message: 'MCQ test'
      })
    )
    await flushFrame()

    const mcqCompletion = chat.messages[chat.messages.length - 1]!
    expect(mcqCompletion.parts?.map((p) => p.type)).toEqual(['text'])
    expect((mcqCompletion.parts![0] as { text: string }).text).toBe(mcqContent)
  })
})
