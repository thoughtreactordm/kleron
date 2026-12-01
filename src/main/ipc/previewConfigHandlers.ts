import { type BrowserWindow } from 'electron'
import { previewConfigService } from '../services/PreviewConfigService'
import type {
  PreviewBuildConfig,
  ProjectPreviewConfig,
  ResolvedPreviewConfig
} from '../../shared/previewConfig'
import { handleIpc } from './typedIpc'

export function registerPreviewConfigHandlers(
  getProjectPath: () => string | null,
  getMainWindow: () => BrowserWindow | null
): void {
  // Resolve which folder's config to read/write. Callers pass the active repo
  // path (WS19 multi-root) so each workspace folder keeps its own preview
  // configs; omitting it falls back to the PM root for back-compat.
  function resolveProject(projectPath?: string | null): string {
    const p = projectPath || getProjectPath()
    if (!p) throw new Error('No project is open')
    return p
  }

  handleIpc('preview-config:get', (_event, projectPath?: string): ResolvedPreviewConfig => {
    const root = resolveProject(projectPath)
    return { ...previewConfigService.get(root), saved: previewConfigService.has(root) }
  })

  handleIpc(
    'preview-config:setConfigs',
    (_event, configs: PreviewBuildConfig[], projectPath?: string): void => {
      previewConfigService.setConfigs(resolveProject(projectPath), configs)
    }
  )

  handleIpc('preview-config:setActive', (_event, id: string, projectPath?: string): void => {
    previewConfigService.setActiveConfig(resolveProject(projectPath), id)
  })

  previewConfigService.on('changed', (projectPath: string, config: ProjectPreviewConfig) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send('preview-config:changed', { projectPath, config })
    }
  })
}
