import { ipcMain } from 'electron'
import { resolveProvider } from '../adapters/http-agentic/providers/resolve'
import {
  invalidateOpenRouterCatalog,
  OpenRouterProvider
} from '../adapters/http-agentic/providers/openrouter'
import type { OpenRouterModelInfo } from '../../shared/openrouter'

export function registerOpenRouterHandlers(): void {
  ipcMain.handle(
    'openrouter:listModels',
    async (
      _e,
      opts?: { force?: boolean }
    ): Promise<
      | { ok: true; result: OpenRouterModelInfo[] }
      | { ok: false; error: { type: string; message: string } }
    > => {
      try {
        const provider = resolveProvider('openrouter')
        if (!(provider instanceof OpenRouterProvider)) {
          return {
            ok: false,
            error: { type: 'UNKNOWN', message: 'OpenRouter provider is not wired' }
          }
        }
        const force = opts?.force === true
        if (force) invalidateOpenRouterCatalog()
        return { ok: true, result: await provider.listOpenRouterModels(force) }
      } catch (err) {
        return { ok: false, error: errorToPayload(err) }
      }
    }
  )
}

function errorToPayload(err: unknown): { type: string; message: string } {
  const message = err instanceof Error ? err.message : String(err)
  if (/not configured/i.test(message)) {
    return { type: 'NOT_CONFIGURED', message }
  }
  if (/HTTP 401/.test(message)) {
    return { type: 'UNAUTHORIZED', message: 'OpenRouter API key was rejected' }
  }
  return { type: 'UNKNOWN', message }
}
