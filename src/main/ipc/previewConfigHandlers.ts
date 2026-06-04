import { ipcMain, type BrowserWindow } from 'electron'
import { previewConfigService } from '../services/PreviewConfigService'
import type { PreviewBuildConfig, ProjectPreviewConfig } from '../../shared/previewConfig'

export function registerPreviewConfigHandlers(
  getProjectPath: () => string | null,
  getMainWindow: () => BrowserWindow | null
): void {
  function requireProject(): string {
    const p = getProjectPath()
    if (!p) throw new Error('No project is open')
    return p
  }

  ipcMain.handle('preview-config:get', (): ProjectPreviewConfig => {
    return previewConfigService.get(requireProject())
  })

  ipcMain.handle('preview-config:setConfigs', (_event, configs: PreviewBuildConfig[]): void => {
    previewConfigService.setConfigs(requireProject(), configs)
  })

  ipcMain.handle('preview-config:setActive', (_event, name: string): void => {
    previewConfigService.setActiveConfig(requireProject(), name)
  })

  previewConfigService.on('changed', (_projectPath: string, config: ProjectPreviewConfig) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send('preview-config:changed', config)
    }
  })
}
