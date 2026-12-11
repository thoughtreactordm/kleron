// =============================================================================
// bugReportHandlers — IPC handlers for Agent Diagnosis P2 (WS56-10)
// =============================================================================

import { diagnosisWorkspaceService } from '../services/bugReport/DiagnosisWorkspaceService'
import { handleIpc } from './typedIpc'

export function registerBugReportHandlers(): void {
  handleIpc('bugReport:inspectEnv', (_event, input) =>
    diagnosisWorkspaceService.inspectEnvironment(input)
  )

  handleIpc('bugReport:checkGhAuth', () => diagnosisWorkspaceService.checkGhAuth())

  handleIpc('bugReport:prepareWorkspace', (_event, input) =>
    diagnosisWorkspaceService.prepareWorkspace(input)
  )

  handleIpc('bugReport:getDiff', (_event, workspacePath) =>
    diagnosisWorkspaceService.getDiffSummary(workspacePath)
  )

  handleIpc('bugReport:createDraftPr', (_event, input) =>
    diagnosisWorkspaceService.pushAndCreateDraftPr(input)
  )

  handleIpc('bugReport:removeWorkspace', (_event, input) =>
    diagnosisWorkspaceService.removeWorkspace(input)
  )
}
