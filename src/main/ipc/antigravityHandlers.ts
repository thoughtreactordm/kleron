import { ipcMain } from 'electron'
import {
  ANTIGRAVITY_DISABLED_MESSAGE,
  AntigravityServerManager
} from '../adapters/antigravity/AntigravityServerManager'
import { applyAntigravityServerConfig } from '../adapters/antigravity/serverConfig'
import { discoverGeminiCatalog, type ProviderCatalogHealth } from '../adapters/antigravity/models'
import { settingsService } from '../services/SettingsService'

/** The `antigravity.enabled` opt-in (WS40-2); unreadable settings count as off. */
function readEnabled(): boolean {
  try {
    return settingsService.get('antigravity.enabled') === true
  } catch {
    return false
  }
}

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
  // The opt-in is applied the same way, and once at boot, so turning it off
  // stops our server and the manager refuses to spawn or attach until it's on.
  let lastOverride = readOverrideIdeVersion()
  let lastEnabled = readEnabled()
  applyAntigravityServerConfig(AntigravityServerManager.shared())
  settingsService.onChange(() => {
    const override = readOverrideIdeVersion()
    const enabled = readEnabled()
    if (override === lastOverride && enabled === lastEnabled) return
    lastOverride = override
    lastEnabled = enabled
    applyAntigravityServerConfig(AntigravityServerManager.shared())
  })

  // Filesystem-only probe (never touches the language server) so pickers can
  // reserve the Antigravity slot at boot while discovery itself stays lazy.
  // Off reads as not installed, so nothing even probes for the binary.
  ipcMain.handle(
    'antigravity:isInstalled',
    (): boolean => readEnabled() && AntigravityServerManager.isInstalled()
  )

  ipcMain.handle(
    'antigravity:listModels',
    async (): Promise<{ models: AntigravityModelInfo[]; health: ProviderCatalogHealth }> => {
      if (!readEnabled()) {
        return {
          models: [],
          health: {
            state: 'degraded',
            reason: 'disabled',
            detail: ANTIGRAVITY_DISABLED_MESSAGE,
            retryable: false
          }
        }
      }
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
