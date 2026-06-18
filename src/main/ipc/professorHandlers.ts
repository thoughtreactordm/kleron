import { ipcMain } from 'electron'
import { professorService } from '../services/ProfessorService'
import type {
  ProfessorLessonCreate,
  ProfessorLessonUpdate,
  ProfessorLessonFilter,
  ProfessorGuidanceTarget
} from '../../shared/professor'

/**
 * Professor IPC — thin pass-through to ProfessorService (main owns the global
 * `professor.db` lesson store). The renderer drives the Professor panel through
 * these channels; mutations broadcast `professor:changed` for live refresh.
 */
export function registerProfessorHandlers(): void {
  ipcMain.handle('professor:list', (_event, filter?: ProfessorLessonFilter) =>
    professorService.listLessons(filter)
  )

  ipcMain.handle('professor:get', (_event, id: string) => professorService.getLesson(id))

  // Panel-authored lessons are approved by default (the user wrote them).
  ipcMain.handle('professor:create', (_event, input: ProfessorLessonCreate) =>
    professorService.createLesson(input)
  )

  ipcMain.handle('professor:update', (_event, id: string, patch: ProfessorLessonUpdate) =>
    professorService.updateLesson(id, patch)
  )

  ipcMain.handle('professor:approve', (_event, id: string) => professorService.approveLesson(id))

  ipcMain.handle(
    'professor:approveCorrectionGuidance',
    (_event, id: string, target?: ProfessorGuidanceTarget) =>
      professorService.approveCorrectionGuidance(id, target)
  )

  ipcMain.handle('professor:withdrawCorrectionGuidance', (_event, id: string) =>
    professorService.withdrawCorrectionGuidance(id)
  )

  ipcMain.handle('professor:guidancePrompt', () => professorService.getGuidancePrompt())

  ipcMain.handle('professor:delete', (_event, id: string) => professorService.deleteLesson(id))
}
