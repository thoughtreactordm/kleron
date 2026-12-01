import { kanbanService, kanbanServiceFor, releaseCheckoutOnReview } from '../services/KanbanService'
import { settingsService } from '../services/SettingsService'
import { getCurrentProjectPath } from '../services/projectState'
import type { KanbanCardCreate, KanbanCardUpdate } from '../../shared/kanban'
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
      kanbanServiceFor(root).init()
    }
  } catch {
    // No project open, unreadable settings, or a write failure — ignore.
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

  handleIpc('kanban:updateCard', (_event, taskId: string, patch: KanbanCardUpdate) =>
    releaseCheckoutOnReview(kanbanService.updateCard(taskId, patch), getCurrentProjectPath())
  )

  handleIpc('kanban:moveCard', (_event, taskId: string, status: string, order?: number) =>
    releaseCheckoutOnReview(kanbanService.moveCard(taskId, status, order), getCurrentProjectPath())
  )

  handleIpc('kanban:deleteCard', (_event, taskId: string) =>
    kanbanService.deleteCard(taskId, { archive: settingsService.get('archive.kanban') })
  )

  // Return the absolute path to a card file so the renderer can open it externally.
  handleIpc('kanban:getCardPath', (_event, taskId: string) => kanbanService.getCardPath(taskId))
}
