import { app } from 'electron'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { EventEmitter } from 'events'
import type { PreviewBuildConfig, ProjectPreviewConfig } from '../../shared/previewConfig'

const DEFAULT_CONFIG: ProjectPreviewConfig = {
  configs: [{ name: 'Dev Server', command: 'npm run dev' }],
  activeConfig: 'Dev Server'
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
        return { ...DEFAULT_CONFIG }
      }
      return {
        configs: data.configs,
        activeConfig: data.activeConfig || data.configs[0].name
      }
    } catch {
      return { ...DEFAULT_CONFIG, configs: [...DEFAULT_CONFIG.configs] }
    }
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
