import { isLinux } from '@shared/platform'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { EventEmitter } from 'node:events'
import chokidar, { type FSWatcher } from 'chokidar'
import { parse as parseToml } from 'smol-toml'
import {
  parseNoctaliaPalette,
  syncsDesktopPalette,
  type DesktopPalette,
  type NoctaliaStatus,
  type NoctaliaVersion,
  type ThemeColorSource
} from '@shared/theme/noctalia'
import { parseKdeGlobals, parseOmarchyColors } from '@shared/theme/desktopPalettes'
import { settingsService } from '../services/SettingsService'
import { broadcast } from '../services/windowBroadcast'
import { setupMatugen, setupNoctalia } from './noctaliaSetup'
import { handleIpc } from '../ipc/typedIpc'

/**
 * One watcher serves every desktop color source. Each names the file it reads,
 * the directory to watch for it, and how to turn its content into a palette.
 */
interface DesktopSource {
  label: string
  file: () => string
  /** Watched rather than the file, so atomic replacement and a late first write work. */
  watchDir: (file: string) => string
  /** Kleron writes the file through a template; the directory may be created for it. */
  ownsDir: boolean
  /** Depth below `watchDir`; any change re-reads, and an unchanged palette is dropped. */
  depth: number
  read: (text: string) => DesktopPalette
  waiting: string
}

const stateHome = (): string =>
  process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state')
const configHome = (): string => process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')

/**
 * Noctalia and matugen each have a single `kleron` template slot, so their
 * palettes live at instance-independent paths that dev and packaged builds
 * both watch — never under userData, which dev builds suffix with `-dev`.
 */
const SOURCES: Record<Exclude<ThemeColorSource, 'kleron'>, DesktopSource> = {
  noctalia: {
    label: 'Noctalia',
    file: () => path.join(stateHome(), 'kleron', 'noctalia-palette.json'),
    watchDir: path.dirname,
    ownsDir: true,
    depth: 0,
    read: (text) => parseNoctaliaPalette(JSON.parse(text)),
    waiting: 'Waiting for Noctalia. Run setup, then apply a Noctalia color scheme.'
  },
  matugen: {
    label: 'matugen',
    file: () => path.join(stateHome(), 'kleron', 'matugen-palette.json'),
    watchDir: path.dirname,
    ownsDir: true,
    depth: 0,
    read: (text) => parseNoctaliaPalette(JSON.parse(text)),
    waiting: 'Waiting for matugen. Run setup, then run matugen to generate colors.'
  },
  kde: {
    label: 'KDE',
    file: () => path.join(configHome(), 'kdeglobals'),
    watchDir: path.dirname,
    ownsDir: false,
    depth: 0,
    read: parseKdeGlobals,
    waiting: 'Waiting for KDE colors. Apply a color scheme in System Settings → Colors.'
  },
  omarchy: {
    label: 'Omarchy',
    file: () => path.join(configHome(), 'omarchy', 'current', 'theme', 'colors.toml'),
    // `current/theme` is replaced on a theme switch, so watch above it.
    watchDir: (file) => path.dirname(path.dirname(file)),
    ownsDir: false,
    depth: 1,
    read: (text) => parseOmarchyColors(parseToml(text)),
    waiting: 'Waiting for Omarchy. Select an Omarchy theme, then retry.'
  }
}

const changes = new EventEmitter()
let watcher: FSWatcher | null = null
let watching: ThemeColorSource = 'kleron'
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

function readPalette(source: DesktopSource): void {
  try {
    if (fs.statSync(status.palettePath).size > 64 * 1024) throw new Error('Palette exceeds 64 KiB.')
    const palette = source.read(fs.readFileSync(status.palettePath, 'utf8'))
    publish({ ...status, state: 'synced', palette, message: `Synced with ${source.label}.` })
  } catch (error) {
    // surfaced: published as the theme status (waiting/error) with a message for the UI
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
    publish({
      ...status, // Keep the last valid palette during replacement or malformed writes.
      state: missing ? 'waiting' : 'error',
      message: missing
        ? source.waiting
        : `Could not load ${source.label} colors: ${(error as Error).message} Fix the file, then retry.`
    })
  }
}

export function stopNoctaliaThemeSync(): void {
  const previous = watcher
  watcher = null
  watching = 'kleron'
  if (previous)
    void previous.close().catch((error) => console.error('[noctalia] watcher cleanup', error))
}

function syncSource(): void {
  const selected = settingsService.get('theme.colorSource')
  if (!syncsDesktopPalette(selected) || selected === 'kleron') {
    stopNoctaliaThemeSync()
    publish({
      ...status,
      palette: null,
      state: isLinux() ? 'disabled' : 'unsupported',
      message: ''
    })
    return
  }
  if (watcher && watching === selected) return
  stopNoctaliaThemeSync()
  const source = SOURCES[selected]
  // A different source's palette must not linger while the new one loads; a
  // retry of the same source keeps its last valid palette.
  const file = source.file()
  if (file !== status.palettePath) status = { ...status, palette: null, palettePath: file }
  readPalette(source)
  const dir = source.watchDir(status.palettePath)
  if (source.ownsDir) fs.mkdirSync(dir, { recursive: true })
  const current = chokidar.watch(dir, {
    depth: source.depth,
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 250, pollInterval: 100 }
  })
  watcher = current
  watching = selected
  current.on('all', (_event, file) => {
    if (watcher !== current) return
    if (source.depth > 0 || file === status.palettePath) readPalette(source)
  })
  current.on('ready', () => {
    if (watcher === current) readPalette(source)
  })
  current.on('error', (error) => {
    if (watcher === current) {
      stopNoctaliaThemeSync()
      publish({
        ...status,
        state: 'error',
        message: `${source.label} file watch failed: ${String(error)}. Retry in Appearance settings.`
      })
    }
  })
}

export function installNoctaliaThemeSync(): void {
  settingsService.on('changed', syncSource)
  syncSource()
  handleIpc('theme:noctaliaStatus', () => status)
  handleIpc('theme:noctaliaRetry', () => {
    stopNoctaliaThemeSync()
    syncSource()
    return status
  })
  handleIpc('theme:noctaliaSetup', (_event, version: NoctaliaVersion) => {
    if (!isLinux()) throw new Error('Noctalia integration is available on Linux only.')
    const legacyDir = process.env.NOCTALIA_CONFIG_DIR
    const modernDir = process.env.NOCTALIA_CONFIG_HOME
    if (version === 'auto' && legacyDir && modernDir && legacyDir !== modernDir) {
      throw new Error('Both Noctalia config directories are set. Select the version to configure.')
    }
    const override =
      version === 'v4' ? legacyDir : version === 'v5' ? modernDir : legacyDir || modernDir
    const configDir = override || path.join(configHome(), 'noctalia')
    const stateDir = process.env.NOCTALIA_STATE_HOME || path.join(stateHome(), 'noctalia')
    return setupNoctalia(
      configDir,
      SOURCES.noctalia.file(),
      version,
      path.join(stateDir, 'settings.toml')
    )
  })
  handleIpc('theme:matugenSetup', () => {
    if (!isLinux()) throw new Error('matugen integration is available on Linux only.')
    return setupMatugen(path.join(configHome(), 'matugen'), SOURCES.matugen.file())
  })
}
