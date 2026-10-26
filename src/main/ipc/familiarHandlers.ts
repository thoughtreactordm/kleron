import { ipcMain } from 'electron'
import { FAMILIAR_IPC, type FamiliarRunQuery } from '@shared/familiar/types'
import type { FamiliarHost } from '../familiar/FamiliarHost'
import { familiarStatus, getFamiliarHost } from '../familiar/familiarHostMain'
import { getCurrentProjectPath } from '../services/projectState'

/**
 * Familiar state for the renderer (spec-familiar §5.1), deciding approvals
 * (D14), and assigning board cards (§13 Q5). While Familiar is off the lists
 * are empty; the store stays on disk.
 */
export function registerFamiliarHandlers(): void {
  ipcMain.handle(FAMILIAR_IPC.status, () => familiarStatus())
  ipcMain.handle(FAMILIAR_IPC.mandates, () => getFamiliarHost()?.store.listMandates() ?? [])
  ipcMain.handle(
    FAMILIAR_IPC.runs,
    (_e, query?: FamiliarRunQuery) => getFamiliarHost()?.store.listRuns(query) ?? []
  )
  ipcMain.handle(FAMILIAR_IPC.inbox, () => getFamiliarHost()?.inbox() ?? [])
  ipcMain.handle(FAMILIAR_IPC.approve, (_e, approvalId: string) =>
    runningHost('decide approvals').engine.approve(approvalId)
  )
  ipcMain.handle(FAMILIAR_IPC.deny, (_e, approvalId: string) =>
    runningHost('decide approvals').engine.deny(approvalId)
  )
  ipcMain.handle(FAMILIAR_IPC.assign, (_e, taskId: string) =>
    runningHost('assign cards').engine.assign({ projectRoot: openProject(), taskId })
  )
  ipcMain.handle(FAMILIAR_IPC.unassign, (_e, taskId: string) => {
    runningHost('unassign cards').engine.unassign({ projectRoot: openProject(), taskId })
  })
}

function runningHost(what: string): FamiliarHost {
  const host = getFamiliarHost()
  if (!host) throw new Error(`Familiar is off. Turn it on in Settings to ${what}.`)
  return host
}

/** Board cards belong to the open PM root. */
function openProject(): string {
  const projectPath = getCurrentProjectPath()
  if (!projectPath) throw new Error('No project is open.')
  return projectPath
}
