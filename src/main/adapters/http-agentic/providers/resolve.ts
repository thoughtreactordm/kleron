// providers/resolve.ts — brand → HttpProvider. Ollama uses its native
// `/api/chat` provider (so `num_ctx` is honored; see ollama.ts). OpenRouter and
// Vercel AI Gateway use the OpenAI-compat `/chat/completions` path with
// SecretsService auth.
// Kimi stays unwired until its provider card.

import { settingsService } from '../../../services/SettingsService'
import { getSecretsService } from '../../../services/secretsHost'
import { OllamaProvider } from './ollama'
import { OpenRouterProvider } from './openrouter'
import { VercelGatewayProvider } from './vercelGateway'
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
    case 'openrouter': {
      const apiKey = getSecretsService().get('openrouter.apiKey')
      if (!apiKey) {
        throw new Error(
          'OpenRouter API key is not configured. Add it in Settings → AI → OpenRouter.'
        )
      }
      const baseUrl = settingsService.get('openrouter.baseUrl') || 'https://openrouter.ai/api/v1'
      const referer = settingsService.get('openrouter.referer')
      const title = settingsService.get('openrouter.title')
      return new OpenRouterProvider({
        baseUrl,
        apiKey,
        ...(referer ? { referer } : {}),
        ...(title ? { title } : {})
      })
    }
    case 'vercel-gateway': {
      const apiKey = getSecretsService().get('vercelGateway.apiKey')
      if (!apiKey) {
        throw new Error(
          'Vercel AI Gateway API key is not configured. Add it in Settings → AI → Vercel AI Gateway.'
        )
      }
      const baseUrl =
        settingsService.get('vercelGateway.baseUrl') || 'https://ai-gateway.vercel.sh/v1'
      return new VercelGatewayProvider({ baseUrl, apiKey })
    }
    case 'kimi':
      throw new Error(
        `[http-agentic] provider '${brand}' adapter is not wired yet (see the Kimi provider card)`
      )
    default:
      throw new Error(`[http-agentic] no HTTP provider for brand '${brand}'`)
  }
}
