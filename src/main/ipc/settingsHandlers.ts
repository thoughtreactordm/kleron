import { ipcMain, BrowserWindow } from 'electron'
import { settingsService } from '../services/SettingsService'
import type { SettingsSchema } from '@shared/settings'

export function registerSettingsHandlers(getWindow: () => BrowserWindow | null): void {
  // ── Request/response handlers ────────────────────────────────────────────

  ipcMain.handle('settings:get', (_event, key: keyof SettingsSchema) => {
    return settingsService.get(key)
  })

  ipcMain.handle('settings:getAll', () => {
    return settingsService.getAll()
  })

  ipcMain.handle(
    'settings:set',
    (_event, key: keyof SettingsSchema, value: SettingsSchema[keyof SettingsSchema]) => {
      settingsService.set(key, value as never)
    }
  )

  ipcMain.handle('settings:reset', (_event, key: keyof SettingsSchema) => {
    settingsService.reset(key)
  })

  // ── Push events → renderer ───────────────────────────────────────────────

  settingsService.on('changed', (settings: SettingsSchema) => {
    const win = getWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send('settings:changed', settings)
    }
  })

  settingsService.on('openFile', (filePath: string) => {
    const win = getWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send('settings:openFile', filePath)
    }
  })

  // ── settings:openFile invoke (renderer can trigger editor open) ──────────

  ipcMain.handle('settings:openFile', () => {
    settingsService.openInEditor()
  })
}
