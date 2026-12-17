// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import AgentRunRow from '../AgentRunRow.vue'
import RunDuration from '../RunDuration.vue'
import WorktreeDiscardDialog from '@renderer/components/WorktreeDiscardDialog.vue'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import type { ConversationRunGroup } from '@shared/agents/run'

/**
 * A complete `ConversationRunGroup` with sensible defaults for testing.
 * Override fields as needed per test case.
 */
function makeGroup(overrides?: Partial<ConversationRunGroup>): ConversationRunGroup {
  const base: ConversationRunGroup = {
    conversationId: 'conv-1',
    title: 'Test conversation',
    agentLabel: 'Claude',
    agentIcon: undefined,
    runs: [],
    models: [],
    status: 'running',
    costUsd: 0,
    startedAt: '2026-12-11T12:00:00.000Z',
    updatedAt: '2026-12-11T12:00:10.000Z',
    worktreeId: undefined,
    branch: undefined,
    inputTokens: undefined,
    outputTokens: undefined,
    cacheReadTokens: undefined,
    cacheCreateTokens: undefined,
    toolCalls: undefined,
    toolErrors: undefined,
    busyMs: undefined,
    waitingMs: undefined,
    busySince: undefined,
    waitingSince: undefined,
    diffFiles: undefined,
    linesAdded: undefined,
    linesRemoved: undefined
  }
  return { ...base, ...overrides }
}

describe('AgentRunRow', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-11T12:00:10.000Z'))
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('live run row renders full visible content & clock ticks every second', async () => {
    const group = makeGroup({
      status: 'running',
      startedAt: '2026-12-11T12:00:00.000Z',
      updatedAt: '2026-12-11T12:00:10.000Z',
      models: ['claude-sonnet-4', 'claude-haiku'],
      costUsd: 0.42,
      branch: 'feat/perf',
      title: 'Optimize run row',
      agentLabel: 'Claude'
    })

    ;({ wrapper } = mountInApp(AgentRunRow, {
      props: { group, relativeNow: Date.parse('2026-12-11T12:00:10.000Z') }
    }))
    await nextTick()

    // Line 1: title, status dot, and initial duration
    expect(wrapper.text()).toContain('Optimize run row')
    const statusDot = wrapper.find('[role="img"][aria-label="Status: Running"]')
    expect(statusDot.exists()).toBe(true)

    // Line 2: models, cost, branch, and duration
    const line2 = wrapper.findAll('span').find((s) => s.text().includes('claude-sonnet-4'))
    expect(line2).toBeDefined()
    expect(line2?.text()).toContain('claude-sonnet-4')
    expect(line2?.text()).toContain('+1')
    expect(wrapper.text()).toContain('$0.42')
    expect(wrapper.text()).toContain('feat/perf')
    expect(wrapper.text()).toContain('10s')

    // Advance timers and verify duration updates
    await vi.advanceTimersByTimeAsync(5000)
    await nextTick()
    expect(wrapper.text()).toContain('15s')
  })

  it('finished run row renders fixed duration and relative time without ticking', async () => {
    const group = makeGroup({
      status: 'done',
      startedAt: '2026-12-11T11:55:00.000Z',
      updatedAt: '2026-12-11T11:56:30.000Z',
      title: 'Completed task',
      agentLabel: 'Claude'
    })

    ;({ wrapper } = mountInApp(AgentRunRow, {
      props: { group, relativeNow: Date.parse('2026-12-11T12:00:10.000Z') }
    }))
    await nextTick()

    // Line 1: title and status
    expect(wrapper.text()).toContain('Completed task')
    const statusDot = wrapper.find('[role="img"][aria-label="Status: Done"]')
    expect(statusDot.exists()).toBe(true)

    // Relative time should show (3m or 4m ago from updatedAt to relativeNow)
    expect(wrapper.text()).toMatch(/3m|4m/)

    // Line 2 (live-only duration/model row) should NOT be shown for finished runs
    expect(wrapper.text()).not.toContain('$0.00')
    expect(wrapper.text()).not.toContain('0s')
    expect(wrapper.text()).not.toContain('claude')

    // Advance timers; finished runs should not tick
    const initialText = wrapper.text()
    await vi.advanceTimersByTimeAsync(10000)
    await nextTick()
    expect(wrapper.text()).toBe(initialText)
  })

  it('run actions menu presence', async () => {
    const liveGroup = makeGroup({
      status: 'running',
      startedAt: '2026-12-11T12:00:00.000Z',
      updatedAt: '2026-12-11T12:00:10.000Z'
    })

    ;({ wrapper } = mountInApp(AgentRunRow, {
      props: { group: liveGroup, relativeNow: Date.parse('2026-12-11T12:00:10.000Z') }
    }))
    await nextTick()

    const liveMenu = wrapper.find('button[aria-label="Run actions"]')
    expect(liveMenu.exists()).toBe(true)
    wrapper.unmount()

    const finishedGroup = makeGroup({
      status: 'done',
      startedAt: '2026-12-11T11:55:00.000Z',
      updatedAt: '2026-12-11T11:56:30.000Z'
    })

    ;({ wrapper } = mountInApp(AgentRunRow, {
      props: { group: finishedGroup, relativeNow: Date.parse('2026-12-11T12:00:10.000Z') }
    }))
    await nextTick()

    const finishedMenu = wrapper.find('button[aria-label="Run actions"]')
    expect(finishedMenu.exists()).toBe(true)
  })

  it('isolates live ticking inside RunDuration and mounts zero per-row WorktreeDiscardDialogs', async () => {
    const group = makeGroup({
      status: 'running',
      startedAt: '2026-12-11T12:00:00.000Z',
      updatedAt: '2026-12-11T12:00:10.000Z'
    })

    ;({ wrapper } = mountInApp(AgentRunRow, {
      props: { group, relativeNow: Date.parse('2026-12-11T12:00:10.000Z') }
    }))
    await nextTick()

    const durationLeaf = wrapper.findComponent(RunDuration)
    expect(durationLeaf.exists()).toBe(true)
    expect(durationLeaf.text()).toContain('10s')
    expect(wrapper.findComponent(WorktreeDiscardDialog).exists()).toBe(false)

    await vi.advanceTimersByTimeAsync(5000)
    await nextTick()
    expect(durationLeaf.text()).toContain('15s')
    expect(wrapper.findComponent(WorktreeDiscardDialog).exists()).toBe(false)
  })
})
