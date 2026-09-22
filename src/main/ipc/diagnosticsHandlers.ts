import { ipcMain } from 'electron'
import { DIAG_CHANNELS, sanitizeReport, truncateText } from '@shared/diagnostics'
import { getDiagnosticsLog, rawConsole } from '../diagnostics/mainDiagnostics'

/** Tags that are worth a terminal line even at info level — they are the reload timeline. */
const ECHO_INFO_TAG = /^(hmr:|page:|dock:health)/

function recordReport(webContentsId: number, payload: unknown): void {
  const report = sanitizeReport(payload)
  if (!report) return
  const entry = getDiagnosticsLog().record({ src: 'renderer', wc: webContentsId, ...report })
  const suffix = entry.hmr !== undefined ? ` (hmr=${entry.hmr})` : ''
  if (entry.level === 'warn' || entry.level === 'error') {
    rawConsole[entry.level](
      `[renderer:${webContentsId} ${entry.tag}] ${truncateText(entry.msg, 600)}${suffix}`
    )
  } else if (ECHO_INFO_TAG.test(entry.tag)) {
    rawConsole.log(`[renderer:${webContentsId} ${entry.tag}] ${entry.msg}${suffix}`)
  }
}

export function registerDiagnosticsHandlers(): void {
  ipcMain.on(DIAG_CHANNELS.REPORT, (event, payload: unknown) => {
    recordReport(event.sender.id, payload)
  })

  ipcMain.on(DIAG_CHANNELS.REPORT_SYNC, (event, payload: unknown) => {
    recordReport(event.sender.id, payload)
    event.returnValue = true
  })

  ipcMain.handle(DIAG_CHANNELS.DUMP, (_event, limit: unknown) =>
    getDiagnosticsLog().dump(typeof limit === 'number' ? limit : undefined)
  )

  ipcMain.handle(DIAG_CHANNELS.LOG_PATH, () => getDiagnosticsLog().filePath)
}
