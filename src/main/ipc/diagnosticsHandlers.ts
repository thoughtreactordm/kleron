import { DIAG_CHANNELS, sanitizeReport, truncateText } from '@shared/diagnostics'
import { getDiagnosticsLog, rawConsole } from '../diagnostics/mainDiagnostics'
import { handleIpc, handleSyncIpc, onIpcMessage } from './typedIpc'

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
  onIpcMessage(DIAG_CHANNELS.REPORT, (event, payload) => {
    recordReport(event.sender.id, payload)
  })

  handleSyncIpc(DIAG_CHANNELS.REPORT_SYNC, (event, payload) => {
    recordReport(event.sender.id, payload)
    return true
  })

  handleIpc(DIAG_CHANNELS.DUMP, (_event, limit) =>
    getDiagnosticsLog().dump(typeof limit === 'number' ? limit : undefined)
  )

  handleIpc(DIAG_CHANNELS.LOG_PATH, () => getDiagnosticsLog().filePath)
}
