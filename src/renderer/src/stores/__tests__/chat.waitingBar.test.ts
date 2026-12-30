import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'
import type { BackgroundTask } from '@shared/streamEvents'

// The 'Waiting on N subagents' bar is fed by getWaitingTasksFor and shows while `parked`
// (convWaitingTasks.length > 0). Clearing the parked snapshot drops the headline. It must clear as
// soon as the user sends again, since 'waiting' describes the replaced turn.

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
        pendingTasks: [subagentTask('child-1'), subagentTask('child-2')]
      })
    )

    expect(chat.getWaitingTasksFor('conv-A')).toHaveLength(2)
  })

  it('ends the wait for a task the user stopped, since no turn follows it', () => {
    const term = streamTerminal('conv-A')
    const tasks = ['t1', 't2'].map((id): BackgroundTask => ({
      ...subagentTask(id),
      stoppable: true
    }))
    const done = (task: BackgroundTask, extra: Partial<BackgroundTask>): void =>
      h.emitParserEvent(
        streamEvent('agent:task-done', term, { backgroundTask: { ...task, ...extra } })
      )
    chat.startAgentMessage(term, 'Claude')
    h.emitParserEvent(streamEvent('turn:waiting', term, { pendingTasks: tasks }))

    done(tasks[0]!, { status: 'failed', cancelled: 'running' })
    expect(chat.getWaitingTasksFor('conv-A').map((t) => t.id)).toEqual(['t2'])

    // The CLI wakes up for a task that finished, so the wait goes on until its turn starts.
    done(tasks[1]!, { status: 'done' })
    expect(chat.getWaitingTasksFor('conv-A').map((t) => t.id)).toEqual(['t2'])
  })

  // Every renderer send path calls `startAgentMessage` immediately before
  // `claudeStreamSendUser` (Chat.vue's send + retry, useKickoff's spec and
  // card kickoffs), so this one clear covers all of them.
  it('clears the parked snapshot as soon as the next turn opens its bubble', () => {
    const term = streamTerminal('conv-A')
    chat.startAgentMessage(term, 'Antigravity')
    h.emitParserEvent(
      streamEvent('turn:waiting', term, {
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
        pendingTasks: [subagentTask('child-a')]
      })
    )
    h.emitParserEvent(
      streamEvent('turn:waiting', termB, {
        pendingTasks: [subagentTask('child-b')]
      })
    )

    chat.startAgentMessage(termA, 'Antigravity')

    expect(chat.getWaitingTasksFor('conv-A')).toEqual([])
    expect(chat.getWaitingTasksFor('conv-B')).toHaveLength(1)
  })

  // A parked turn must read as not streaming: Chat.vue's queue watcher drains on the streaming
  // flag's true-to-false edge, which sends a queued message to the restart-while-parked path. If
  // turn:waiting stopped clearing the flag, queued messages would wait for the background task.
  it('a parked turn is not streaming, so the composer queue can drain into it', () => {
    const term = streamTerminal('conv-A')
    chat.startAgentMessage(term, 'Antigravity')
    expect(chat.isStreamingFor('conv-A')).toBe(true)

    h.emitParserEvent(
      streamEvent('turn:waiting', term, {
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

  // A turn parked on background work isn't over: the CLI resumes it when the task finishes. Its
  // space must keep reporting it as running, or a squad job (and a Hub dispatch) reads the parked
  // reply as the finished one.
  it('counts a parked turn as running in its space, until the session ends', async () => {
    const conv = await chat.createConversation('Orin: Test me', { spaceId: 'space:elsewhere' })
    const term = streamTerminal(conv)
    chat.startAgentMessage(term, 'Claude')
    h.emitParserEvent(
      streamEvent('turn:waiting', term, {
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
