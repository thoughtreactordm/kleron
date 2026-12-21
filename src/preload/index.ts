import { contextBridge, webUtils } from 'electron'
import { previewApi } from './preview'
import { invokeIpc, sendSyncIpc } from './ipc'
import { agentsApi } from './domains/agents'
import { artifactsApi } from './domains/artifacts'
import { chatApi } from './domains/chat'
import { editorApi } from './domains/editor'
import { fsApi } from './domains/fs'
import { gitApi } from './domains/git'
import { kanbanApi } from './domains/kanban'
import { modelApi } from './domains/model'
import { popoutApi } from './domains/popout'
import { previewPanelApi } from './domains/preview'
import { remoteApi } from './domains/remote'
import { settingsApi } from './domains/settings'
import { speechApi } from './domains/speech'
import { squadApi } from './domains/squad'
import { systemApi } from './domains/system'
import { terminalApi } from './domains/terminal'
import { themesApi } from './domains/themes'
import { widgetsApi } from './domains/widgets'
import { wikiApi } from './domains/wiki'
import { workspaceApi } from './domains/workspace'

// Windows build number (e.g. 26200 from "10.0.26200"). Used by xterm.js's
// `windowsPty` option to enable the right ConPTY reflow heuristics.
// Fetched via sync IPC so the preload stays sandbox-compatible (no Node `os`).
const windowsBuild = sendSyncIpc('platform:windowsBuild')

// Resolved diagnostics on/off flag (see src/main/diagnostics/mainDiagnostics.ts
// installMainDiagnostics — `diagnostics.mode` resolved against app.isPackaged).
// The renderer has no way to read `app.isPackaged` itself, so main hands over
// the already-resolved boolean here, synchronously, at preload init — the
// renderer diagnostics installer (src/renderer/src/diagnostics/install.ts)
// needs it before it decides whether to run its dock health probes.
const diagnosticsEnabled = sendSyncIpc('diagnostics:enabled')

// Whether this window was created with translucent Glass backing and whether
// the current platform/session supports it (spec-themes-2 TH5).
const glassWindowState = sendSyncIpc('window:glassBacking')

// Main sends change events (fs, git, kanban, workstreams, wiki, prose) for
// every live space, each tagged with its spaces (WS35-10). The bridges below
// hand the tag to the renderer, whose per-space stores route it (WS35-11).

// The renderer's `window.api`. Each domain module under ./domains holds one
// area's methods; their channel types live in src/shared/ipc/contract.ts and
// `Window['api']` is derived from this object (see index.d.ts).
//
// IMPORTANT: contextBridge.exposeInMainWorld does not support nested objects
// containing functions — they get stripped during serialization. All methods
// must be top-level properties on the exposed object, so the domains are
// spread flat rather than nested.
const api = {
  // Platform info — synchronously available in the renderer at module init
  platform: process.platform as NodeJS.Platform,
  windowsBuild,
  diagnosticsEnabled,
  glassWindowState,
  // The disk path of a File from an OS drop; '' for one with no backing file (WS29-11).
  pathForFile: (file: File): string => webUtils.getPathForFile(file),

  ...systemApi,
  ...fsApi,
  ...terminalApi,
  ...gitApi,
  ...workspaceApi,
  ...kanbanApi,
  ...wikiApi,
  ...chatApi,
  ...agentsApi,
  ...squadApi,
  ...editorApi,
  ...previewPanelApi,
  ...settingsApi,
  ...themesApi,
  ...artifactsApi,
  ...speechApi,
  ...widgetsApi,
  ...modelApi,
  ...popoutApi,
  ...remoteApi,

  // Lazy async getter for user directories
  getUserDirs: () => invokeIpc('platform:userDirs')
}

/** The `window.api` surface, derived from the domain modules (WS47-1). */
export type KleronApi = typeof api

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
// Phase X — Preview Mode (WS-C). Exposed as a separate world key per the
// spec; modern Electron contextBridge supports nested objects with functions,
// so the picker/inspect/CDP-wrapper surface lives under `window.kleron.preview`.
const kleron = {
  preview: previewApi
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
    contextBridge.exposeInMainWorld('kleron', kleron)
  } catch (error) {
    console.error('[preload:expose] contextBridge.exposeInMainWorld failed', error)
  }
} else {
  // @ts-ignore (define in dts)
  window.api = api
  // @ts-ignore (define in dts)
  window.kleron = kleron
}
