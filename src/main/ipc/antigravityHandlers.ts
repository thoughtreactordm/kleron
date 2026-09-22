import { ipcMain } from 'electron'
import { settingsService } from '../services/SettingsService'
import { AntigravityServerManager } from '../adapters/antigravity/AntigravityServerManager'
import { discoverGeminiCatalog, type ProviderCatalogHealth } from '../adapters/antigravity/models'

export interface AntigravityModelInfo {
  key: string
  displayName: string
}

export function registerAntigravityHandlers(): void {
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
      try {
        const overrideIdeVersion = settingsService.get('antigravity.overrideIdeVersion')
        server.configure({ overrideIdeVersion: overrideIdeVersion || undefined })
      } catch {
        // Settings not ready — discovery still works off the hardcoded default.
      }
      return discoverGeminiCatalog(server)
    }
  )
}
