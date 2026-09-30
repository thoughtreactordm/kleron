import { ipcMain } from 'electron'
import { AntigravityServerManager } from '../adapters/antigravity/AntigravityServerManager'
import { applyAntigravityServerConfig } from '../adapters/antigravity/serverConfig'
import { discoverGeminiCatalog, type ProviderCatalogHealth } from '../adapters/antigravity/models'
import { settingsService } from '../services/SettingsService'

function readOverrideIdeVersion(): string {
  try {
    return settingsService.get('antigravity.overrideIdeVersion') || ''
  } catch {
    return ''
  }
}

export interface AntigravityModelInfo {
  key: string
  displayName: string
}

export function registerAntigravityHandlers(): void {
  // configure() is where a version change recycles our own language server,
  // so apply a changed override now: otherwise a live chat keeps hitting the
  // version gate until a new chat, delegate run or model-picker query.
  let lastOverride = readOverrideIdeVersion()
  settingsService.onChange(() => {
    const override = readOverrideIdeVersion()
    if (override === lastOverride) return
    lastOverride = override
    applyAntigravityServerConfig(AntigravityServerManager.shared())
  })

  // Filesystem-only probe (never touches the language server) so pickers can
  // reserve the Antigravity slot at boot while discovery itself stays lazy.
  ipcMain.handle('antigravity:isInstalled', (): boolean => AntigravityServerManager.isInstalled())

  ipcMain.handle(
    'antigravity:listModels',
    async (): Promise<{ models: AntigravityModelInfo[]; health: ProviderCatalogHealth }> => {
      // Cheap existence check first — mirrors Ollama/OpenRouter's "empty list
      // hides the brand" convention instead of showing a seed catalog nobody
      // installed here can use. Only an install probes the language server
      // (and, on discoverGeminiCatalog's ensureRunning(), may spawn one).
      if (!AntigravityServerManager.isInstalled()) {
        return {
          models: [],
          health: {
            state: 'degraded',
            reason: 'not-installed',
            detail: 'Antigravity is not installed.',
            retryable: false
          }
        }
      }
      const server = AntigravityServerManager.shared()
      applyAntigravityServerConfig(server)
      return discoverGeminiCatalog(server)
    }
  )
}
