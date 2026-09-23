import { ipcMain } from 'electron'
import { resolveProvider } from '../adapters/http-agentic/providers/resolve'
import { agentBrandLabel } from '../../shared/agentBrands'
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
        return { ok: false, error: errorToPayload(brand, err) }
      }
    }
  )
}

function errorToPayload(brand: string, err: unknown): { type: string; message: string } {
  const message = err instanceof Error ? err.message : String(err)
  if (/not configured/i.test(message)) {
    return { type: 'NOT_CONFIGURED', message }
  }
  if (/HTTP 401/.test(message)) {
    return { type: 'UNAUTHORIZED', message: `${agentBrandLabel(brand)} API key was rejected` }
  }
  return { type: 'UNKNOWN', message }
}
