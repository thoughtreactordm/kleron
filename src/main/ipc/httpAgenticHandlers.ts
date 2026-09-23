import { ipcMain } from 'electron'
import { resolveProvider } from '../adapters/http-agentic/providers/resolve'
import { providerErrorPayload } from '../adapters/http-agentic/providerErrors'
import type { AgentBrand } from '../../shared/adapters/types'
import type { CatalogListResult } from '../../shared/httpAgentic'

export function registerHttpAgenticHandlers(): void {
  ipcMain.handle(
    'httpAgentic:listModels',
    async (_e, brand: AgentBrand, opts?: { force?: boolean }): Promise<CatalogListResult> => {
      try {
        const provider = resolveProvider(brand)
        if (opts?.force === true) provider.invalidateCatalog?.()
        return { ok: true, result: await provider.listModels() }
      } catch (err) {
        return { ok: false, error: providerErrorPayload(brand, err) }
      }
    }
  )
}
