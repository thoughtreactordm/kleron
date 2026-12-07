import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'
import type { BackgroundTask } from '@shared/streamEvents'

// ---------------------------------------------------------------------------
// The "Waiting on N subagents" bar above the composer (ChatWaitingBar, fed by
// `getWaitingTasksFor`). It must disappear the moment the user sends again:
// once a fresh turn is under way, "waiting" describes the turn that just got
// replaced, not this one. Board card 01M33VQ7 (U-03).
//
// Chat.vue renders the bar from `convWaitingTasks.length ? convWaitingTasks :
// convRunningTasks`, with `parked` bound to `convWaitingTasks.length > 0` — so
// clearing the parked snapshot is what drops the "Waiting on …" headline.
// ---------------------------------------------------------------------------

function subagentTask(id: string): BackgroundTask {
  return {
    id,
    taskType: 'subagent',
    label: 'Reviewer',
    startedAt: 1_000,
    status: 'running',
    subagent: { source: 'antigravity-native', role: 'Reviewer' }
  }
}

describe('chat store — parked waiting-bar state', () => {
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

  it('records the parked tasks a turn:waiting reports', () => {
    const term = streamTerminal('conv-A')
    chat.startAgentMessage(term, 'Antigravity')
    h.emitParserEvent(
      streamEvent('turn:waiting', term, {
        pendingTaskCount: 2,
        pendingTasks: [subagentTask('child-1'), subagentTask('child-2')]
      })
    )

    expect(chat.getWaitingTasksFor('conv-A')).toHaveLength(2)
  })

  // Every renderer send path calls `startAgentMessage` immediately before
  // `claudeStreamSendUser` (Chat.vue's send + retry, useKickoff's spec and
  // card kickoffs), so this one clear covers all of them.
  it('clears the parked snapshot as soon as the next turn opens its bubble', () => {
    const term = streamTerminal('conv-A')
    chat.startAgentMessage(term, 'Antigravity')
    h.emitParserEvent(
      streamEvent('turn:waiting', term, {
        pendingTaskCount: 1,
        pendingTasks: [subagentTask('child-1')]
      })
    )
    expect(chat.getWaitingTasksFor('conv-A')).toHaveLength(1)

    // The user sends again while the turn is still parked.
    chat.startAgentMessage(term, 'Antigravity')

    expect(chat.getWaitingTasksFor('conv-A')).toEqual([])
    // `parked` is false now, so the bar can only say "N running", never
    // "Waiting on N" — and only while the live registry still has rows.
    expect(chat.tabStatusFor('conv-A')).not.toBe('waiting')
  })

  it('clears the parked snapshot when the session ends, so the chip cannot outlive it', () => {
    const term = streamTerminal('conv-A')
    chat.startAgentMessage(term, 'Antigravity')
    h.emitParserEvent(
      streamEvent('turn:waiting', term, {
        pendingTaskCount: 1,
        pendingTasks: [subagentTask('child-1')]
      })
    )

    chat.completeAgentMessage(term, true, 'completed')

    expect(chat.getWaitingTasksFor('conv-A')).toEqual([])
  })

  it('keeps each conversation parked state independent', () => {
    const termA = streamTerminal('conv-A')
    const termB = streamTerminal('conv-B')
    chat.startAgentMessage(termA, 'Antigravity')
    chat.startAgentMessage(termB, 'Antigravity')
    h.emitParserEvent(
      streamEvent('turn:waiting', termA, {
        pendingTaskCount: 1,
        pendingTasks: [subagentTask('child-a')]
      })
    )
    h.emitParserEvent(
      streamEvent('turn:waiting', termB, {
        pendingTaskCount: 1,
        pendingTasks: [subagentTask('child-b')]
      })
    )

    chat.startAgentMessage(termA, 'Antigravity')

    expect(chat.getWaitingTasksFor('conv-A')).toEqual([])
    expect(chat.getWaitingTasksFor('conv-B')).toHaveLength(1)
  })

  // WS21-38. Chat.vue's queue watcher drains on the streaming flag's true →
  // false edge, so a parked turn must read as NOT streaming: that edge is
  // what sends a message queued during the command straight to the session's
  // restart-while-parked path. If `turn:waiting` ever stopped clearing the
  // flag, queued messages would sit until the background task finished.
  it('a parked turn is not streaming, so the composer queue can drain into it', () => {
    const term = streamTerminal('conv-A')
    chat.startAgentMessage(term, 'Antigravity')
    expect(chat.isStreamingFor('conv-A')).toBe(true)

    h.emitParserEvent(
      streamEvent('turn:waiting', term, {
        pendingTaskCount: 1,
        pendingTasks: [subagentTask('child-1')]
      })
    )

    expect(chat.isStreamingFor('conv-A')).toBe(false)
    expect(chat.getWaitingTasksFor('conv-A')).toHaveLength(1)

    // The drained message opens the next turn: streaming again, park cleared.
    chat.startAgentMessage(term, 'Antigravity')
    expect(chat.isStreamingFor('conv-A')).toBe(true)
    expect(chat.getWaitingTasksFor('conv-A')).toEqual([])
  })

  // WS37-17. A turn parked on background work isn't over: the CLI resumes it
  // when the task finishes. Its space must keep reporting it as running, or a
  // squad job (and a Hub dispatch) reads the parked reply as the finished one.
  it('counts a parked turn as running in its space, until the session ends', async () => {
    const conv = await chat.createConversation('Orin: Test me', { spaceId: 'space:elsewhere' })
    const term = streamTerminal(conv)
    chat.startAgentMessage(term, 'Claude')
    h.emitParserEvent(
      streamEvent('turn:waiting', term, {
        pendingTaskCount: 1,
        pendingTasks: [subagentTask('sleep')]
      })
    )

    expect(chat.runningTurnsIn('space:elsewhere')).toEqual([
      { id: conv, title: 'Orin: Test me', step: 'Waiting on a background task' }
    ])

    chat.completeAgentMessage(term, true, 'completed')
    expect(chat.runningTurnsIn('space:elsewhere')).toEqual([])
  })
})
