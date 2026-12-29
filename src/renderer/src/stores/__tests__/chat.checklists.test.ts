import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, flushFrame, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'

describe('Unified provider checklists → conversationTasks (WS64-5 Q11)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  function startTurn(convId: string, label = 'Agent'): { term: string; msgId: string } {
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const msgId = chat.startAgentMessage(term, label)
    return { term, msgId }
  }

  it('ingests Claude TodoWrite snapshots and suppresses tool-use + tool-result chips', async () => {
    const { term, msgId } = startTurn('conv-claude', 'Claude')

    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'TodoWrite',
        callId: 'tw-1',
        message: 'Update steps',
        toolInput: {
          todos: [
            {
              content: 'Audit stream ingest',
              activeForm: 'Auditing stream ingest',
              status: 'in_progress'
            },
            { content: 'Add unit tests', activeForm: 'Adding unit tests', status: 'pending' }
          ]
        }
      })
    )
    h.emitParserEvent(
      streamEvent('agent:tool-result', term, {
        callId: 'tw-1',
        content: 'Todos have been modified successfully'
      })
    )

    await flushFrame()

    expect(chat.getTasksFor(chat.currentConversationId)).toEqual([
      {
        id: 'snapshot:1',
        subject: 'Audit stream ingest',
        activeForm: 'Auditing stream ingest',
        status: 'in_progress'
      },
      {
        id: 'snapshot:2',
        subject: 'Add unit tests',
        activeForm: 'Adding unit tests',
        status: 'pending'
      }
    ])

    // Second TodoWrite updates statuses and replaces removed items cleanly.
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'TodoWrite',
        callId: 'tw-2',
        message: 'Update steps',
        toolInput: {
          todos: [
            { content: 'Audit stream ingest', status: 'completed' },
            { content: 'Add unit tests', status: 'in_progress' }
          ]
        }
      })
    )
    h.emitParserEvent(streamEvent('agent:tool-result', term, { callId: 'tw-2', content: 'OK' }))

    await flushFrame()

    expect(chat.getTasksFor(chat.currentConversationId)).toEqual([
      {
        id: 'snapshot:1',
        subject: 'Audit stream ingest',
        activeForm: 'Auditing stream ingest',
        status: 'completed'
      },
      {
        id: 'snapshot:2',
        subject: 'Add unit tests',
        activeForm: 'Adding unit tests',
        status: 'in_progress'
      }
    ])

    // Neither TodoWrite chip nor its OK tool-result clutters the transcript.
    const msg = chat.messages.find((m) => m.id === msgId)!
    expect(msg.parts).toEqual([])
  })

  it('ingests Antigravity update_steps payloads (raw steps and canonical TodoWrite) and normalizes statuses', async () => {
    const { term, msgId } = startTurn('conv-agy', 'Antigravity')

    // Raw `{ steps }` arriving under canonical `TodoWrite` (or direct `update_steps`).
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'TodoWrite',
        callId: 'agy-1',
        message: 'Update steps',
        toolInput: {
          steps: [
            { title: 'Read spec Q11', status: 'done' },
            { title: 'Unify checklist reducer', status: 'in_progress' },
            { title: 'Optional cleanup', status: 'skipped' },
            { title: 'Fix failing check', status: 'failed' }
          ]
        }
      })
    )
    h.emitParserEvent(streamEvent('agent:tool-result', term, { callId: 'agy-1', content: 'OK' }))

    await flushFrame()

    expect(chat.getTasksFor(chat.currentConversationId)).toEqual([
      { id: 'snapshot:1', subject: 'Read spec Q11', status: 'completed' },
      { id: 'snapshot:2', subject: 'Unify checklist reducer', status: 'in_progress' },
      { id: 'snapshot:3', subject: 'Optional cleanup', status: 'completed' },
      { id: 'snapshot:4', subject: 'Fix failing check', status: 'pending' }
    ])

    // Direct `update_steps` empty list clears the checklist cleanly.
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'update_steps',
        callId: 'agy-2',
        message: 'Update steps',
        toolInput: { steps: [] }
      })
    )
    h.emitParserEvent(streamEvent('agent:tool-result', term, { callId: 'agy-2', content: 'OK' }))

    await flushFrame()
    expect(chat.getTasksFor(chat.currentConversationId)).toEqual([])
    expect(chat.messages.find((m) => m.id === msgId)!.parts).toEqual([])
  })

  it('ingests Codex update_plan payloads and suppresses generic chips', async () => {
    const { term, msgId } = startTurn('conv-codex', 'Codex')

    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'update_plan',
        callId: 'codex-1',
        message: 'Update plan',
        toolInput: {
          explanation: 'Working through WS64-5',
          plan: [
            { step: 'Inspect parser', status: 'completed' },
            { step: 'Normalize update_plan', status: 'in_progress' },
            { step: 'Run vitest', status: 'pending' }
          ]
        }
      })
    )
    h.emitParserEvent(
      streamEvent('agent:tool-result', term, { callId: 'codex-1', content: 'Plan updated' })
    )

    await flushFrame()

    expect(chat.getTasksFor(chat.currentConversationId)).toEqual([
      { id: 'snapshot:1', subject: 'Inspect parser', status: 'completed' },
      { id: 'snapshot:2', subject: 'Normalize update_plan', status: 'in_progress' },
      { id: 'snapshot:3', subject: 'Run vitest', status: 'pending' }
    ])
    expect(chat.messages.find((m) => m.id === msgId)!.parts).toEqual([])
  })

  it('deduplicates when mixing native checklists with Kleron MCP kleron_task_create / kleron_task_update', async () => {
    const { term, msgId } = startTurn('conv-mixed', 'Antigravity')

    // 1. Agent calls MCP kleron_task_create (stream emits MCP call + handler emits TaskCreate).
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'mcp__kleron__kleron_task_create',
        callId: 'mcp-1',
        message: 'Create task: Audit adapters',
        toolInput: { subject: 'Audit adapters' }
      })
    )
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'TaskCreate',
        message: 'Task created: Audit adapters',
        toolInput: { taskId: '1', subject: 'Audit adapters' }
      })
    )
    h.emitParserEvent(
      streamEvent('agent:tool-result', term, { callId: 'mcp-1', content: '{"taskId":"1"}' })
    )

    expect(chat.getTasksFor(chat.currentConversationId)).toEqual([
      { id: '1', subject: 'Audit adapters', status: 'pending' }
    ])

    // 2. Agent then sends a native update_steps snapshot including the same task + a new one.
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'TodoWrite',
        callId: 'agy-mix-1',
        message: 'Update steps',
        toolInput: {
          steps: [
            { title: 'Audit adapters', status: 'in_progress' },
            { title: 'Write unit tests', status: 'pending' }
          ]
        }
      })
    )
    h.emitParserEvent(
      streamEvent('agent:tool-result', term, { callId: 'agy-mix-1', content: 'OK' })
    )

    // Existing id '1' is preserved so subsequent kleron_task_update(taskId: '1') keeps working.
    expect(chat.getTasksFor(chat.currentConversationId)).toEqual([
      { id: '1', subject: 'Audit adapters', status: 'in_progress' },
      { id: 'snapshot:1', subject: 'Write unit tests', status: 'pending' }
    ])

    // 3. Agent calls MCP kleron_task_create for an item already in the snapshot ('Write unit tests')
    //    plus a brand-new item ('Verify lint') — no duplicate rows and no id collision.
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'TaskCreate',
        message: 'Task created: Write unit tests',
        toolInput: { taskId: '2', subject: 'Write unit tests', activeForm: 'Writing unit tests' }
      })
    )
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'TaskCreate',
        message: 'Task created: Verify lint',
        toolInput: { taskId: '3', subject: 'Verify lint' }
      })
    )

    expect(chat.getTasksFor(chat.currentConversationId)).toEqual([
      { id: '1', subject: 'Audit adapters', status: 'in_progress' },
      {
        id: '2',
        subject: 'Write unit tests',
        activeForm: 'Writing unit tests',
        status: 'pending'
      },
      { id: '3', subject: 'Verify lint', status: 'pending' }
    ])

    // 4. MCP kleron_task_update updates id '1' cleanly and suppresses its chip/result.
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'mcp__kleron__kleron_task_update',
        callId: 'mcp-2',
        message: 'Update task → completed',
        toolInput: { taskId: '1', status: 'completed' }
      })
    )
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'TaskUpdate',
        message: 'Task 1 updated',
        toolInput: { taskId: '1', status: 'completed' }
      })
    )
    h.emitParserEvent(
      streamEvent('agent:tool-result', term, { callId: 'mcp-2', content: '{"ok":true}' })
    )

    await flushFrame()

    expect(chat.getTasksFor(chat.currentConversationId)[0]).toEqual({
      id: '1',
      subject: 'Audit adapters',
      status: 'completed'
    })
    expect(chat.messages.find((m) => m.id === msgId)!.parts).toEqual([])
  })

  it('keeps non-checklist tools and malformed TodoWrite payloads visible as chips', async () => {
    const { term, msgId } = startTurn('conv-fallback', 'Claude')

    // Malformed TodoWrite (no todos/steps/plan array) is not swallowed silently.
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'TodoWrite',
        callId: 'bad-1',
        message: 'Update steps',
        toolInput: { unexpected: true }
      })
    )
    // Bare `Task` (subagent) and kanban `kleron_task_in_review` keep their chips.
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'Task',
        callId: 'sub-1',
        message: 'Subagent'
      })
    )
    h.emitParserEvent(
      streamEvent('agent:tool-use', term, {
        toolName: 'mcp__kleron__kleron_task_in_review',
        callId: 'rev-1',
        message: 'Move card to In Review'
      })
    )

    await flushFrame()

    const parts = chat.messages.find((m) => m.id === msgId)!.parts!
    expect(parts.map((p) => (p.type === 'tool-use' ? p.toolName : p.type))).toEqual([
      'TodoWrite',
      'Task',
      'mcp__kleron__kleron_task_in_review'
    ])
    expect(chat.getTasksFor(chat.currentConversationId)).toEqual([])
  })
})
