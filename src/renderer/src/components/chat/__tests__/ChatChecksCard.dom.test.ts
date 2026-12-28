// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import type { CheckRun, CheckRunDetail, CheckRunSummary } from '@shared/checks'
import type { KanbanCard } from '@shared/kanban'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useAppStore } from '@renderer/stores/app'
import { useChecksStore } from '@renderer/stores/checks'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useLayoutStore } from '@renderer/stores/layout'
import { useTaskBindingsStore } from '@renderer/stores/taskBindings'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import type { RoundGroup } from '@renderer/composables/useMessageSegments'
import * as notifyErrorMod from '@renderer/utils/notifyError'
import ChatChecksCard from '../ChatChecksCard.vue'
import ChatWaitingBar from '../ChatWaitingBar.vue'
import RoundGroupView from '../RoundGroupView.vue'
import { parseCheckToolCall } from '../checkToolCard'

const PM_ROOT = '/proj/kleron'
const CONV_ID = 'conv-ws70-6'

function makeSummary(over: Partial<CheckRunSummary> = {}): CheckRunSummary {
  return {
    id: 'run-1',
    dir: '/proj/kleron/wt-ws70',
    pmRoot: PM_ROOT,
    cardId: null,
    conversationId: CONV_ID,
    trigger: 'tool',
    status: 'running',
    sharedCheckout: false,
    startedAt: Date.now() - 4000,
    checks: [
      { name: 'lint', status: 'passed', durationMs: 1200, failureCount: 0 },
      { name: 'typecheck', status: 'running' },
      { name: 'test', status: 'pending' }
    ],
    ...over
  }
}

function makeCard(over: Partial<KanbanCard> = {}): KanbanCard {
  return {
    id: 'WS70-6',
    taskId: 'WS70-6',
    title: 'Checks inline chat card',
    status: 'in-review',
    priority: 'high',
    labels: ['ws70'],
    order: 0,
    ...over
  } as KanbanCard
}

function makeDetail(summary: CheckRunSummary): CheckRunDetail {
  const run: CheckRun = {
    id: summary.id,
    dir: summary.dir,
    pmRoot: summary.pmRoot,
    cardId: summary.cardId,
    conversationId: summary.conversationId,
    trigger: summary.trigger,
    stage: 'verify',
    status: summary.status,
    sharedCheckout: summary.sharedCheckout,
    startedAt: summary.startedAt,
    finishedAt: summary.finishedAt,
    results: summary.checks.map((c) => ({
      name: c.name,
      command: `npm run ${c.name}`,
      parser: 'lines',
      blocking: 'override',
      status: c.status,
      exitCode: c.status === 'failed' ? 1 : c.status === 'passed' ? 0 : null,
      durationMs: c.durationMs,
      failures: [],
      failureCount: c.failureCount ?? 0
    }))
  }
  return { run, tails: {} }
}

describe('Checks inline chat card & live waiting-bar surface (WS70-6)', () => {
  let wrapper: VueWrapper | undefined
  let runChangedListener: ((summary: CheckRunSummary) => void) | null = null
  let api: Record<string, unknown>
  let boardCards: KanbanCard[] = []

  beforeEach(() => {
    runChangedListener = null
    boardCards = []
    api = stubWindowApi({
      onCheckRunChanged: vi.fn((cb: (summary: CheckRunSummary) => void) => {
        runChangedListener = cb
        return () => {
          runChangedListener = null
        }
      }),
      checksLatest: vi.fn(async () => ({
        pmRoot: PM_ROOT,
        hasChecks: true,
        cards: [],
        dir: null
      })),
      checksGet: vi.fn(async () => null),
      checksCancel: vi.fn(async () => true),
      checksKickBack: vi.fn(async () => true),
      kanbanGetBoard: vi.fn(async () => ({
        board: {
          version: 1,
          columns: [
            { id: 'in-progress', title: 'In Progress', order: 0 },
            { id: 'in-review', title: 'In Review', order: 1 }
          ]
        },
        cards: boardCards,
        checks: { status: 'ok', checks: [] }
      })),
      workstreamGetSnapshot: vi.fn(async () => ({
        workstreams: [],
        config: { prefix: 'WS', nextNumber: 1 }
      })),
      trackerListSnapshots: vi.fn(async () => []),
      gitStatus: vi.fn(async () => ({ ok: true, data: { files: [] } }))
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  function seedProject(): void {
    const appStore = useAppStore()
    appStore.currentProject = { path: PM_ROOT, name: 'kleron' } as typeof appStore.currentProject
  }

  function pushRun(summary: CheckRunSummary): void {
    useChecksStore()
    if (runChangedListener) {
      runChangedListener(summary)
    } else {
      useChecksStore().runs[summary.id] = summary
    }
  }

  function seedInReviewCard(card: KanbanCard = makeCard()): void {
    boardCards = [card]
    void useKanbanStore().ensureLoaded()
  }

  describe('ChatChecksCard states & interactions', () => {
    it('renders queued, running, passed, failed, and cancelled states with per-check rundown', async () => {
      const mounted = mountInApp(ChatChecksCard, {
        props: { runId: 'run-state' }
      })
      wrapper = mounted.wrapper
      seedProject()

      // Queued
      pushRun(
        makeSummary({
          id: 'run-state',
          status: 'queued',
          checks: [{ name: 'lint', status: 'pending' }]
        })
      )
      await settle()
      expect(wrapper.find('[data-checks-badge]').text()).toContain('Checks · Queued')
      expect(wrapper.find('[data-checks-cancel]').exists()).toBe(true)

      // Running
      pushRun(
        makeSummary({
          id: 'run-state',
          status: 'running',
          checks: [
            { name: 'lint', status: 'passed', durationMs: 900, failureCount: 0 },
            { name: 'typecheck', status: 'running' },
            { name: 'test', status: 'pending' }
          ]
        })
      )
      await settle()
      expect(wrapper.find('[data-checks-badge]').text()).toContain('Checks · Running')
      expect(wrapper.find('[data-check-name="lint"]').attributes('data-check-status')).toBe(
        'passed'
      )
      expect(wrapper.find('[data-check-name="typecheck"]').attributes('data-check-status')).toBe(
        'running'
      )
      expect(wrapper.find('[data-check-name="test"]').attributes('data-check-status')).toBe(
        'pending'
      )
      expect(wrapper.find('[data-checks-cancel]').exists()).toBe(true)

      // Passed
      pushRun(
        makeSummary({
          id: 'run-state',
          status: 'passed',
          startedAt: 1000,
          finishedAt: 4200,
          checks: [
            { name: 'lint', status: 'passed', durationMs: 1100, failureCount: 0 },
            { name: 'typecheck', status: 'passed', durationMs: 2100, failureCount: 0 }
          ]
        })
      )
      await settle()
      expect(wrapper.find('[data-checks-badge]').text()).toContain('Checks · Passed')
      expect(wrapper.find('[data-checks-duration]').text()).toContain('3.2s')
      expect(wrapper.find('[data-checks-cancel]').exists()).toBe(false)

      // Failed with failure count badge + timed-out + skipped
      pushRun(
        makeSummary({
          id: 'run-state',
          status: 'failed',
          startedAt: 1000,
          finishedAt: 6000,
          checks: [
            { name: 'lint', status: 'passed', durationMs: 800, failureCount: 0 },
            { name: 'typecheck', status: 'failed', durationMs: 2300, failureCount: 3 },
            { name: 'test', status: 'timed-out', durationMs: 2900, failureCount: 0 },
            { name: 'build', status: 'skipped' }
          ]
        })
      )
      await settle()
      expect(wrapper.find('[data-checks-badge]').text()).toContain('Checks · 2 failed')
      expect(wrapper.find('[data-check-failure-badge]').text()).toContain('3 failures')
      expect(wrapper.find('[data-check-name="test"]').text()).toContain('Timed out')
      expect(wrapper.find('[data-check-name="build"]').text()).toContain('Skipped')

      // Cancelled
      pushRun(
        makeSummary({
          id: 'run-state',
          status: 'cancelled',
          startedAt: 1000,
          finishedAt: 2500,
          checks: [{ name: 'lint', status: 'cancelled' }]
        })
      )
      await settle()
      expect(wrapper.find('[data-checks-badge]').text()).toContain('Checks · Cancelled')
      expect(wrapper.find('[data-checks-cancel]').exists()).toBe(false)
    })

    it('opens the Checks panel focused on runId when clicking the Checks badge', async () => {
      const mounted = mountInApp(ChatChecksCard, {
        props: { runId: 'run-open-1' }
      })
      wrapper = mounted.wrapper
      seedProject()
      const checksStore = useChecksStore()
      const layoutStore = useLayoutStore()
      const ensurePanelSpy = vi.spyOn(layoutStore, 'ensurePanel').mockImplementation(() => {})
      pushRun(makeSummary({ id: 'run-open-1', status: 'passed', finishedAt: Date.now() }))
      await settle()

      await wrapper.find('[data-checks-badge]').trigger('click')
      expect(checksStore.selectedRunId).toBe('run-open-1')
      expect(ensurePanelSpy).toHaveBeenCalledWith('checks')
    })

    it('cancels a verify run keeping In Review by default and supports Kick back to In Progress', async () => {
      const mounted = mountInApp(ChatChecksCard, {
        props: { runId: 'run-verify-1' }
      })
      wrapper = mounted.wrapper
      seedProject()
      seedInReviewCard(makeCard({ taskId: 'WS70-6', status: 'in-review' }))

      pushRun(
        makeSummary({
          id: 'run-verify-1',
          cardId: 'WS70-6',
          trigger: 'verify',
          status: 'running'
        })
      )
      await settle()

      // Bound card chip and split cancel menu are present for an In Review verify run.
      expect(wrapper.find('[data-checks-card-chip]').text()).toContain('Checks inline chat card')
      expect(wrapper.find('[data-checks-cancel-menu]').exists()).toBe(true)

      // Default Cancel keeps card in In Review (`kickBack: false`).
      await wrapper.find('[data-checks-cancel]').trigger('click')
      await settle()
      expect(api.checksCancel).toHaveBeenCalledWith(PM_ROOT, 'run-verify-1', { kickBack: false })

      // Opening the split cancel menu offers "Cancel & kick back to In Progress" (`kickBack: true`).
      await wrapper.find('[data-checks-cancel-menu]').trigger('click')
      await settle()
      const kickBackItem = Array.from(document.body.querySelectorAll('[role="menuitem"]')).find(
        (el) => el.textContent?.includes('Cancel & kick back to In Progress')
      ) as HTMLElement | undefined
      expect(kickBackItem).toBeDefined()
      kickBackItem!.click()
      await settle()
      expect(api.checksCancel).toHaveBeenCalledWith(PM_ROOT, 'run-verify-1', { kickBack: true })

      // Once cancelled, the card also offers a standalone "Kick back to In Progress" button.
      pushRun(
        makeSummary({
          id: 'run-verify-1',
          cardId: 'WS70-6',
          trigger: 'verify',
          status: 'cancelled',
          finishedAt: Date.now()
        })
      )
      await settle()
      const kickBackBtn = wrapper.find('[data-checks-kick-back]')
      expect(kickBackBtn.exists()).toBe(true)
      await kickBackBtn.trigger('click')
      await settle()
      expect(api.checksKickBack).toHaveBeenCalledWith(PM_ROOT, 'run-verify-1')
    })

    it('reports cancel and kick-back failures through notifyError', async () => {
      const notifySpy = vi.spyOn(notifyErrorMod, 'notifyError').mockImplementation(() => {})
      api.checksCancel = vi.fn(async () => {
        throw new Error('cancel ipc boom')
      })
      api.checksKickBack = vi.fn(async () => false)

      const mounted = mountInApp(ChatChecksCard, {
        props: { runId: 'run-err' }
      })
      wrapper = mounted.wrapper
      seedProject()
      seedInReviewCard(makeCard({ taskId: 'WS70-6', status: 'in-review' }))
      pushRun(
        makeSummary({ id: 'run-err', cardId: 'WS70-6', trigger: 'verify', status: 'running' })
      )
      await settle()

      await wrapper.find('[data-checks-cancel]').trigger('click')
      await settle()
      expect(notifySpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Couldn't cancel the check run" })
      )

      pushRun(
        makeSummary({
          id: 'run-err',
          cardId: 'WS70-6',
          trigger: 'verify',
          status: 'cancelled',
          finishedAt: Date.now()
        })
      )
      await settle()
      await wrapper.find('[data-checks-kick-back]').trigger('click')
      await settle()
      expect(notifySpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Couldn't kick card back to In Progress" })
      )
    })

    it('preserves completed rundown from persisted tool result on reload and hydrates historical detail', async () => {
      const persisted = makeSummary({
        id: 'run-hist-1',
        status: 'failed',
        startedAt: 1000,
        finishedAt: 3500,
        checks: [
          { name: 'lint', status: 'passed', durationMs: 1000, failureCount: 0 },
          { name: 'typecheck', status: 'failed', durationMs: 1500, failureCount: 2 }
        ]
      })
      api.checksGet = vi.fn(async () => makeDetail(persisted))

      const fallback = parseCheckToolCall(
        { toolName: 'kleron_run_checks' },
        {
          content: JSON.stringify({
            runId: 'run-hist-1',
            status: 'running',
            checks: [{ name: 'lint', status: 'passed' }]
          })
        }
      )!

      const mounted = mountInApp(ChatChecksCard, {
        props: { runId: 'run-hist-1', fallback }
      })
      wrapper = mounted.wrapper
      seedProject()
      const checksStore = useChecksStore()
      const layoutStore = useLayoutStore()
      const ensurePanelSpy = vi.spyOn(layoutStore, 'ensurePanel').mockImplementation(() => {})

      await settle()
      expect(api.checksGet).toHaveBeenCalledWith(PM_ROOT, 'run-hist-1')
      expect(wrapper.find('[data-checks-badge]').text()).toContain('Checks · 1 failed')
      expect(wrapper.find('[data-check-failure-badge]').text()).toContain('2 failures')

      await wrapper.find('[data-checks-badge]').trigger('click')
      expect(checksStore.selectedRunId).toBe('run-hist-1')
      expect(ensurePanelSpy).toHaveBeenCalledWith('checks')
    })

    it('falls back cleanly to persisted tool result when checksGet returns null', async () => {
      const fallback = parseCheckToolCall(
        { toolName: 'kleron_task_in_review' },
        {
          content: JSON.stringify({
            taskId: 'WS70-6',
            title: 'Checks inline chat card',
            status: 'in-review',
            runId: 'run-persisted-only',
            checkRun: {
              runId: 'run-persisted-only',
              status: 'passed',
              startedAt: 1000,
              finishedAt: 2800,
              checks: [
                { name: 'lint', status: 'passed', durationMs: 800, failureCount: 0 },
                { name: 'typecheck', status: 'passed', durationMs: 1000, failureCount: 0 }
              ]
            }
          })
        }
      )!

      const mounted = mountInApp(ChatChecksCard, {
        props: { runId: 'run-persisted-only', fallback }
      })
      wrapper = mounted.wrapper
      seedProject()
      const checksStore = useChecksStore()
      const layoutStore = useLayoutStore()
      const ensurePanelSpy = vi.spyOn(layoutStore, 'ensurePanel').mockImplementation(() => {})
      await settle()

      expect(wrapper.find('[data-checks-badge]').text()).toContain('Checks · Passed')
      expect(wrapper.find('[data-checks-duration]').text()).toContain('1.8s')
      expect(wrapper.find('[data-check-name="lint"]').exists()).toBe(true)
      expect(wrapper.find('[data-check-name="typecheck"]').exists()).toBe(true)

      await wrapper.find('[data-checks-badge]').trigger('click')
      expect(checksStore.selectedRunId).toBe('run-persisted-only')
      expect(ensurePanelSpy).toHaveBeenCalledWith('checks')
    })
  })

  describe('RoundGroupView check tool detection', () => {
    function mountRoundGroup(group: RoundGroup): VueWrapper {
      const Host = defineComponent({
        setup() {
          provideChatConversation(computed(() => CONV_ID))
          return () => h(RoundGroupView, { group, streaming: true })
        }
      })
      const mounted = mountInApp(Host)
      wrapper = mounted.wrapper
      return wrapper
    }

    it('renders ChatChecksCard for kleron_run_checks with live store correlation', async () => {
      const w = mountRoundGroup({
        kind: 'tool-card',
        toolUse: {
          type: 'tool-use',
          toolName: 'mcp__kleron__kleron_run_checks',
          summary: 'Run checks',
          callId: 'call-1'
        },
        thinking: []
      })
      seedProject()
      pushRun(makeSummary({ id: 'run-live-1', conversationId: CONV_ID, status: 'running' }))
      await settle()

      expect(w.find('[data-run-id="run-live-1"]').exists()).toBe(true)
      expect(w.find('[data-checks-badge]').text()).toContain('Checks · Running')
    })

    it('renders ChatChecksCard for kleron_task_in_review only when checks start', async () => {
      const w = mountRoundGroup({
        kind: 'tool-card',
        toolUse: {
          type: 'tool-use',
          toolName: 'kleron_task_in_review',
          summary: 'Move to In Review',
          callId: 'call-2'
        },
        result: {
          type: 'tool-result',
          callId: 'call-2',
          content: JSON.stringify({
            taskId: 'WS70-6',
            title: 'Checks inline chat card',
            status: 'in-review',
            runId: 'run-verify-handoff',
            checkRun: { runId: 'run-verify-handoff', status: 'running' }
          })
        },
        thinking: []
      })
      seedProject()
      await settle()
      expect(w.find('[data-run-id="run-verify-handoff"]').exists()).toBe(true)
      expect(w.find('[data-checks-badge]').text()).toContain('Checks · Running')
    })

    it('keeps plain ChatToolCard for kleron_task_in_review when no checks are configured', async () => {
      const w = mountRoundGroup({
        kind: 'tool-card',
        toolUse: {
          type: 'tool-use',
          toolName: 'kleron_task_in_review',
          summary: 'Move to In Review',
          callId: 'call-3'
        },
        result: {
          type: 'tool-result',
          callId: 'call-3',
          content: JSON.stringify({
            taskId: 'WS70-6',
            title: 'Checks inline chat card',
            status: 'in-review'
          })
        },
        thinking: []
      })
      seedProject()
      await settle()
      expect(w.find('[data-checks-badge]').exists()).toBe(false)
      expect(w.find('.chat-card').exists()).toBe(true)
    })
  })

  describe('ChatWaitingBar live Checks row', () => {
    it('shows running and queued check runs even when no background tasks exist (C4 slow path)', async () => {
      const mounted = mountInApp(ChatWaitingBar, {
        props: { tasks: [], conversationId: CONV_ID }
      })
      wrapper = mounted.wrapper
      seedProject()
      const checksStore = useChecksStore()
      const layoutStore = useLayoutStore()
      const ensurePanelSpy = vi.spyOn(layoutStore, 'ensurePanel').mockImplementation(() => {})

      pushRun(
        makeSummary({
          id: 'run-slow-1',
          conversationId: CONV_ID,
          status: 'running',
          startedAt: Date.now() - 12_000,
          checks: [
            { name: 'lint', status: 'passed', durationMs: 2000, failureCount: 0 },
            { name: 'typecheck', status: 'running' },
            { name: 'test', status: 'pending' }
          ]
        })
      )
      pushRun(
        makeSummary({
          id: 'run-queued-2',
          conversationId: CONV_ID,
          status: 'queued',
          startedAt: Date.now() - 1000,
          checks: [{ name: 'lint', status: 'pending' }]
        })
      )
      // Unrelated conversation's run must not appear.
      pushRun(
        makeSummary({
          id: 'run-other-conv',
          conversationId: 'other-conv',
          status: 'running'
        })
      )
      await settle()

      expect(wrapper.find('[data-waiting-checks]').exists()).toBe(true)
      expect(wrapper.find('[data-waiting-check-run="run-other-conv"]').exists()).toBe(false)

      const runningRow = wrapper.find('[data-waiting-check-run="run-slow-1"]')
      expect(runningRow.find('[data-checks-badge]').text()).toBe(
        'Checks · 1/3 passed · typecheck running'
      )
      expect(runningRow.find('[data-waiting-check-elapsed]').exists()).toBe(true)

      const queuedRow = wrapper.find('[data-waiting-check-run="run-queued-2"]')
      expect(queuedRow.find('[data-checks-badge]').text()).toBe('Checks queued')

      // Clicking badge opens the Checks panel focused on that run.
      await runningRow.find('[data-checks-badge]').trigger('click')
      expect(checksStore.selectedRunId).toBe('run-slow-1')
      expect(ensurePanelSpy).toHaveBeenCalledWith('checks')
    })

    it('matches runs via bound card and supports Cancel + Kick back to In Progress', async () => {
      const mounted = mountInApp(ChatWaitingBar, {
        props: { tasks: [], conversationId: CONV_ID }
      })
      wrapper = mounted.wrapper
      seedProject()
      seedInReviewCard(makeCard({ taskId: 'WS70-6', status: 'in-review' }))

      const bindings = useTaskBindingsStore()
      bindings.bindings = [
        {
          taskId: 'WS70-6',
          worktreeId: 'wt-1',
          conversationId: CONV_ID,
          createdAt: new Date().toISOString()
        }
      ]

      // Run carries cardId without conversationId — still matched via bound card.
      pushRun(
        makeSummary({
          id: 'run-bound-1',
          conversationId: null,
          cardId: 'WS70-6',
          trigger: 'verify',
          status: 'running'
        })
      )
      await settle()

      const row = wrapper.find('[data-waiting-check-run="run-bound-1"]')
      expect(row.exists()).toBe(true)
      expect(row.find('[data-waiting-check-cancel-menu]').exists()).toBe(true)

      await row.find('[data-waiting-check-cancel]').trigger('click')
      await settle()
      expect(api.checksCancel).toHaveBeenCalledWith(PM_ROOT, 'run-bound-1', { kickBack: false })

      await row.find('[data-waiting-check-cancel-menu]').trigger('click')
      await settle()
      const kickBackItem = Array.from(document.body.querySelectorAll('[role="menuitem"]')).find(
        (el) => el.textContent?.includes('Cancel & kick back to In Progress')
      ) as HTMLElement | undefined
      expect(kickBackItem).toBeDefined()
      kickBackItem!.click()
      await settle()
      expect(api.checksCancel).toHaveBeenCalledWith(PM_ROOT, 'run-bound-1', { kickBack: true })
    })

    it('reports waiting-bar cancel errors via notifyError', async () => {
      const notifySpy = vi.spyOn(notifyErrorMod, 'notifyError').mockImplementation(() => {})
      api.checksCancel = vi.fn(async () => {
        throw new Error('waiting cancel failed')
      })

      const mounted = mountInApp(ChatWaitingBar, {
        props: { tasks: [], conversationId: CONV_ID }
      })
      wrapper = mounted.wrapper
      seedProject()
      pushRun(makeSummary({ id: 'run-cancel-err', conversationId: CONV_ID, status: 'running' }))
      await settle()

      await wrapper.find('[data-waiting-check-cancel]').trigger('click')
      await settle()
      expect(notifySpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Couldn't cancel the check run" })
      )
    })
  })
})
