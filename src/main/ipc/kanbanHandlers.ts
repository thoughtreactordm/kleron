import { kanbanService, kanbanServiceFor, releaseCheckoutOnReview } from '../services/KanbanService'
import { settingsService } from '../services/SettingsService'
import { getCurrentProjectPath, getPmRoot } from '../services/projectState'
import { hasChecksFile, suggestChecks, writeSuggestedChecks } from '../services/checks/checksFile'
import { startVerifyOnEntry, verifyFlow } from '../services/checks/verifyFlowMain'
import { invalidateBoundTaskCache } from '../kleron-tools/conversation'
import { checkRunner, checkoutDirOf } from '../services/checks'
import { broadcast } from '../services/windowBroadcast'
import { migrateBoardToLocal, probeKanbanGitStatus } from '../util/workspaceFiles'
import { snapshotBoard } from '../services/BoardBackupService'
import type {
  KanbanCard,
  KanbanCardCreate,
  KanbanCardUpdate,
  KanbanInitOptions,
  KanbanMigrateToLocalInput
} from '../../shared/kanban'
import {
  summarizeRun,
  type CheckCancelOptions,
  type CheckRunListOptions,
  type CheckRunStart,
  type CheckRunsSnapshot,
  type VerifyStuckInput
} from '../../shared/checks'
import { handleIpc, onIpcMessage } from './typedIpc'

/**
 * Initialize `root`'s board when its space opens IF the user opted into it
 * (`kanban.enabled` + `kanban.autoInitBoard`). Called when the PM watchers
 * start on a root (pmWatchers.ts), visible or not.
 * Best-effort: a failure here must never block opening the project.
 */
export function maybeAutoInitKanban(root: string): void {
  try {
    if (settingsService.get('kanban.enabled') && settingsService.get('kanban.autoInitBoard')) {
      const storage = settingsService.get('kanban.defaultBoardStorage')
      kanbanServiceFor(root)
        .init({ storage })
        .catch((err: unknown) => {
          // Opening the space goes on; the board is made on its first write instead.
          console.warn('[kanban:auto-init] could not create the board', { root }, err)
        })
    }
  } catch {
    // Unreadable settings — ignore.
  }
}

/**
 * Kanban IPC — thin pass-through to KanbanService (main owns the `.kleron/`
 * store). The renderer never touches the filesystem directly; the future board
 * panel drives the board through these channels.
 */
export function registerKanbanHandlers(): void {
  handleIpc('kanban:isInitialized', () => kanbanService.isInitialized())

  handleIpc('kanban:init', (_event, options?: KanbanInitOptions) => kanbanService.init(options))

  // A root reads that project's board (Familiar's directive form, for its access's project).
  handleIpc('kanban:getBoard', (_event, root?: string) =>
    (typeof root === 'string' && root ? kanbanServiceFor(root) : kanbanService).getBoard()
  )

  handleIpc('kanban:listCards', (_event, filter?: { status?: string }) =>
    kanbanService.listCards(filter)
  )

  handleIpc('kanban:getCard', (_event, taskId: string) => kanbanService.getCard(taskId))

  handleIpc('kanban:createCard', (_event, input: KanbanCardCreate) =>
    kanbanService.createCard(input)
  )

  // Moving a card into In Review runs checks in-place when checks.json exists (V11);
  // while checks are configured, only a passing run releases the binding.
  const finishReviewWrite = (
    card: KanbanCard,
    previousStatus: string | undefined,
    root: string | null
  ): KanbanCard => {
    if (card.status !== 'in-review') return card
    if (verifyFlow.verifies(root)) return startVerifyOnEntry(card, previousStatus, root)
    releaseCheckoutOnReview(card, root)
    invalidateBoundTaskCache(card.taskId)
    return card
  }

  handleIpc('kanban:updateCard', async (_event, taskId: string, patch: KanbanCardUpdate) => {
    const root = getCurrentProjectPath()
    const previousStatus = (await kanbanService.getCard(taskId))?.status
    const card = await kanbanService.updateCard(taskId, patch)
    return finishReviewWrite(card, previousStatus, root)
  })

  handleIpc('kanban:moveCard', async (_event, taskId: string, status: string, order?: number) => {
    const root = getCurrentProjectPath()
    const previousStatus = (await kanbanService.getCard(taskId))?.status
    const card = await kanbanService.moveCard(taskId, status, order)
    return finishReviewWrite(card, previousStatus, root)
  })

  // A stuck chat card's ways out (K49): hint and retry, Take over, To Do.
  handleIpc('checks:verify-stuck', (_event, input: VerifyStuckInput) =>
    verifyFlow.resolveStuck(input)
  )

  // Run chips and the log tab (WS43-11, K27): every run's changes go to the windows.
  checkRunner.subscribe((run) => broadcast('checks:run-changed', summarizeRun(run)))
  checkRunner.subscribeDeleted((payload) => broadcast('checks:run-deleted', payload))

  handleIpc('checks:run', async (_event, start: CheckRunStart) => {
    const pmRoot = start.pmRoot ?? getPmRoot()
    if (!pmRoot) throw new Error('Open a project first.')
    if (start.cardId && !start.checks?.length && verifyFlow.verifies(pmRoot)) {
      const card = await kanbanServiceFor(pmRoot).getCard(start.cardId)
      if (card?.status === 'in-review') {
        const handle = verifyFlow.start(pmRoot, start.cardId)
        if (handle.kind === 'deferred') {
          throw new Error('Checks will run automatically when the Familiar finishes its turn.')
        }
        await handle.promise
        const latest = checkRunner.latest(pmRoot, null).cards.find((r) => r.cardId === start.cardId)
        if (latest) return summarizeRun(latest)
      }
    }
    const run = await checkRunner.run({
      pmRoot,
      dir: start.dir ?? checkoutDirOf(pmRoot),
      ...(start.cardId ? { cardId: start.cardId } : {}),
      only: start.checks,
      trigger: 'manual'
    })
    return summarizeRun(run)
  })

  handleIpc('checks:latest', (_event, pmRoot: string, dir: string | null): CheckRunsSnapshot => {
    const latest = checkRunner.latest(pmRoot, dir)
    return {
      pmRoot,
      hasChecks: hasChecksFile(pmRoot),
      cards: latest.cards.map(summarizeRun),
      dir: latest.dir ? summarizeRun(latest.dir) : null
    }
  })

  handleIpc(
    'checks:cancel',
    async (_event, pmRoot: string, runId: string, opts?: CheckCancelOptions): Promise<boolean> => {
      if (opts?.kickBack) verifyFlow.markKickBackOnCancel(runId)
      const cancelled = checkRunner.cancelById(runId, 'user')
      if (!cancelled) {
        verifyFlow.clearKickBackOnCancel(runId)
        if (opts?.kickBack) return verifyFlow.kickBack(pmRoot, runId)
        return false
      }
      if (opts?.kickBack) await verifyFlow.waitForActiveRun(runId)
      return true
    }
  )

  handleIpc('checks:kick-back', async (_event, pmRoot: string, runId: string): Promise<boolean> => {
    const current = checkRunner.getRun(pmRoot, runId)
    if (current && (current.status === 'running' || current.status === 'queued')) {
      if (!current.cardId || (current.trigger !== 'verify' && current.stage !== 'verify')) {
        return false
      }
      verifyFlow.markKickBackOnCancel(runId)
      if (checkRunner.cancelById(runId, 'user')) {
        const settlement = await verifyFlow.waitForActiveRun(runId)
        return settlement?.outcome !== 'stale'
      }
      verifyFlow.clearKickBackOnCancel(runId)
    }
    return verifyFlow.kickBack(pmRoot, runId)
  })

  handleIpc('checks:list', (_event, pmRoot: string, opts?: CheckRunListOptions) =>
    checkRunner.list(pmRoot, opts).map(summarizeRun)
  )

  handleIpc('checks:get', (_event, pmRoot: string, runId: string) =>
    checkRunner.getRunWithTails(pmRoot, runId)
  )

  handleIpc('checks:delete', (_event, pmRoot: string, runId: string): boolean => {
    verifyFlow.clearKickBackOnCancel(runId)
    return checkRunner.deleteRun(pmRoot, runId)
  })

  // Per-window pushed live log subscriptions (C11). Chunks are coalesced per window/run
  // and flushed on a short timer so noisy test runners never flood renderer IPC.
  const LOG_FLUSH_MS = 80
  const LOG_FLUSH_CAP = 64 * 1024
  const logSubs = new Map<number, Map<string, () => void>>()
  const unsubscribeSenderRun = (senderId: number, runId: string): void => {
    const byRun = logSubs.get(senderId)
    if (!byRun) return
    const off = byRun.get(runId)
    if (off) {
      byRun.delete(runId)
      off()
    }
    if (byRun.size === 0) logSubs.delete(senderId)
  }

  handleIpc('checks:subscribe-log', (event, pmRoot: string, runId: string, checkName?: string) => {
    const sender = event.sender
    const senderId = sender.id
    unsubscribeSenderRun(senderId, runId)
    let byRun = logSubs.get(senderId)
    if (!byRun) {
      byRun = new Map()
      logSubs.set(senderId, byRun)
      sender.once('destroyed', () => {
        const active = logSubs.get(senderId)
        if (!active) return
        logSubs.delete(senderId)
        for (const off of active.values()) off()
      })
    }

    let pendingName = checkName ?? ''
    let pendingChunks: string[] = []
    let pendingLen = 0
    let flushTimer: ReturnType<typeof setTimeout> | null = null

    const flush = (): void => {
      flushTimer = null
      if (pendingChunks.length === 0) return
      if (sender.isDestroyed()) {
        pendingChunks = []
        pendingLen = 0
        unsubscribeSenderRun(senderId, runId)
        return
      }
      const combined = pendingChunks.join('')
      pendingChunks = []
      pendingLen = 0
      const chunk =
        combined.length > LOG_FLUSH_CAP ? combined.slice(combined.length - LOG_FLUSH_CAP) : combined
      sender.send('checks:log-chunk', { runId, checkName: pendingName, chunk })
    }

    const { snapshot, unsubscribe } = checkRunner.subscribeLog(
      pmRoot,
      runId,
      checkName,
      (name, chunk) => {
        if (sender.isDestroyed()) {
          unsubscribeSenderRun(senderId, runId)
          return
        }
        if (pendingChunks.length > 0 && pendingName !== name) {
          if (flushTimer) {
            clearTimeout(flushTimer)
            flushTimer = null
          }
          flush()
        }
        pendingName = name
        pendingChunks.push(chunk)
        pendingLen += chunk.length
        if (pendingLen > LOG_FLUSH_CAP * 2) {
          const joined = pendingChunks.join('')
          const kept = joined.slice(joined.length - LOG_FLUSH_CAP)
          pendingChunks = [kept]
          pendingLen = kept.length
        }
        flushTimer ??= setTimeout(flush, LOG_FLUSH_MS)
      }
    )

    byRun.set(runId, () => {
      if (flushTimer) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      pendingChunks = []
      pendingLen = 0
      unsubscribe()
    })
    return { snapshot }
  })

  onIpcMessage('checks:unsubscribe-log', (event, runId: string) => {
    unsubscribeSenderRun(event.sender.id, runId)
  })

  handleIpc('kanban:deleteCard', (_event, taskId: string) =>
    kanbanService.deleteCard(taskId, { archive: settingsService.get('archive.kanban') })
  )

  // Return the absolute path to a card file so the renderer can open it externally.
  handleIpc('kanban:getCardPath', (_event, taskId: string) => kanbanService.getCardPath(taskId))

  // checks.json setup (WS43-3): the board banner's suggestion, accept and dismiss.
  handleIpc('kanban:getChecksSuggestion', (_event, opts?: { ignoreDismissed?: boolean }) => {
    const root = getPmRoot()
    if (!root) return null
    if (!opts?.ignoreDismissed) {
      if (!settingsService.get('kanban.suggestChecks')) return null
      if (settingsService.get('kanban.checksSuggestionDismissed').includes(root)) return null
    }
    return suggestChecks(root)
  })

  handleIpc('kanban:setUpChecks', () => {
    const root = getPmRoot()
    if (!root) throw new Error('No project is open in Kleron.')
    writeSuggestedChecks(root)
    return kanbanService.getBoard()
  })

  handleIpc('kanban:dismissChecksSuggestion', () => {
    const root = getPmRoot()
    if (!root) return
    const dismissed = settingsService.get('kanban.checksSuggestionDismissed')
    if (!dismissed.includes(root)) {
      settingsService.set('kanban.checksSuggestionDismissed', [...dismissed, root])
    }
  })

  // Local / gitignored board (WS50-2, spec-kanban-v2 V6): status probe, opt-in migration, dismiss.
  handleIpc('kanban:getStorageStatus', async () => {
    const root = getPmRoot()
    if (!root) {
      return { inGitRepo: false, trackedFiles: [], excludedBy: null, offerMigration: false }
    }
    const status = await probeKanbanGitStatus(root)
    const dismissed = settingsService.get('kanban.localBoardBannerDismissed').includes(root)
    return {
      ...status,
      offerMigration: status.inGitRepo && status.trackedFiles.length > 0 && !dismissed
    }
  })

  handleIpc('kanban:migrateToLocal', async (_event, input: KanbanMigrateToLocalInput) => {
    const root = getPmRoot()
    if (!root) throw new Error('No project is open in Kleron.')
    const res = await migrateBoardToLocal(root, input)
    // Immediately snapshot the now-local board into the git-immune mirror so a
    // subsequent branch checkout onto an older tracked commit can never wipe it.
    await snapshotBoard(root, { force: true }).catch(() => {
      // Best-effort initial mirror right after migration.
    })
    return res
  })

  handleIpc('kanban:dismissLocalBoardBanner', () => {
    const root = getPmRoot()
    if (!root) return
    const dismissed = settingsService.get('kanban.localBoardBannerDismissed')
    if (!dismissed.includes(root)) {
      settingsService.set('kanban.localBoardBannerDismissed', [...dismissed, root])
    }
  })
}
