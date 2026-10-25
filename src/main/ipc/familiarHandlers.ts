import { ipcMain } from 'electron'
import { FAMILIAR_IPC, type FamiliarRunQuery } from '@shared/familiar/types'
import { familiarStatus, getFamiliarHost } from '../familiar/familiarHostMain'

/**
 * Read-only Familiar state for the renderer (spec-familiar §5.1). While
 * Familiar is off the lists are empty; the store stays on disk.
 */
export function registerFamiliarHandlers(): void {
  ipcMain.handle(FAMILIAR_IPC.status, () => familiarStatus())
  ipcMain.handle(FAMILIAR_IPC.mandates, () => getFamiliarHost()?.store.listMandates() ?? [])
  ipcMain.handle(
    FAMILIAR_IPC.runs,
    (_e, query?: FamiliarRunQuery) => getFamiliarHost()?.store.listRuns(query) ?? []
  )
  ipcMain.handle(FAMILIAR_IPC.inbox, () => getFamiliarHost()?.inbox() ?? [])
}
