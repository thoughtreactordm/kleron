import { ipcMain, shell } from 'electron'
import { kanbanService } from '../services/KanbanService'
import { settingsService } from '../services/SettingsService'
import { getCurrentProjectPath } from '../services/projectState'
import { releaseChatAssignmentOnReview } from '../services/TaskWorktreeService'
import type { KanbanCard, KanbanCardCreate, KanbanCardUpdate } from '../../shared/kanban'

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
 * Initialize the board when a project opens IF the user opted into it
 * (`kanban.enabled` + `kanban.autoInitBoard`). Called from the project-open
 * side-effects (projectHandlers, startup reopen) after the active path is set.
 * Best-effort: a failure here must never block opening the project.
 */
export function maybeAutoInitKanban(): void {
  try {
    if (settingsService.get('kanban.enabled') && settingsService.get('kanban.autoInitBoard')) {
      kanbanService.init()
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
  ipcMain.handle('kanban:isInitialized', () => kanbanService.isInitialized())

  ipcMain.handle('kanban:init', () => kanbanService.init())

  ipcMain.handle('kanban:getBoard', () => kanbanService.getBoard())

  ipcMain.handle('kanban:listCards', (_event, filter?: { status?: string }) =>
    kanbanService.listCards(filter)
  )

  ipcMain.handle('kanban:getCard', (_event, taskId: string) => kanbanService.getCard(taskId))

  ipcMain.handle('kanban:createCard', (_event, input: KanbanCardCreate) =>
    kanbanService.createCard(input)
  )

  ipcMain.handle('kanban:updateCard', (_event, taskId: string, patch: KanbanCardUpdate) =>
    afterCardWrite(kanbanService.updateCard(taskId, patch))
  )

  ipcMain.handle('kanban:moveCard', (_event, taskId: string, status: string, order?: number) =>
    afterCardWrite(kanbanService.moveCard(taskId, status, order))
  )

  ipcMain.handle('kanban:deleteCard', (_event, taskId: string) =>
    kanbanService.deleteCard(taskId, { archive: settingsService.get('archive.kanban') })
  )

  // Reveal the `.kleron/board` folder in the OS file manager (palette action).
  ipcMain.handle('kanban:openBoardFolder', async () => {
    kanbanService.init()
    const dir = kanbanService.kleronDir()
    const err = await shell.openPath(dir)
    if (err) throw new Error(err)
  })

  // Return the absolute path to a card file so the renderer can open it externally.
  ipcMain.handle('kanban:getCardPath', (_event, taskId: string) =>
    kanbanService.getCardPath(taskId)
  )
}
