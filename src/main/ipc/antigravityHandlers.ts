import { tmpdir } from 'os'
import {
  antigravityVendorOfModelId,
  type AntigravityCatalogHealth,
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
  readAntigravityEnabled
} from '../adapters/antigravity/agyApiAuth'
import { cachedAgyCatalog, loadAgyCatalog } from '../adapters/antigravity/agyCatalog'
import { AGY_DISABLED_MESSAGE } from '../adapters/antigravity/agyChat'
import { secretsReady } from '../services/secretsHost'
import { handleIpc } from './typedIpc'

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
    reason: AntigravityCatalogHealth['reason'],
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
  await secretsReady()
  try {
    signIn = agyChatSignIn()
  } catch (err) {
    // surfaced: returned as a degraded "not-signed-in" health state with the message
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
    // surfaced: returned as a degraded health state with the message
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
  // Filesystem-only probe (`agy` on PATH, never spawned) so pickers can reserve
  // the Antigravity slot at boot while discovery itself stays lazy. Off reads
  // as not installed, so nothing even probes for the binary.
  handleIpc('antigravity:isInstalled', (): boolean => readAntigravityEnabled() && agyInstalled())

  handleIpc(
    'antigravity:listModels',
    async (_event, force?: unknown): Promise<AntigravityModelList> => {
      if (!readAntigravityEnabled()) {
        return {
          models: [],
          health: {
            state: 'degraded',
            reason: 'disabled',
            detail: AGY_DISABLED_MESSAGE,
            retryable: false
          }
        }
      }
      return listAgyModels(force === true)
    }
  )
}
