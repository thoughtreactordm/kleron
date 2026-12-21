import { app, BrowserWindow, dialog } from 'electron'
import path from 'path'
import {
  DEFAULT_THEME_ID,
  THEME_FILE_EXTENSION,
  findTheme,
  validateThemeFile,
  type KleronThemeFile,
  type ThemeDeleteResult,
  type ThemeExportResult,
  type ThemeImportResult,
  type ThemeOpenCssResult,
  type ThemeSaveResult
} from '@shared/theme'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import { allowAppRoot } from '../services/projectState'
import { settingsService } from '../services/SettingsService'
import { broadcast } from '../services/windowBroadcast'
import { createThemeStore, type ThemeStore } from '../theme/themeStore'
import { handleIpc } from './typedIpc'

let store: ThemeStore | null = null

export function themesDir(): string {
  return path.join(app.getPath('userData'), 'themes')
}

function getStore(): ThemeStore {
  if (!store) {
    throw new Error('Theme store has not been initialized')
  }
  return store
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function registerThemeHandlers(getMainWindow: () => BrowserWindow | null): void {
  const dir = themesDir()
  allowAppRoot(dir)

  store = createThemeStore(dir, {
    onDiagnostics: (event) => {
      getDiagnosticsLog().record({
        src: 'main',
        level: event.level,
        tag: event.tag,
        msg: event.msg,
        data: event.data
      })
    },
    onThemesChanged: () => {
      broadcast('themes:changed')
    },
    onCssUpdated: (payload) => {
      if (!payload.error && payload.css !== null) {
        const activeId = settingsService.get('theme.activeCustomId')
        const matchesActive =
          (payload.id === null && activeId === null) ||
          (payload.id !== null && payload.id === activeId)
        if (matchesActive && settingsService.get('theme.customCss') !== payload.css) {
          settingsService.set('theme.customCss', payload.css)
        }
      }
      broadcast('themes:css-updated', payload)
    }
  })

  handleIpc('themes:list', async (): Promise<KleronThemeFile[]> => getStore().list())

  handleIpc('themes:save', async (_e, req: unknown): Promise<ThemeSaveResult> => {
    if (!isRecord(req) || !('theme' in req)) {
      throw new Error('Invalid theme save request')
    }
    return getStore().save(req.theme)
  })

  handleIpc('themes:delete', async (_e, req: unknown): Promise<ThemeDeleteResult> => {
    if (!isRecord(req) || typeof req.id !== 'string' || req.id.length === 0) {
      throw new Error('Invalid theme delete request')
    }
    const result = await getStore().delete(req.id)
    if (settingsService.get('theme.activeCustomId') === req.id) {
      settingsService.set('theme.activeCustomId', null)
      settingsService.set('theme.overrides', {})
      settingsService.set('theme.customCss', '')
      if (!findTheme(settingsService.get('theme.name'))) {
        settingsService.set('theme.name', DEFAULT_THEME_ID)
      }
    }
    return result
  })

  handleIpc('themes:import', async (e): Promise<ThemeImportResult> => {
    const parentWin = BrowserWindow.fromWebContents(e.sender) ?? getMainWindow()
    const opts: Electron.OpenDialogOptions = {
      title: 'Import Kleron Theme',
      properties: ['openFile'],
      filters: [
        { name: 'Kleron Themes (*.kleron-theme.json, *.json)', extensions: ['json'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    }
    const result = parentWin
      ? await dialog.showOpenDialog(parentWin, opts)
      : await dialog.showOpenDialog(opts)
    if (result.canceled || result.filePaths.length === 0) {
      return { cancelled: true }
    }
    return getStore().importFromFile(result.filePaths[0])
  })

  handleIpc('themes:export', async (e, req: unknown): Promise<ThemeExportResult> => {
    if (!isRecord(req)) {
      throw new Error('Invalid theme export request')
    }

    let theme: KleronThemeFile
    if (typeof req.id === 'string' && req.id.length > 0) {
      const saved = await getStore().get(req.id)
      if (!saved) {
        throw new Error(`Theme "${req.id}" was not found.`)
      }
      theme = saved
    } else if ('theme' in req && req.theme !== undefined) {
      const validated = validateThemeFile(req.theme, { allowMissingTimestamps: true })
      if (!validated.ok) {
        throw new Error(validated.error)
      }
      theme = validated.theme
    } else {
      throw new Error('Theme export requires either a theme id or theme payload')
    }

    const parentWin = BrowserWindow.fromWebContents(e.sender) ?? getMainWindow()
    const opts: Electron.SaveDialogOptions = {
      title: 'Export Kleron Theme',
      defaultPath: `${theme.id}${THEME_FILE_EXTENSION}`,
      filters: [{ name: 'Kleron Theme (*.kleron-theme.json)', extensions: ['json'] }]
    }
    const result = parentWin
      ? await dialog.showSaveDialog(parentWin, opts)
      : await dialog.showSaveDialog(opts)
    if (result.canceled || !result.filePath) {
      return { cancelled: true }
    }
    const targetPath = result.filePath.toLowerCase().endsWith('.json')
      ? result.filePath
      : `${result.filePath}${THEME_FILE_EXTENSION}`
    return getStore().exportToFile(theme, targetPath)
  })

  handleIpc('themes:open-css-in-editor', async (_e, req?: unknown): Promise<ThemeOpenCssResult> => {
    let id: string | undefined
    if (req !== undefined) {
      if (!isRecord(req)) {
        throw new Error('Invalid theme CSS open request')
      }
      if (req.id !== undefined) {
        if (typeof req.id !== 'string' || req.id.length === 0) {
          throw new Error('Invalid theme ID')
        }
        id = req.id
      }
    }
    const activeId = settingsService.get('theme.activeCustomId')
    const shouldSeedLive = id === undefined ? activeId === null : id === activeId
    const initialCss = shouldSeedLive ? settingsService.get('theme.customCss') : undefined
    return getStore().materializeCss(id, initialCss)
  })
}

export function stopThemeWatchers(): void {
  store?.stopWatching()
}
