import { kanbanService, kanbanServiceFor, releaseCheckoutOnReview } from '../services/KanbanService'
import { settingsService } from '../services/SettingsService'
import { getCurrentProjectPath, getPmRoot } from '../services/projectState'
import { hasChecksFile, suggestChecks, writeSuggestedChecks } from '../services/checks/checksFile'
import { startVerifyOnEntry, verifyFlow } from '../services/checks/verifyFlowMain'
import { checkRunner, checkoutDirOf } from '../services/checks'
import { broadcast } from '../services/windowBroadcast'
import { cardSpecContext } from '../services/specContext'
import type { KanbanCardCreate, KanbanCardUpdate } from '../../shared/kanban'
import {
  summarizeRun,
  type CheckRunStart,
  type CheckRunsSnapshot,
  type VerifyStuckInput
} from '../../shared/checks'
import type { PlanTarget } from '../../shared/plans'
import {
  approvePlan,
  planApprovalView,
  rejectPlan,
  type PlanDecisionDeps
} from '../services/plans/decidePlan'
import { pendingPlansFor } from '../services/plans/planStore'
import { WikiService, wikiService } from '../services/WikiService'
import { getSpaceEntry } from './spaceHandlers'
import { spacePmRoot } from '../kleron-tools/spaces'
import { closeSquadAsk } from '../kleron-tools/squad'
import { handleIpc } from './typedIpc'

/**
 * Initialize `root`'s board when its space opens IF the user opted into it
 * (`kanban.enabled` + `kanban.autoInitBoard`). Called when the PM watchers
 * start on a root (pmWatchers.ts), visible or not.
 * Best-effort: a failure here must never block opening the project.
 */
export function maybeAutoInitKanban(root: string): void {
  try {
    if (settingsService.get('kanban.enabled') && settingsService.get('kanban.autoInitBoard')) {
      kanbanServiceFor(root)
        .init()
        .catch((err: unknown) => {
          // Opening the space goes on; the board is made on its first write instead.
          console.warn('[kanban:auto-init] could not create the board', { root }, err)
        })
    }
  } catch {
    // Unreadable settings — ignore.
  }
}

/** The services a plan answer acts on: a Hub ask's space, else the visible one. */
function planDeps(target: PlanTarget): PlanDecisionDeps {
  const entry = target.spaceId ? getSpaceEntry(target.spaceId) : null
  const root = target.spaceId ? (entry ? spacePmRoot(entry) : null) : getPmRoot()
  if (!root) throw new Error("That plan's space can't be read. Open the space and try again.")
  return {
    kanban: kanbanServiceFor(root),
    wiki: root === getPmRoot() ? wikiService : new WikiService(() => root),
    store: pendingPlansFor(root)
  }
}

/**
 * Kanban IPC — thin pass-through to KanbanService (main owns the `.kleron/`
 * store). The renderer never touches the filesystem directly; the future board
 * panel drives the board through these channels.
 */
export function registerKanbanHandlers(): void {
  handleIpc('kanban:isInitialized', () => kanbanService.isInitialized())

  handleIpc('kanban:init', () => kanbanService.init())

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

  // A card dragged into Verify runs its checks (K42); one reaching In Review releases its chat.
  handleIpc('kanban:updateCard', async (_event, taskId: string, patch: KanbanCardUpdate) => {
    const root = getCurrentProjectPath()
    const previousStatus = (await kanbanService.getCard(taskId))?.status
    const card = releaseCheckoutOnReview(await kanbanService.updateCard(taskId, patch), root)
    return startVerifyOnEntry(card, previousStatus, root)
  })

  handleIpc('kanban:moveCard', async (_event, taskId: string, status: string, order?: number) => {
    const root = getCurrentProjectPath()
    const previousStatus = (await kanbanService.getCard(taskId))?.status
    const card = releaseCheckoutOnReview(await kanbanService.moveCard(taskId, status, order), root)
    return startVerifyOnEntry(card, previousStatus, root)
  })

  // A stuck chat card's ways out (K49): hint and retry, Take over, To Do.
  handleIpc('checks:verify-stuck', (_event, input: VerifyStuckInput) =>
    verifyFlow.resolveStuck(input)
  )

  // Run chips and the log tab (WS43-11, K27): every run's changes go to the windows.
  checkRunner.subscribe((run) => broadcast('checks:run-changed', summarizeRun(run)))

  handleIpc('checks:run', async (_event, start: CheckRunStart) => {
    const pmRoot = start.pmRoot ?? getPmRoot()
    if (!pmRoot) throw new Error('Open a project first.')
    const run = await checkRunner.run({
      pmRoot,
      dir: start.dir ?? checkoutDirOf(pmRoot),
      only: start.checks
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

  handleIpc('checks:log', (_event, pmRoot: string, runId: string) => checkRunner.log(pmRoot, runId))

  // Plan approval (WS43-10, K41, K47): one answer for the chat card and the Needs-you ask.
  handleIpc('plans:view', (_event, target: PlanTarget) =>
    planApprovalView(planDeps(target), target.taskId, target.planId)
  )

  handleIpc('plans:approve', async (_event, input) => {
    const { plan, created } = await approvePlan(planDeps(input), input)
    if (plan.raisedIn.kind === 'squad') closeSquadAsk(plan.raisedIn.askId, 'done')
    return created.map((c) => c.taskId)
  })

  handleIpc('plans:reject', async (_event, input) => {
    const { plan } = await rejectPlan(planDeps(input), input)
    if (plan.raisedIn.kind === 'squad') closeSquadAsk(plan.raisedIn.askId, 'dismissed')
  })

  handleIpc('kanban:deleteCard', (_event, taskId: string) =>
    kanbanService.deleteCard(taskId, { archive: settingsService.get('archive.kanban') })
  )

  // Return the absolute path to a card file so the renderer can open it externally.
  handleIpc('kanban:getCardPath', (_event, taskId: string) => kanbanService.getCardPath(taskId))

  // checks.json setup (WS43-3): the board banner's suggestion, accept and dismiss.
  handleIpc('kanban:getChecksSuggestion', () => {
    const root = getPmRoot()
    if (!root || !settingsService.get('kanban.suggestChecks')) return null
    if (settingsService.get('kanban.checksSuggestionDismissed').includes(root)) return null
    return suggestChecks(root)
  })

  handleIpc('kanban:setUpChecks', () => {
    const root = getPmRoot()
    if (!root) throw new Error('No project is open in Kleron.')
    writeSuggestedChecks(root)
    // The next read adds the Verify column (KanbanService.withVerifyColumn).
    return kanbanService.getBoard()
  })

  // The kickoff payload's spec and plan sections (K34), resolved on the visible project.
  handleIpc('kanban:specContext', async (_event, taskId: string) => {
    const card = await kanbanService.getCard(taskId)
    if (!card) return null
    return cardSpecContext(card, {
      wiki: wikiService,
      getCard: (id) => kanbanService.getCard(id)
    })
  })

  handleIpc('kanban:dismissChecksSuggestion', () => {
    const root = getPmRoot()
    if (!root) return
    const dismissed = settingsService.get('kanban.checksSuggestionDismissed')
    if (!dismissed.includes(root)) {
      settingsService.set('kanban.checksSuggestionDismissed', [...dismissed, root])
    }
  })
}
