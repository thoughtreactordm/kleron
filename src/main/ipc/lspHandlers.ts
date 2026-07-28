// =============================================================================
// LSP IPC — four channels for the whole protocol
// =============================================================================
// `lsp:request`  invoke  — every question with an answer, discriminated by kind
// `lsp:notify`   send    — document lifecycle, one-way
// `lsp:status`   invoke  — snapshot of every live session, for a fresh renderer
// `lsp:diagnostics` / `lsp:serverStatus` — pushed to the window
//
// Notifications are `send`/`on` rather than `handle`/`invoke` on purpose: a
// debounced `didChange` fires on the typing path and has no answer to wait for,
// so making it a round trip would buy nothing but latency.
// =============================================================================

import type { BrowserWindow } from 'electron'
import { ipcMain } from 'electron'
import type { LspNotification, LspRequestEnvelope, LspServerStatus } from '@shared/lsp'
import { languageServerManager } from '../services/LanguageServerService'

export function registerLspHandlers(getWindow: () => BrowserWindow | null): void {
  languageServerManager.onDiagnostics((payload) => {
    getWindow()?.webContents.send('lsp:diagnostics', payload)
  })

  languageServerManager.onStatus((status) => {
    getWindow()?.webContents.send('lsp:serverStatus', status)
  })

  ipcMain.handle('lsp:request', async (_event, envelope: LspRequestEnvelope) =>
    languageServerManager.request(envelope)
  )

  ipcMain.handle(
    'lsp:status',
    async (): Promise<LspServerStatus[]> => languageServerManager.statuses()
  )

  ipcMain.on('lsp:notify', (_event, notification: LspNotification) => {
    languageServerManager.notify(notification)
  })
}
