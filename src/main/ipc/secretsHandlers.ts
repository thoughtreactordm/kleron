import { broadcast } from '../services/windowBroadcast'
import { assertSecretKey } from '../services/SecretsService'
import { getSecretsService, notifySecretChanged, secretsReady } from '../services/secretsHost'
import { invalidateAllCatalogs } from '../adapters/http-agentic/providers/catalogCache'
import { getDecisionService } from '../services/decision'
import { getProviderUsageService } from '../services/usage/providerUsageHost'
import { PROVIDER_SIGN_IN } from '../../shared/providerUsage'
import type { AgentBrand } from '../../shared/adapters/types'
import type { SecretSettingKey, SecretsStatus } from '../../shared/settings/secrets'
import { handleIpc } from './typedIpc'

function pushStatus(key: SecretSettingKey): void {
  // A new key deserves a fresh chance: don't leave its decision transport
  // skipped by a breaker the old (bad) key tripped.
  getDecisionService().resetBreakers()
  const status: SecretsStatus = getSecretsService().status()
  broadcast('secrets:changed', status)
  refetchAccount(key)
  notifySecretChanged(key)
}

/**
 * The cached usage snapshot still holds the old key's verdict (often "No API
 * key set" → signed out), and Accounts reads it until something refetches.
 */
function refetchAccount(key: SecretSettingKey): void {
  for (const [brand, signIn] of Object.entries(PROVIDER_SIGN_IN)) {
    if (signIn?.kind !== 'api-key' || signIn.secret !== key) continue
    void getProviderUsageService()
      .refetch(brand as AgentBrand)
      .catch((err: unknown) => console.warn(`[secrets] ${brand} usage refetch failed:`, err))
  }
}

export function registerSecretsHandlers(): void {
  // Each waits for the boot decrypt: before it, encryption reads as unavailable.
  handleIpc('secrets:status', async () => {
    await secretsReady()
    return getSecretsService().status()
  })

  handleIpc('secrets:set', async (_event, key: string, plaintext: string) => {
    if (typeof plaintext !== 'string') throw new Error('plaintext must be a string')
    const secretKey = assertSecretKey(key)
    await secretsReady()
    await getSecretsService().set(secretKey, plaintext)
    invalidateAllCatalogs()
    pushStatus(secretKey)
  })

  handleIpc('secrets:clear', async (_event, key: string) => {
    const secretKey = assertSecretKey(key)
    await secretsReady()
    getSecretsService().clear(secretKey)
    invalidateAllCatalogs()
    pushStatus(secretKey)
  })
}
