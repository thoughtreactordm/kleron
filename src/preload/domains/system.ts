import { invokeIpc, sendIpc, sendSyncIpc, onIpc } from '../ipc'
import type { ArtifactOpenPayload } from '@shared/artifacts'
import type {
  BugReportCaptureInput,
  DiagnosisDraftPrInput,
  DiagnosisEnvInspectInput,
  DiagnosisWorkspacePrepareInput,
  DiagnosisWorkspaceRemoveInput
} from '@shared/bugReport'
import type { EditCommand, EditContextMenuParams } from '@shared/contextMenu'
import type { DiagReport } from '@shared/diagnostics'
import type { NotificationTarget, NotificationToast, NotifyRequest } from '@shared/notifications'
import type { SpacesMenuModel } from '@shared/spacesMenu'

export const systemApi = {
  openFolder: (opts?: { title?: string; defaultPath?: string }) =>
    invokeIpc('dialog:openFolder', opts),
  openExternal: (url: string) => invokeIpc('shell:openExternal', url),
  clipboardWriteText: (text: string) => invokeIpc('clipboard:writeText', text),
  clipboardReadText: () => invokeIpc('clipboard:readText'),

  // Edit context menu (WS12-1)
  onContextMenu: (callback: (params: EditContextMenuParams) => void): (() => void) =>
    onIpc('contextMenu:show', callback),
  contextMenuEdit: (command: EditCommand) => invokeIpc('contextMenu:edit', command),
  contextMenuReplaceMisspelling: (word: string) =>
    invokeIpc('contextMenu:replaceMisspelling', word),
  contextMenuAddToDictionary: (word: string) => invokeIpc('contextMenu:addToDictionary', word),

  setWindowTitle: (title: string) => invokeIpc('window:setTitle', title),
  screenshotSaveTempFile: (dataUri: string) => invokeIpc('screenshot:saveTempFile', dataUri),
  attachmentsWriteImage: (dataUri: string) => invokeIpc('attachments:writeImage', dataUri),
  // Native save/open dialogs for the workspace file; return the chosen path (or
  // null when cancelled). The renderer then drives workspace:saveAs / :open.
  workspaceSaveAsDialog: () => invokeIpc('dialog:saveWorkspace'),
  workspaceOpenDialog: () => invokeIpc('dialog:openWorkspace'),

  /** Main asks before the window closes or the app quits (WS24-13 leave-chat gate). */
  onRequestClose: (callback: () => void): (() => void) => onIpc('app:request-close', callback),
  /** Tell main the renderer is handling the close (stops its no-answer timeout). */
  ackClose: (): void => sendIpc('app:close-ack'),
  /** Answer a close request: true closes or quits, false cancels. */
  respondClose: (proceed: boolean): void => sendIpc('app:close-response', proceed),
  // Ctrl+W close-tab shortcut — intercepted in main to prevent Chromium closing the window
  onCloseTab: (callback: () => void): (() => void) => onIpc('shortcut:close-tab', callback),

  // Native menu IPC — macOS dispatches menu actions here; renderer handles them
  onMenuAction: (callback: (action: string) => void): (() => void) =>
    onIpc('menu:execute', callback),
  setSpacesMenu: (model: SpacesMenuModel): void => sendIpc('menu:set-spaces', model),

  // Appearance IPC (WS-B-1)
  setTitleBarOverlay: (color: string, symbolColor?: string) =>
    invokeIpc('window:setTitleBarOverlay', color, symbolColor),
  setNativeColorMode: (mode: 'system' | 'light' | 'dark') =>
    invokeIpc('window:setNativeColorMode', mode),
  notify: (req: NotifyRequest) => {
    sendIpc('notifications:notify', req)
  },
  notificationTest: () => invokeIpc('notifications:test'),
  notificationNtfyTest: () => invokeIpc('notifications:ntfyTest'),
  onNotificationActivate: (callback: (target: NotificationTarget) => void): (() => void) =>
    onIpc('notifications:activate', callback),
  onNotificationToast: (callback: (toast: NotificationToast) => void): (() => void) =>
    onIpc('notifications:toast', callback),

  // Capability detection — which agent CLIs / bundled engines are present
  capabilitiesDetect: () => invokeIpc('capabilities:detect'),
  capabilitiesRefresh: () => invokeIpc('capabilities:refresh'),

  // External editor IPC (M1 — WS-E)
  editorOpenExternal: (filePath: string, line?: number) =>
    invokeIpc('editor:openExternal', filePath, line),

  // Renderer diagnostics transport (replaces raw window.electron.ipcRenderer)
  diagReport: (report: DiagReport): void => sendIpc('diag:report', report),
  diagReportSync: (report: DiagReport): boolean => sendSyncIpc('diag:reportSync', report),
  diagDump: (limit?: number) => invokeIpc('diag:dump', limit),
  diagLogPath: () => invokeIpc('diag:logPath'),
  diagCaptureBugReport: (input?: BugReportCaptureInput) =>
    invokeIpc('diag:captureBugReport', input),
  // Bug report agent diagnosis P2 (WS56-10)
  bugReportInspectEnv: (input?: DiagnosisEnvInspectInput) =>
    invokeIpc('bugReport:inspectEnv', input),
  bugReportCheckGhAuth: () => invokeIpc('bugReport:checkGhAuth'),
  bugReportPrepareWorkspace: (input: DiagnosisWorkspacePrepareInput) =>
    invokeIpc('bugReport:prepareWorkspace', input),
  bugReportGetDiff: (workspacePath: string) => invokeIpc('bugReport:getDiff', workspacePath),
  bugReportCreateDraftPr: (input: DiagnosisDraftPrInput) =>
    invokeIpc('bugReport:createDraftPr', input),
  bugReportRemoveWorkspace: (input: DiagnosisWorkspaceRemoveInput) =>
    invokeIpc('bugReport:removeWorkspace', input),
  /** An agent tool needs the Preview panel shown (WS18-7): reveal it without taking focus. */
  onKleronOpenPreview: (callback: (payload: { sessionId: string }) => void): (() => void) =>
    onIpc('kleron:open-preview', callback),

  // Agent-driven navigation (0.9 — B3) — KleronMcpService broadcasts these when
  // a live agent asks Kleron to surface a wiki doc / kanban card.
  onKleronOpenDoc: (callback: (payload: { path: string }) => void): (() => void) =>
    onIpc('kleron:open-doc', callback),
  onKleronOpenCard: (callback: (payload: { taskId: string }) => void): (() => void) =>
    onIpc('kleron:open-card', callback),
  onKleronOpenArtifact: (callback: (payload: ArtifactOpenPayload) => void): (() => void) =>
    onIpc('kleron:open-artifact', callback),
  onKleronOpenProject: (
    callback: (payload: { path: string; name: string }) => void
  ): (() => void) => onIpc('kleron:open-project', callback)
}
