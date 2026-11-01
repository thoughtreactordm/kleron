import { ipcMain } from 'electron'
import type { AgentBrand } from '@shared/adapters/types'
import { USAGE_IPC } from '@shared/providerUsage'
import { getProviderUsageService } from '../services/usage/providerUsageHost'

/** Account-level usage (plan windows + credits) per agent brand, for the chat HUD. */
export function registerUsageHandlers(): void {
  ipcMain.handle(USAGE_IPC.get, (_e, brand: AgentBrand) => getProviderUsageService().get(brand))
  ipcMain.handle(USAGE_IPC.getAll, () => getProviderUsageService().getAll())
  ipcMain.handle(USAGE_IPC.refresh, (_e, brand: AgentBrand) =>
    getProviderUsageService().refresh(brand)
  )
  ipcMain.handle(USAGE_IPC.probeSignIn, () => getProviderUsageService().probeSignIn())
  ipcMain.handle(USAGE_IPC.activity, (_e, brand: AgentBrand) => {
    getProviderUsageService().recordActivity(brand)
  })
  ipcMain.handle(USAGE_IPC.background, (_e, brands: AgentBrand[]) => {
    getProviderUsageService().setBackgroundBrands(Array.isArray(brands) ? brands : [])
  })
}
