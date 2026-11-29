import { isLinux } from '@shared/platform'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { EventEmitter } from 'node:events'
import { ipcMain } from 'electron'
import chokidar, { type FSWatcher } from 'chokidar'
import {
  parseNoctaliaPalette,
  type NoctaliaStatus,
  type NoctaliaVersion
} from '@shared/theme/noctalia'
import { settingsService } from '../services/SettingsService'
import { broadcast } from '../services/windowBroadcast'
import { setupNoctalia } from './noctaliaSetup'

const changes = new EventEmitter()
let watcher: FSWatcher | null = null
let status: NoctaliaStatus = { state: 'disabled', palette: null, message: '', palettePath: '' }

export function getNoctaliaStatus(): NoctaliaStatus {
  return status
}

export function onNoctaliaChanged(callback: () => void): () => void {
  changes.on('changed', callback)
  return () => {
    changes.off('changed', callback)
  }
}

function publish(next: NoctaliaStatus): void {
  if (JSON.stringify(status) === JSON.stringify(next)) return
  status = next
  changes.emit('changed')
  broadcast('theme:noctaliaChanged', status)
}

function readPalette(): void {
  try {
    if (fs.statSync(status.palettePath).size > 64 * 1024) throw new Error('Palette exceeds 64 KiB.')
    const palette = parseNoctaliaPalette(JSON.parse(fs.readFileSync(status.palettePath, 'utf8')))
    publish({ ...status, state: 'synced', palette, message: 'Synced with Noctalia.' })
  } catch (error) {
    // surfaced: published as the theme status (waiting/error) with a message for the UI
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
    publish({
      ...status, // Keep the last valid palette during replacement or malformed writes.
      state: missing ? 'waiting' : 'error',
      message: missing
        ? 'Waiting for Noctalia. Run setup, then apply a Noctalia color scheme.'
        : `Could not load Noctalia colors: ${(error as Error).message} Regenerate the palette, then retry.`
    })
  }
}

export function stopNoctaliaThemeSync(): void {
  const previous = watcher
  watcher = null
  if (previous)
    void previous.close().catch((error) => console.error('[noctalia] watcher cleanup', error))
}

function syncSource(): void {
  const enabled = isLinux() && settingsService.get('theme.colorSource') === 'noctalia'
  if (!enabled) {
    stopNoctaliaThemeSync()
    publish({
      ...status,
      palette: null,
      state: isLinux() ? 'disabled' : 'unsupported',
      message: ''
    })
    return
  }
  if (watcher) return
  readPalette()
  // Watch the parent so atomic rename/replacement and a not-yet-generated file work.
  fs.mkdirSync(path.dirname(status.palettePath), { recursive: true })
  const current = chokidar.watch(path.dirname(status.palettePath), {
    depth: 0,
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 250, pollInterval: 100 }
  })
  watcher = current
  current.on('all', (_event, file) => {
    if (watcher === current && file === status.palettePath) readPalette()
  })
  current.on('ready', () => {
    if (watcher === current) readPalette()
  })
  current.on('error', (error) => {
    if (watcher === current) {
      stopNoctaliaThemeSync()
      publish({
        ...status,
        state: 'error',
        message: `Noctalia file watch failed: ${String(error)}. Retry in Appearance settings.`
      })
    }
  })
}

/**
 * Noctalia has a single `kleron` template slot, so the palette lives at one
 * instance-independent path that dev and packaged builds both watch — never
 * under userData, which dev builds suffix with `-dev`.
 */
function sharedPalettePath(): string {
  const stateHome = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state')
  return path.join(stateHome, 'kleron', 'noctalia-palette.json')
}

export function installNoctaliaThemeSync(): void {
  status = { ...status, palettePath: sharedPalettePath() }
  settingsService.on('changed', syncSource)
  syncSource()
  ipcMain.handle('theme:noctaliaStatus', () => status)
  ipcMain.handle('theme:noctaliaRetry', () => {
    stopNoctaliaThemeSync()
    syncSource()
    return status
  })
  ipcMain.handle('theme:noctaliaSetup', (_event, version: NoctaliaVersion) => {
    if (!isLinux()) throw new Error('Noctalia integration is available on Linux only.')
    const legacyDir = process.env.NOCTALIA_CONFIG_DIR
    const modernDir = process.env.NOCTALIA_CONFIG_HOME
    if (version === 'auto' && legacyDir && modernDir && legacyDir !== modernDir) {
      throw new Error('Both Noctalia config directories are set. Select the version to configure.')
    }
    const override =
      version === 'v4' ? legacyDir : version === 'v5' ? modernDir : legacyDir || modernDir
    const configDir =
      override ||
      path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'noctalia')
    const stateDir =
      process.env.NOCTALIA_STATE_HOME ||
      path.join(
        process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'),
        'noctalia'
      )
    return setupNoctalia(
      configDir,
      status.palettePath,
      version,
      path.join(stateDir, 'settings.toml')
    )
  })
}
