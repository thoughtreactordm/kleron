import { kanbanService, kanbanServiceFor } from '../services/KanbanService'
import { settingsService } from '../services/SettingsService'
import { getCurrentProjectPath } from '../services/projectState'
import { releaseChatAssignmentOnReview } from '../services/TaskWorktreeService'
import type { KanbanCard, KanbanCardCreate, KanbanCardUpdate } from '../../shared/kanban'
import { handleIpc } from './typedIpc'

/**
 * When a card lands in `in-review`, release any chat-only checkout so the agent
 * hands the card back to the user (WS1-15). Covers the UI drag/drop + IPC write
 * paths; the MCP tools call the same release directly. Best-effort.
 */
function afterCardWrite(card: KanbanCard): KanbanCard {
  if (card.status === 'in-review') {
    const projectPath = getCurrentProjectPath()
    if (projectPath) releaseChatAssignmentOnReview(projectPath, card.taskId)
  }
  return card
}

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
    afterCardWrite(kanbanService.updateCard(taskId, patch))
  )

  handleIpc('kanban:moveCard', (_event, taskId: string, status: string, order?: number) =>
    afterCardWrite(kanbanService.moveCard(taskId, status, order))
  )

  handleIpc('kanban:deleteCard', (_event, taskId: string) =>
    kanbanService.deleteCard(taskId, { archive: settingsService.get('archive.kanban') })
  )

  // Return the absolute path to a card file so the renderer can open it externally.
  handleIpc('kanban:getCardPath', (_event, taskId: string) => kanbanService.getCardPath(taskId))
}
