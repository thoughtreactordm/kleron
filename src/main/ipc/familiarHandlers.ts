import { ipcMain } from 'electron'
import { FAMILIAR_IPC, type FamiliarRunQuery } from '@shared/familiar/types'
import type { FamiliarHost } from '../familiar/FamiliarHost'
import { familiarStatus, getFamiliarHost } from '../familiar/familiarHostMain'

/**
 * Familiar state for the renderer (spec-familiar §5.1), plus deciding
 * approvals (D14). While Familiar is off the lists are empty; the store stays
 * on disk.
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
    runningHost().engine.approve(approvalId)
  )
  ipcMain.handle(FAMILIAR_IPC.deny, (_e, approvalId: string) =>
    runningHost().engine.deny(approvalId)
  )
}

function runningHost(): FamiliarHost {
  const host = getFamiliarHost()
  if (!host) throw new Error('Familiar is off. Turn it on in Settings to decide approvals.')
  return host
}
