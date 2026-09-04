// providers/resolve.ts — brand → HttpProvider. Ollama uses its native
// `/api/chat` provider (so `num_ctx` is honored; see ollama.ts); OpenRouter and
// Kimi will use the generic OpenAI-compat provider once their API-key + base-URL
// settings land with the secrets card (card 8), so resolving them throws a clear
// "not configured yet" error — the seam is in place, but they aren't wired yet.

import { settingsService } from '../../../services/SettingsService'
import { OllamaProvider } from './ollama'
import type { HttpProvider } from './types'
import type { AgentBrand } from '../../../../shared/adapters/types'

export function resolveProvider(brand: AgentBrand): HttpProvider {
  switch (brand) {
    case 'ollama': {
      const baseUrl = settingsService.get('ollama.baseUrl') || 'http://localhost:11434'
      // Native `/api/chat` (not the `/v1` shim) so `options.num_ctx` is honored —
      // the `/v1` path ignores it, starving multi-turn context. See ollama.ts.
      return new OllamaProvider(baseUrl)
    }
    case 'openrouter':
    case 'kimi':
      throw new Error(
        `[http-agentic] provider '${brand}' adapter is not wired yet (keys land via SecretsService; see the OpenRouter/Kimi provider cards)`
      )
    default:
      throw new Error(`[http-agentic] no HTTP provider for brand '${brand}'`)
  }
}
