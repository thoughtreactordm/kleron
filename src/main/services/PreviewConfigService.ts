import { app } from 'electron'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { EventEmitter } from 'events'
import { detectSupportSync } from '../preview/previewSupportDetection'
import type { PreviewBuildConfig, ProjectPreviewConfig } from '../../shared/previewConfig'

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
    configs: [{ name: DEFAULT_CONFIG_NAME, command: runnable ? (support.devCommand ?? '') : '' }],
    activeConfig: DEFAULT_CONFIG_NAME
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
  get(projectPath: string): ProjectPreviewConfig {
    const filePath = configPathForProject(projectPath)
    try {
      const raw = fs.readFileSync(filePath, 'utf-8')
      const data = JSON.parse(raw) as ProjectPreviewConfig
      if (!Array.isArray(data.configs) || data.configs.length === 0) {
        return defaultConfigFor(projectPath)
      }
      return {
        configs: data.configs,
        activeConfig: data.activeConfig || data.configs[0].name
      }
    } catch {
      // no saved preview config yet (or unreadable JSON): fall back to the detected default
      return defaultConfigFor(projectPath)
    }
  }

  /** True once the user has saved a config for this folder (get() falls back to a default otherwise). */
  has(projectPath: string): boolean {
    return fs.existsSync(configPathForProject(projectPath))
  }

  /** The user-saved active config, or null when the folder has none saved. */
  getSavedActive(projectPath: string): PreviewBuildConfig | null {
    if (!this.has(projectPath)) return null
    const { configs, activeConfig } = this.get(projectPath)
    return configs.find((c) => c.name === activeConfig) ?? configs[0] ?? null
  }

  set(projectPath: string, config: ProjectPreviewConfig): void {
    const filePath = configPathForProject(projectPath)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8')
    this.emit('changed', projectPath, config)
  }

  setConfigs(projectPath: string, configs: PreviewBuildConfig[]): void {
    const current = this.get(projectPath)
    const activeStillExists = configs.some((c) => c.name === current.activeConfig)
    this.set(projectPath, {
      configs,
      activeConfig: activeStillExists ? current.activeConfig : (configs[0]?.name ?? '')
    })
  }

  setActiveConfig(projectPath: string, name: string): void {
    const current = this.get(projectPath)
    this.set(projectPath, { ...current, activeConfig: name })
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
