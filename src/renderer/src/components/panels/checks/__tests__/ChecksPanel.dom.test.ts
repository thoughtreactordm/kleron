import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import type { CheckLogChunk, CheckRun, CheckRunDetail, CheckRunSummary } from '@shared/checks'
import ChecksPanel from '@renderer/components/panels/checks/ChecksPanel.vue'
import CheckRunChip from '@renderer/components/shared/CheckRunChip.vue'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { useAppStore } from '@renderer/stores/app'
import { useChecksStore } from '@renderer/stores/checks'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useLayoutStore } from '@renderer/stores/layout'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const openFileMock = vi.fn(async () => true)
vi.mock('@renderer/composables/useEditorPanel', () => ({
  useEditorPanel: () => ({ openFile: openFileMock })
}))

const sendOrQueueMock = vi.fn(async () => {})
vi.mock('@renderer/composables/useChatSend', () => ({
  useChatSend: () => ({ sendOrQueue: sendOrQueueMock })
}))

let resizeCallback: ((entries: Array<{ contentRect: { width: number } }>) => void) | null = null
vi.mock('@vueuse/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vueuse/core')>()
  return {
    ...actual,
    useResizeObserver: (
      _target: unknown,
      cb: (entries: Array<{ contentRect: { width: number } }>) => void
    ) => {
      resizeCallback = cb
      return { stop: () => {} }
    }
  }
})

const PM_ROOT = '/proj/kleron'

function makeSummary(over: Partial<CheckRunSummary> = {}): CheckRunSummary {
  return {
    id: 'run-1',
    dir: '/proj/kleron/wt-ws70',
    pmRoot: PM_ROOT,
    cardId: 'card-1',
    status: 'failed',
    sharedCheckout: false,
    startedAt: 1_700_000_000_000,
    finishedAt: 1_700_000_005_000,
    trigger: 'verify',
    checks: [
      { name: 'typecheck', status: 'failed', durationMs: 2200, failureCount: 1 },
      { name: 'lint', status: 'passed', durationMs: 1100, failureCount: 0 }
    ],
    ...over
  }
}

function makeDetail(summary: CheckRunSummary, tails: Record<string, string> = {}): CheckRunDetail {
  const run: CheckRun = {
    id: summary.id,
    dir: summary.dir,
    pmRoot: summary.pmRoot,
    cardId: summary.cardId,
    stage: 'verify',
    status: summary.status,
    sharedCheckout: summary.sharedCheckout,
    startedAt: summary.startedAt,
    finishedAt: summary.finishedAt,
    durationMs: summary.finishedAt ? summary.finishedAt - summary.startedAt : undefined,
    trigger: summary.trigger,
    cancelReason: summary.cancelReason,
    results: summary.checks.map((c) => ({
      name: c.name,
      command: `npm run ${c.name}`,
      parser: 'lines',
      blocking: 'override',
      status: c.status,
      exitCode: c.status === 'failed' ? 1 : c.status === 'passed' ? 0 : null,
      durationMs: c.durationMs,
      failureCount: c.failureCount ?? 0,
      failures:
        c.status === 'failed'
          ? [
              {
                file: 'src/shared/checks.ts',
                line: 42,
                column: 7,
                code: 'TS2322',
                message: 'Type mismatch'
              }
            ]
          : []
    }))
  }
  return { run, tails }
}

describe('ChecksPanel & CheckRunChip (WS70-5)', () => {
  let wrapper: VueWrapper | undefined
  let logChunkHandler: ((payload: CheckLogChunk) => void) | null = null
  let api: Record<string, unknown>

  beforeEach(() => {
    openFileMock.mockClear()
    sendOrQueueMock.mockClear()
    logChunkHandler = null
    resizeCallback = null
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    document.body.innerHTML = ''
  })

  function makeBoardStub(
    cards: Array<{ taskId: string; title: string; status: string }> = []
  ): Record<string, unknown> {
    return {
      kanbanGetBoard: vi.fn(async () => ({
        board: {
          version: 1,
          columns: [
            { id: 'in-progress', title: 'In Progress', order: 0 },
            { id: 'in-review', title: 'In Review', order: 1 }
          ]
        },
        cards: cards.map((c) => ({
          taskId: c.taskId,
          title: c.title,
          status: c.status,
          order: 0,
          body: '',
          labels: [],
          dependsOn: []
        })),
        checks: { status: 'ok', checks: [] }
      })),
      workstreamGetSnapshot: vi.fn(async () => ({
        workstreams: [],
        config: { prefix: 'WS', nextNumber: 1 }
      })),
      trackerListSnapshots: vi.fn(async () => [])
    }
  }

  function seedProject(pinia: ReturnType<typeof createPinia>): void {
    setActivePinia(pinia)
    const app = useAppStore()
    app.currentProject = { path: PM_ROOT, name: 'kleron' } as never
  }

  it('renders In Flight and History runs, streams pushed chunks without polling, and clicks failures open in Editor', async () => {
    const runningRun = makeSummary({
      id: 'run-live',
      status: 'running',
      finishedAt: undefined,
      checks: [{ name: 'typecheck', status: 'running', failureCount: 0 }]
    })
    const failedRun = makeSummary({ id: 'run-hist', status: 'failed' })

    const details: Record<string, CheckRunDetail> = {
      'run-live': makeDetail(runningRun, { typecheck: 'initial output\n' }),
      'run-hist': makeDetail(failedRun, {
        typecheck: 'src/shared/checks.ts:42:7 error TS2322\n',
        lint: 'all clean\n'
      })
    }

    const checksSubscribeLog = vi.fn(async () => ({ snapshot: 'initial output\n' }))
    const checksUnsubscribeLog = vi.fn()
    const checksCancel = vi.fn(async () => true)

    api = stubWindowApi({
      ...makeBoardStub([{ taskId: 'card-1', title: 'WS70-5 Checks panel', status: 'in-review' }]),
      checksLatest: vi.fn(async () => ({
        pmRoot: PM_ROOT,
        hasChecks: true,
        cards: [runningRun, failedRun],
        dir: runningRun
      })),
      checksList: vi.fn(async () => [runningRun, failedRun]),
      checksGet: vi.fn(async (_pmRoot: string, runId: string) => details[runId] ?? null),
      checksSubscribeLog,
      checksUnsubscribeLog,
      checksCancel,
      onCheckLogChunk: vi.fn((cb: (payload: CheckLogChunk) => void) => {
        logChunkHandler = cb
        return () => {
          logChunkHandler = null
        }
      })
    })

    const pinia = createPinia()
    seedProject(pinia)
    ;({ wrapper } = mountInApp(ChecksPanel, { pinia }))
    await settle(6)

    // Both sections render and live log subscription receives initial snapshot + pushed chunks.
    expect(document.body.textContent).toContain('In Flight')
    expect(document.body.textContent).toContain('History')
    expect(checksSubscribeLog).toHaveBeenCalledWith(PM_ROOT, 'run-live', 'typecheck')
    expect(document.querySelector('[data-check-log]')?.textContent).toContain('initial output')

    logChunkHandler?.({ runId: 'run-live', checkName: 'typecheck', chunk: 'pushed chunk!\n' })
    await new Promise((r) => setTimeout(r, 30))
    await settle()
    expect(document.querySelector('[data-check-log]')?.textContent).toContain('pushed chunk!')

    // Cancel active run invokes checks:cancel.
    const cancelBtn = [...document.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Cancel'
    )
    expect(cancelBtn).toBeTruthy()
    cancelBtn!.click()
    await settle()
    expect(checksCancel).toHaveBeenCalledWith(PM_ROOT, 'run-live', { kickBack: false })

    // Switching to historical failed run unsubscribes from live log and shows clickable file:line failure.
    const histRow = document.querySelector<HTMLButtonElement>('[data-run-id="run-hist"] button')
    expect(histRow).toBeTruthy()
    histRow!.click()
    await settle(6)
    expect(checksUnsubscribeLog).toHaveBeenCalledWith('run-live')

    const failureLink = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('src/shared/checks.ts:42:7')
    )
    expect(failureLink).toBeTruthy()
    failureLink!.click()
    await settle()
    expect(openFileMock).toHaveBeenCalledWith('src/shared/checks.ts', {
      line: 42,
      column: 7,
      roots: [failedRun.dir, PM_ROOT]
    })
  })

  it('distills test counts, folds boilerplate noise, and filters to Issues', async () => {
    const passedRun = makeSummary({
      id: 'run-distill',
      status: 'passed',
      checks: [{ name: 'test', status: 'passed', durationMs: 3200, failureCount: 0 }]
    })
    const noisyLog = [
      '(node:42) ExperimentalWarning: localStorage is not available',
      ' ✓ unit src/a.test.ts (5 tests) 10ms',
      'WARN slow test detected',
      ' Test Files  1 passed (1)',
      '      Tests  5 passed (5)'
    ].join('\n')

    api = stubWindowApi({
      ...makeBoardStub(),
      checksLatest: vi.fn(async () => ({
        pmRoot: PM_ROOT,
        hasChecks: true,
        cards: [passedRun],
        dir: passedRun
      })),
      checksList: vi.fn(async () => [passedRun]),
      checksGet: vi.fn(async () => makeDetail(passedRun, { test: noisyLog }))
    })

    const pinia = createPinia()
    seedProject(pinia)
    ;({ wrapper } = mountInApp(ChecksPanel, { pinia }))
    await settle(6)

    // Distilled overview shows file/test counts and folds boilerplate by default.
    expect(document.body.textContent).toContain('1/1 files')
    expect(document.body.textContent).toContain('5 passed')
    expect(document.body.textContent).toContain('1 noisy line hidden')
    expect(document.querySelector('[data-check-log]')?.textContent).not.toContain(
      'ExperimentalWarning'
    )

    // Issues tab shows only warning/error lines (Reka TabsTrigger activates on mousedown).
    const issuesBtn = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes('Issues')
    )
    expect(issuesBtn).toBeTruthy()
    issuesBtn!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    issuesBtn!.click()
    await settle()
    const logText = document.querySelector('[data-check-log]')?.textContent ?? ''
    expect(logText).toContain('WARN slow test detected')
    expect(logText).not.toContain('src/a.test.ts')
  })

  it('offers Kick back to In Progress on a cancelled verify run whose card is still in In Review', async () => {
    const cancelledRun = makeSummary({
      id: 'run-cancelled',
      status: 'cancelled',
      cancelReason: 'user',
      trigger: 'verify',
      checks: [{ name: 'lint', status: 'cancelled', failureCount: 0 }]
    })
    const checksKickBack = vi.fn(async () => true)

    api = stubWindowApi({
      ...makeBoardStub([{ taskId: 'card-1', title: 'Verify card', status: 'in-review' }]),
      checksLatest: vi.fn(async () => ({
        pmRoot: PM_ROOT,
        hasChecks: true,
        cards: [cancelledRun],
        dir: cancelledRun
      })),
      checksList: vi.fn(async () => [cancelledRun]),
      checksGet: vi.fn(async () => makeDetail(cancelledRun, { lint: 'cancelled' })),
      checksKickBack
    })

    const pinia = createPinia()
    seedProject(pinia)
    ;({ wrapper } = mountInApp(ChecksPanel, { pinia }))
    await settle(6)

    const kickBackBtn = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Kick back to In Progress')
    )
    expect(kickBackBtn).toBeTruthy()
    kickBackBtn!.click()
    await settle()
    expect(checksKickBack).toHaveBeenCalledWith(PM_ROOT, 'run-cancelled')
  })

  it('clicking CheckRunChip selects the run and opens the Checks panel (never Terminal)', async () => {
    api = stubWindowApi({
      checksLatest: vi.fn(async () => ({
        pmRoot: PM_ROOT,
        hasChecks: true,
        cards: [],
        dir: null
      }))
    })
    const run = makeSummary({ id: 'run-chip-1', status: 'passed' })
    const pinia = createPinia()
    setActivePinia(pinia)
    const layout = useLayoutStore()
    const ensurePanelSpy = vi.spyOn(layout, 'ensurePanel').mockImplementation(() => {})
    const checksStore = useChecksStore()

    ;({ wrapper } = mountInApp(CheckRunChip, { props: { run }, pinia }))
    await settle()

    const chip = document.querySelector<HTMLButtonElement>('button')
    expect(chip).toBeTruthy()
    chip!.click()
    await settle()

    expect(checksStore.selectedRunId).toBe('run-chip-1')
    expect(ensurePanelSpy).toHaveBeenCalledWith('checks')
    expect(api.checksLog).toBeUndefined()
  })

  it('switches to slim sidebar mode below 42rem and expands into a wider panel group on click', async () => {
    const failedRun = makeSummary({ id: 'run-slim-1', status: 'failed' })
    api = stubWindowApi({
      ...makeBoardStub([{ taskId: 'card-1', title: 'Slim card', status: 'in-review' }]),
      checksLatest: vi.fn(async () => ({
        pmRoot: PM_ROOT,
        hasChecks: true,
        cards: [failedRun],
        dir: failedRun
      })),
      checksList: vi.fn(async () => [failedRun]),
      checksGet: vi.fn(async () => makeDetail(failedRun, { typecheck: 'err\n' }))
    })

    const pinia = createPinia()
    seedProject(pinia)
    const layout = useLayoutStore()
    const expandSpy = vi.spyOn(layout, 'expandPanelToWiderGroup').mockReturnValue(true)

    ;({ wrapper } = mountInApp(ChecksPanel, { pinia }))
    await settle(6)

    // Simulate docking Checks into a 280px slim rail (< 42rem = 672px).
    resizeCallback?.([{ contentRect: { width: 280 } }])
    await settle()

    expect(document.querySelector('[data-checks-mode="slim"]')).toBeTruthy()
    expect(document.querySelector('[data-check-log]')).toBeNull()
    expect(document.querySelector('[data-slim-checks]')?.textContent).toContain('typecheck')
    expect(document.querySelector('[data-slim-checks]')?.textContent).toContain('(1)')

    // Clicking a run selects it and requests moving the Checks panel into a wider group.
    const rowBtn = document.querySelector<HTMLButtonElement>('[data-run-id="run-slim-1"] button')
    expect(rowBtn).toBeTruthy()
    rowBtn!.click()
    await settle()

    expect(useChecksStore().selectedRunId).toBe('run-slim-1')
    expect(expandSpy).toHaveBeenCalledWith('checks', 42 * 16)
  })

  it('drags ChecksRunRow to pin concise context in chat and hydrates detail on drop', async () => {
    const failedRun = makeSummary({ id: 'run-drag-1', status: 'failed' })
    const checksGet = vi.fn(async () =>
      makeDetail(failedRun, {
        typecheck: 'src/shared/checks.ts:42:7 error TS2322\n',
        lint: 'passing lint noise\n'
      })
    )

    api = stubWindowApi({
      ...makeBoardStub([{ taskId: 'card-1', title: 'Drag checks card', status: 'in-review' }]),
      checksLatest: vi.fn(async () => ({
        pmRoot: PM_ROOT,
        hasChecks: true,
        cards: [failedRun],
        dir: failedRun
      })),
      checksList: vi.fn(async () => [failedRun]),
      checksGet
    })

    const pinia = createPinia()
    seedProject(pinia)
    ;({ wrapper } = mountInApp(ChecksPanel, { pinia }))
    await settle(6)

    const row = document.querySelector<HTMLElement>('[data-run-id="run-drag-1"]')
    expect(row).toBeTruthy()
    expect(row!.getAttribute('draggable')).toBe('true')

    const transferred = new Map<string, string>()
    const dragEvent = new Event('dragstart', { bubbles: true, cancelable: true }) as DragEvent
    Object.defineProperty(dragEvent, 'dataTransfer', {
      value: {
        effectAllowed: '',
        setData: (type: string, data: string) => transferred.set(type, data)
      }
    })
    row!.dispatchEvent(dragEvent)

    const rawCard = transferred.get(CONTEXT_CARD_MIME)
    expect(rawCard).toBeTruthy()
    const card = JSON.parse(rawCard!)
    expect(card.type).toBe('check-run')
    expect(card.title).toBe('Drag checks card (failed)')

    // Adding an unhydrated dropped card into contextCardsStore hydrates structured failures automatically.
    const contextStore = useContextCardsStore()
    contextStore.add({
      ...card,
      id: 'check-run-unhydrated-test',
      content: 'summary only',
      source: { ...card.source, metadata: { ...card.source.metadata, needsDetail: true } }
    })
    await settle(6)

    const pinned = contextStore.cards.find((c) => c.id === 'check-run-unhydrated-test')
    expect(String(pinned?.content)).toContain('src/shared/checks.ts:42:7 [TS2322] Type mismatch')
    expect(String(pinned?.content)).not.toContain('passing lint noise')
  })

  it('opens ChecksRunRow context menu for Pin to Chat, Copy, Cancel, and Delete', async () => {
    const runningRun = makeSummary({
      id: 'run-menu-live',
      status: 'running',
      finishedAt: undefined,
      trigger: 'manual',
      cardId: null,
      checks: [{ name: 'typecheck', status: 'running', failureCount: 0 }]
    })
    const failedRun = makeSummary({ id: 'run-menu-hist', status: 'failed' })
    const checksCancel = vi.fn(async () => true)
    const checksDelete = vi.fn(async () => true)
    const clipboardWriteText = vi.fn(async () => true)

    api = stubWindowApi({
      ...makeBoardStub([{ taskId: 'card-1', title: 'Menu card', status: 'in-review' }]),
      checksLatest: vi.fn(async () => ({
        pmRoot: PM_ROOT,
        hasChecks: true,
        cards: [runningRun, failedRun],
        dir: runningRun
      })),
      checksList: vi.fn(async () => [runningRun, failedRun]),
      checksGet: vi.fn(async (_pmRoot: string, runId: string) =>
        runId === 'run-menu-live' ? makeDetail(runningRun) : makeDetail(failedRun)
      ),
      checksSubscribeLog: vi.fn(async () => ({ snapshot: '' })),
      checksCancel,
      checksDelete,
      clipboardWriteText
    })

    const pinia = createPinia()
    seedProject(pinia)
    ;({ wrapper } = mountInApp(ChecksPanel, { pinia }))
    await settle(6)

    async function openMenuOn(runId: string): Promise<HTMLElement[]> {
      const row = document.querySelector<HTMLElement>(`[data-run-id="${runId}"]`)
      expect(row).toBeTruthy()
      row!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      await settle(4)
      return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    }

    // In-flight row exposes Pin to Chat, Copy, Cancel, and Delete.
    let items = await openMenuOn('run-menu-live')
    const liveLabels = items.map((el) => el.textContent?.trim())
    expect(liveLabels).toContain('Pin to Chat')
    expect(liveLabels).toContain('Copy')
    expect(liveLabels).toContain('Cancel')
    expect(liveLabels).toContain('Delete')

    items.find((el) => el.textContent?.trim() === 'Cancel')!.click()
    await settle(4)
    expect(checksCancel).toHaveBeenCalledWith(PM_ROOT, 'run-menu-live', { kickBack: false })

    // Settled row omits Cancel; Pin to Chat adds a hydrated check-run card.
    items = await openMenuOn('run-menu-hist')
    const histLabels = items.map((el) => el.textContent?.trim())
    expect(histLabels).toContain('Pin to Chat')
    expect(histLabels).toContain('Copy')
    expect(histLabels).not.toContain('Cancel')
    expect(histLabels).toContain('Delete')

    items.find((el) => el.textContent?.trim() === 'Pin to Chat')!.click()
    await settle(4)
    const contextStore = useContextCardsStore()
    expect(contextStore.cards.some((c) => c.type === 'check-run')).toBe(true)
    expect(String(contextStore.cards.find((c) => c.type === 'check-run')?.content)).toContain(
      'src/shared/checks.ts:42:7 [TS2322] Type mismatch'
    )

    // Copy writes concise relevant info to clipboard.
    items = await openMenuOn('run-menu-hist')
    items.find((el) => el.textContent?.trim() === 'Copy')!.click()
    await settle(4)
    expect(clipboardWriteText).toHaveBeenCalledWith(
      expect.stringContaining('src/shared/checks.ts:42:7 [TS2322] Type mismatch')
    )

    // Delete calls checksDelete and removes the row from the panel.
    items = await openMenuOn('run-menu-hist')
    items.find((el) => el.textContent?.trim() === 'Delete')!.click()
    await settle(4)
    expect(checksDelete).toHaveBeenCalledWith(PM_ROOT, 'run-menu-hist')
    expect(document.querySelector('[data-run-id="run-menu-hist"]')).toBeNull()
  })

  it('offers Generate with agent in the unconfigured empty state when auto-detect finds nothing', async () => {
    const kanbanGetChecksSuggestion = vi.fn(async () => null)
    api = stubWindowApi({
      ...makeBoardStub(),
      checksLatest: vi.fn(async () => ({
        pmRoot: PM_ROOT,
        hasChecks: false,
        cards: [],
        dir: null
      })),
      checksList: vi.fn(async () => []),
      kanbanGetChecksSuggestion,
      chatCreateConversation: vi.fn(async () => ({})),
      chatListConversations: vi.fn(async () => [])
    })

    const pinia = createPinia()
    seedProject(pinia)
    const layout = useLayoutStore()
    const openConvSpy = vi.spyOn(layout, 'openConversationPanel').mockResolvedValue('chat')
    const { useChatStore } = await import('@renderer/stores/chat')
    const chat = useChatStore()
    const createConvSpy = vi.spyOn(chat, 'createConversation').mockResolvedValue('conv-checks-1')
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue({
      id: 'claude-sonnet',
      label: 'Claude',
      icon: '',
      brand: 'claude'
    } as never)

    ;({ wrapper } = mountInApp(ChecksPanel, { pinia }))
    await settle(6)

    expect(kanbanGetChecksSuggestion).toHaveBeenCalledWith({ ignoreDismissed: true })
    expect(document.body.textContent).toContain('No checks configured')

    const buttons = [...document.querySelectorAll('button')]
    expect(buttons.some((b) => b.textContent?.includes('Set up checks'))).toBe(false)
    const generateBtn = buttons.find((b) => b.textContent?.includes('Generate with agent'))
    expect(generateBtn).toBeTruthy()

    generateBtn!.click()
    await settle(4)

    expect(createConvSpy).toHaveBeenCalledWith('Set up checks', { cwd: PM_ROOT })
    expect(openConvSpy).toHaveBeenCalledWith('conv-checks-1')
    expect(sendOrQueueMock).toHaveBeenCalledWith(
      'conv-checks-1',
      expect.objectContaining({
        agentPrompt: expect.stringContaining('kleron_help({ topic: "checks" })')
      })
    )
  })

  it('offers both Set up checks and Generate with agent when auto-detect finds a suggestion', async () => {
    const suggestion = {
      file: {
        version: 1,
        checks: [{ name: 'lint', command: 'npm run lint', parser: 'lines' as const }]
      },
      text: '{\n  "version": 1,\n  "checks": []\n}\n'
    }
    const kanbanSetUpChecks = vi.fn(async () => ({
      board: { version: 1, columns: [] },
      cards: [],
      checks: { status: 'ok', checks: [] }
    }))
    api = stubWindowApi({
      ...makeBoardStub(),
      checksLatest: vi.fn(async () => ({
        pmRoot: PM_ROOT,
        hasChecks: false,
        cards: [],
        dir: null
      })),
      checksList: vi.fn(async () => []),
      kanbanGetChecksSuggestion: vi.fn(async () => suggestion),
      kanbanSetUpChecks
    })

    const pinia = createPinia()
    seedProject(pinia)
    ;({ wrapper } = mountInApp(ChecksPanel, { pinia }))
    await settle(6)

    const buttons = [...document.querySelectorAll('button')]
    const setupBtn = buttons.find((b) => b.textContent?.includes('Set up checks'))
    const generateBtn = buttons.find((b) => b.textContent?.includes('Generate with agent'))
    expect(setupBtn).toBeTruthy()
    expect(generateBtn).toBeTruthy()

    setupBtn!.click()
    await settle(4)
    const writeBtn = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Write checks.json')
    )
    expect(writeBtn).toBeTruthy()
    writeBtn!.click()
    await settle(4)
    expect(kanbanSetUpChecks).toHaveBeenCalledTimes(1)
  })
})
