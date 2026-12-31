import { contextBridge, webUtils } from 'electron'
import { previewApi } from './preview'
import { invokeIpc, sendSyncIpc } from './ipc'
import { agentsApi } from './domains/agents'
import { artifactsApi } from './domains/artifacts'
import { blueprintsApi } from './domains/blueprints'
import { chatApi } from './domains/chat'
import { editorApi } from './domains/editor'
import { fsApi } from './domains/fs'
import { gitApi } from './domains/git'
import { hubVaultApi } from './domains/hubVault'
import { kanbanApi } from './domains/kanban'
import { missionsApi } from './domains/missions'
import { modelApi } from './domains/model'
import { popoutApi } from './domains/popout'
import { previewPanelApi } from './domains/preview'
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

// Resolved diagnostics on/off flag. The renderer cannot read `app.isPackaged`, so main hands over
// the resolved boolean synchronously at preload init, before the diagnostics installer decides
// whether to run its dock health probes.
const diagnosticsEnabled = sendSyncIpc('diagnostics:enabled')

// Whether this window was created with translucent Glass backing and whether the current platform
// and session support it.
const glassWindowState = sendSyncIpc('window:glassBacking')

// Main sends change events (fs, git, kanban, workstreams, wiki, prose) for every live space, each
// tagged with its spaces. The bridges below hand the tag to the renderer, whose per-space stores
// route it.

// `window.api` is built from the domain modules under ./domains, and `Window['api']` derives from
// this object. contextBridge strips functions inside nested objects, so every method must be a
// top-level property; the domains are spread flat.
const api = {
  // Platform info — synchronously available in the renderer at module init
  platform: process.platform as NodeJS.Platform,
  windowsBuild,
  diagnosticsEnabled,
  glassWindowState,
  // The disk path of a File from an OS drop; '' for one with no backing file.
  pathForFile: (file: File): string => webUtils.getPathForFile(file),

  ...systemApi,
  ...fsApi,
  ...terminalApi,
  ...gitApi,
  ...workspaceApi,
  ...kanbanApi,
  ...wikiApi,
  ...chatApi,
  ...missionsApi,
  ...hubVaultApi,
  ...agentsApi,
  ...squadApi,
  ...editorApi,
  ...previewPanelApi,
  ...settingsApi,
  ...themesApi,
  ...artifactsApi,
  ...blueprintsApi,
  ...speechApi,
  ...widgetsApi,
  ...modelApi,
  ...popoutApi,

  // Lazy async getter for user directories
  getUserDirs: () => invokeIpc('platform:userDirs')
}

export type KleronApi = typeof api

// Its own world key, not nested under `api`, so the preview picker, inspect and CDP surface lives
// at `window.kleron.preview`. Without context isolation both go on the DOM global instead.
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
