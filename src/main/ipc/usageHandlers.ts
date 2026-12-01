import type { AgentBrand } from '@shared/adapters/types'
import { USAGE_IPC } from '@shared/providerUsage'
import { getProviderUsageService } from '../services/usage/providerUsageHost'
import { secretsReady } from '../services/secretsHost'
import { handleIpc } from './typedIpc'

/** The usage service once secrets are decrypted: the API-key brands' fetchers read them. */
async function usage(): Promise<ReturnType<typeof getProviderUsageService>> {
  await secretsReady()
  return getProviderUsageService()
}

/** Account-level usage (plan windows + credits) per agent brand, for the chat HUD. */
export function registerUsageHandlers(): void {
  handleIpc(USAGE_IPC.get, async (_e, brand: AgentBrand) => (await usage()).get(brand))
  handleIpc(USAGE_IPC.getAll, async () => (await usage()).getAll())
  handleIpc(USAGE_IPC.refresh, async (_e, brand: AgentBrand) => (await usage()).refresh(brand))
  handleIpc(USAGE_IPC.probeSignIn, async () => (await usage()).probeSignIn())
  handleIpc(USAGE_IPC.activity, async (_e, brand: AgentBrand) => {
    ;(await usage()).recordActivity(brand)
  })
  handleIpc(USAGE_IPC.background, async (_e, brands: AgentBrand[]) => {
    ;(await usage()).setBackgroundBrands(Array.isArray(brands) ? brands : [])
  })
}
