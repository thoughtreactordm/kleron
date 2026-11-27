import { tmpdir } from 'os'
import { ipcMain } from 'electron'
import {
  antigravityVendorOfModelId,
  type AntigravityModelList
} from '../../shared/antigravityCatalog'
import {
  AGY_NOT_INSTALLED_REMEDY,
  AgyStartError,
  type AgySignIn
} from '../adapters/antigravity/agyAcp'
import {
  agyChatSignIn,
  agyInstalled,
  readAntigravityTransport
} from '../adapters/antigravity/agyApiAuth'
import { cachedAgyCatalog, loadAgyCatalog } from '../adapters/antigravity/agyCatalog'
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

/**
 * The chat models `agy acp` offers on the configured sign-in, from a short
 * session (no prompt, so nothing is billed) or the cache a live chat keeps.
 */
async function listAgyModels(force: boolean): Promise<AntigravityModelList> {
  const degraded = (
    reason: ProviderCatalogHealth['reason'],
    detail: string,
    retryable: boolean
  ): AntigravityModelList => ({
    models: [],
    health: { state: 'degraded', reason, detail, retryable }
  })
  if (!agyInstalled()) {
    return degraded('not-installed', `\`agy\` was not found. ${AGY_NOT_INSTALLED_REMEDY}`, false)
  }
  let signIn: AgySignIn
  try {
    signIn = agyChatSignIn()
  } catch (err) {
    return degraded('not-signed-in', err instanceof Error ? err.message : String(err), false)
  }
  try {
    const catalog = (!force && cachedAgyCatalog(signIn)) || (await loadAgyCatalog(signIn, tmpdir()))
    return {
      models: catalog.models.map((m) => ({
        key: m.id,
        displayName: m.name,
        vendor: antigravityVendorOfModelId(m.id)
      })),
      health: catalog.models.length
        ? { state: 'ok' }
        : {
            state: 'degraded',
            reason: 'not-running',
            detail: 'agy listed no models.',
            retryable: true
          },
      account: { signIn: signIn.kind, plan: catalog.tier?.name ?? catalog.tier?.id ?? null },
      modes: catalog.modes
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (err instanceof AgyStartError) {
      if (err.kind === 'not-installed') return degraded('not-installed', message, false)
      if (err.kind === 'auth' || err.kind === 'subscription') {
        return degraded('not-signed-in', message, true)
      }
    }
    return degraded('not-running', message, true)
  }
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
  // agy ACP: `agy` on PATH. Cascade: the IDE's language server on disk.
  ipcMain.handle(
    'antigravity:isInstalled',
    (): boolean =>
      readEnabled() &&
      (readAntigravityTransport() === 'acp'
        ? agyInstalled()
        : AntigravityServerManager.isInstalled())
  )

  ipcMain.handle(
    'antigravity:listModels',
    async (_event, force?: unknown): Promise<AntigravityModelList> => {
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
      if (readAntigravityTransport() === 'acp') return listAgyModels(force === true)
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
