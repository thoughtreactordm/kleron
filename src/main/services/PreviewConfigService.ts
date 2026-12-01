import { app } from 'electron'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { EventEmitter } from 'events'
import { detectSupportSync } from '../preview/previewSupportDetection'
import {
  DEFAULT_PREVIEW_CONFIG_ID,
  normalizePreviewConfig,
  type PreviewBuildConfig,
  type ProjectPreviewConfig
} from '../../shared/previewConfig'

const DEFAULT_CONFIG_NAME = 'Dev Server'

/**
 * The config a folder gets before the user saves one, seeded from detection
 * (WS18-12 G2): the detected dev/start/serve script for a web or unknown
 * folder. A native (Electron/Tauri) or command-less folder gets an empty
 * command, so nothing launches until the user picks one.
 */
function defaultConfigFor(projectPath: string): ProjectPreviewConfig {
  const support = detectSupportSync(projectPath)
  const runnable = support.previewable === 'web' || support.previewable === 'unknown'
  return {
    configs: [
      {
        id: DEFAULT_PREVIEW_CONFIG_ID,
        name: DEFAULT_CONFIG_NAME,
        command: runnable ? (support.devCommand ?? '') : ''
      }
    ],
    activeId: DEFAULT_PREVIEW_CONFIG_ID
  }
}

function hashProjectPath(projectPath: string): string {
  return crypto.createHash('sha256').update(projectPath).digest('hex').slice(0, 16)
}

function configDir(): string {
  return path.join(app.getPath('userData'), 'preview-configs')
}

function configPathForProject(projectPath: string): string {
  return path.join(configDir(), `${hashProjectPath(projectPath)}.json`)
}

class PreviewConfigService extends EventEmitter {
  /** Folders whose migrated ids couldn't be saved, so get() warns once, not on every read. */
  private readonly migrateWarned = new Set<string>()

  get(projectPath: string): ProjectPreviewConfig {
    const filePath = configPathForProject(projectPath)
    let raw: unknown
    try {
      raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
    } catch {
      // no saved preview config yet (or unreadable JSON): fall back to the detected default
      return defaultConfigFor(projectPath)
    }
    const normalized = normalizePreviewConfig(raw, () => crypto.randomUUID())
    if (!normalized) return defaultConfigFor(projectPath)
    // A file from before config ids (WS45-5): write the ids back so they stay stable.
    if (normalized.migrated) {
      try {
        this.write(filePath, normalized.config)
      } catch (err) {
        if (this.migrateWarned.has(projectPath)) return normalized.config
        this.migrateWarned.add(projectPath)
        console.warn('[preview-config] could not save migrated config ids', {
          projectPath,
          error: String(err)
        })
      }
    }
    return normalized.config
  }

  /** True once the user has saved a config for this folder (get() falls back to a default otherwise). */
  has(projectPath: string): boolean {
    return fs.existsSync(configPathForProject(projectPath))
  }

  /** The user-saved active config, or null when the folder has none saved. */
  getSavedActive(projectPath: string): PreviewBuildConfig | null {
    if (!this.has(projectPath)) return null
    const { configs, activeId } = this.get(projectPath)
    return configs.find((c) => c.id === activeId) ?? configs[0] ?? null
  }

  set(projectPath: string, config: ProjectPreviewConfig): void {
    this.write(configPathForProject(projectPath), config)
    this.emit('changed', projectPath, config)
  }

  private write(filePath: string, config: ProjectPreviewConfig): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8')
  }

  setConfigs(projectPath: string, configs: PreviewBuildConfig[]): void {
    const current = this.get(projectPath)
    const activeStillExists = configs.some((c) => c.id === current.activeId)
    this.set(projectPath, {
      configs,
      activeId: activeStillExists ? current.activeId : (configs[0]?.id ?? '')
    })
  }

  setActiveConfig(projectPath: string, id: string): void {
    const current = this.get(projectPath)
    this.set(projectPath, { ...current, activeId: id })
  }

  delete(projectPath: string): void {
    const filePath = configPathForProject(projectPath)
    try {
      fs.unlinkSync(filePath)
    } catch {
      // file didn't exist
    }
  }
}

export const previewConfigService = new PreviewConfigService()
