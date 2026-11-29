import { ipcMain, dialog, shell, BrowserWindow } from 'electron'
import { writeFile, copyFile } from 'node:fs/promises'
import { join, basename } from 'node:path'
import {
  ARTIFACT_TYPE_INFO,
  type ArtifactBlockedRequest,
  type ArtifactExportResult,
  type ArtifactRefineRequest,
  type ArtifactVersionRef
} from '../../shared/artifacts'
import { artifactRefineService } from '../services/artifacts/artifactRefineHost'
import { artifactStoreService } from '../services/artifacts/ArtifactStoreService'
import { artifactViewService } from '../services/artifacts/ArtifactViewService'

/**
 * Register the renderer-facing artifact channels. Store *writes* stay in main —
 * artifacts are ingested by the `kleron_create_artifact` tool (WS14-2), not by
 * the renderer — but the panel drives its own view lifecycle and the toolbar's
 * export actions, both of which need main-process privileges.
 */
export function registerArtifactHandlers(getMainWindow: () => BrowserWindow | null): void {
  ipcMain.handle('artifacts:list', () => artifactStoreService.list())

  ipcMain.handle('artifacts:get', (_event, id: string) => artifactStoreService.get(id))

  ipcMain.handle('artifacts:readVersion', (_event, id: string, version?: ArtifactVersionRef) =>
    artifactStoreService.readVersion(id, version ?? 'latest')
  )

  // Artifacts are real files, so "open the source" is just an editor tab on a
  // path — but the renderer must not assemble that path itself, since the store
  // is the only thing that confines an id / `meta.json` filename to its own
  // directory (WS14-8).
  ipcMain.handle(
    'artifacts:versionPath',
    (_event, id: string, version?: ArtifactVersionRef): string | null => {
      const source = resolveVersionFile(id, version)
      return 'error' in source ? null : source.path
    }
  )

  // ── View lifecycle (html only) ────────────────────────────────────────────

  ipcMain.handle('artifacts:openView', (_event, id: string, version?: ArtifactVersionRef) =>
    artifactViewService.open(id, version ?? 'latest')
  )

  ipcMain.handle('artifacts:closeView', (_event, id: string) => artifactViewService.close(id))

  // ── Refine with… (WS14-11) ────────────────────────────────────────────────
  // The one renderer-initiated write path: the run itself is dispatched and
  // ingested in main, so the renderer only ever asks for one and watches the
  // `artifacts:refine-state` broadcasts that follow.

  ipcMain.handle('artifacts:refine', (_event, request: ArtifactRefineRequest) =>
    artifactRefineService.start(request)
  )

  ipcMain.handle('artifacts:refineCancel', (_event, runId: string) =>
    artifactRefineService.cancel(runId)
  )

  ipcMain.handle('artifacts:refineActive', (_event, artifactId: string) =>
    artifactRefineService.activeRun(artifactId)
  )

  // ── Toolbar actions ───────────────────────────────────────────────────────

  ipcMain.handle(
    'artifacts:openExternal',
    async (_event, id: string, version?: ArtifactVersionRef): Promise<ArtifactExportResult> => {
      const source = resolveVersionFile(id, version)
      if ('error' in source) return { saved: false, error: source.error }
      // Artifacts are real files on disk, so the OS opens the `.html` in the
      // user's default browser directly — `kleron-artifact://` means nothing
      // outside the app.
      const failure = await shell.openPath(source.path)
      return failure ? { saved: false, error: failure } : { saved: true, path: source.path }
    }
  )

  ipcMain.handle(
    'artifacts:saveAs',
    async (_event, id: string, version?: ArtifactVersionRef): Promise<ArtifactExportResult> => {
      const source = resolveVersionFile(id, version)
      if ('error' in source) return { saved: false, error: source.error }

      const ext = ARTIFACT_TYPE_INFO[source.type].ext
      const target = await showSave(getMainWindow(), `${slugify(source.title)}.${ext}`, [
        { name: source.type.toUpperCase(), extensions: [ext] }
      ])
      if (!target) return { saved: false }

      try {
        await copyFile(source.path, target)
        return { saved: true, path: target }
      } catch (err) {
        // surfaced: returned to the renderer as saved:false with the error
        return { saved: false, error: (err as Error).message }
      }
    }
  )

  ipcMain.handle(
    'artifacts:saveScreenshot',
    async (_event, id: string, dataUri: string): Promise<ArtifactExportResult> => {
      const meta = artifactStoreService.get(id)
      const base64 = dataUri.replace(/^data:image\/\w+;base64,/, '')
      if (!base64 || base64 === dataUri) return { saved: false, error: 'Malformed screenshot data' }

      const target = await showSave(getMainWindow(), `${slugify(meta?.title ?? id)}.png`, [
        { name: 'PNG image', extensions: ['png'] }
      ])
      if (!target) return { saved: false }

      try {
        await writeFile(target, Buffer.from(base64, 'base64'))
        return { saved: true, path: target }
      } catch (err) {
        // surfaced: returned to the renderer as saved:false with the error
        return { saved: false, error: (err as Error).message }
      }
    }
  )

  // Cancelled requests surface in the panel — a silently dropped CDN fetch is
  // the most confusing failure the egress policy can produce.
  artifactViewService.setBlockedListener((blocked: ArtifactBlockedRequest) => {
    const window = getMainWindow()
    if (!window || window.isDestroyed()) return
    window.webContents.send('artifacts:blocked-request', blocked)
  })
}

/** Absolute path of a version's file on disk, or a reason it can't be resolved. */
function resolveVersionFile(
  id: string,
  version: ArtifactVersionRef = 'latest'
): { path: string; title: string; type: keyof typeof ARTIFACT_TYPE_INFO } | { error: string } {
  const meta = artifactStoreService.get(id)
  if (!meta) return { error: `Artifact "${id}" no longer exists.` }

  const resolved = artifactStoreService.resolveVersion(meta, version)
  if (!resolved) return { error: `Artifact "${id}" has no version ${String(version)}.` }

  return {
    path: join(artifactStoreService.artifactDir(id), basename(resolved.file)),
    title: meta.title,
    type: meta.type
  }
}

async function showSave(
  window: BrowserWindow | null,
  defaultName: string,
  filters: Electron.FileFilter[]
): Promise<string | null> {
  const options = { defaultPath: defaultName, filters }
  const result = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options)
  return result.canceled || !result.filePath ? null : result.filePath
}

/** Agent-authored titles are freeform; make one safe to use as a filename. */
function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return slug || 'artifact'
}
