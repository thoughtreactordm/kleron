import type { AgentBrand } from '@shared/adapters/types'
import { USAGE_IPC } from '@shared/providerUsage'
import { getProviderUsageService } from '../services/usage/providerUsageHost'
import { handleIpc } from './typedIpc'

/** Account-level usage (plan windows + credits) per agent brand, for the chat HUD. */
export function registerUsageHandlers(): void {
  handleIpc(USAGE_IPC.get, (_e, brand: AgentBrand) => getProviderUsageService().get(brand))
  handleIpc(USAGE_IPC.getAll, () => getProviderUsageService().getAll())
  handleIpc(USAGE_IPC.refresh, (_e, brand: AgentBrand) => getProviderUsageService().refresh(brand))
  handleIpc(USAGE_IPC.probeSignIn, () => getProviderUsageService().probeSignIn())
  handleIpc(USAGE_IPC.activity, (_e, brand: AgentBrand) => {
    getProviderUsageService().recordActivity(brand)
  })
  handleIpc(USAGE_IPC.background, (_e, brands: AgentBrand[]) => {
    getProviderUsageService().setBackgroundBrands(Array.isArray(brands) ? brands : [])
  })
}
