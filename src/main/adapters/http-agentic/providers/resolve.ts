// providers/resolve.ts — brand → HttpProvider. Ollama uses its native
// `/api/chat` provider (so `num_ctx` is honored; see ollama.ts). OpenRouter and
// Vercel AI Gateway use the OpenAI-compat `/chat/completions` path with
// SecretsService auth.
// Kimi stays unwired until its provider card.

import { settingsService } from '../../../services/SettingsService'
import { getSecretsService } from '../../../services/secretsHost'
import { OllamaProvider } from './ollama'
import { OpenRouterProvider, type OpenRouterProviderConfig } from './openrouter'
import { VercelGatewayProvider, type VercelGatewayProviderConfig } from './vercelGateway'
import type { HttpProvider } from './types'
import type { AgentBrand } from '../../../../shared/adapters/types'

/** OpenRouter base URL + auth from settings/secrets. `apiKey` is '' when unset. */
export function resolveOpenRouterConfig(): OpenRouterProviderConfig {
  const referer = settingsService.get('openrouter.referer')
  const title = settingsService.get('openrouter.title')
  return {
    baseUrl: settingsService.get('openrouter.baseUrl') || 'https://openrouter.ai/api/v1',
    apiKey: getSecretsService().get('openrouter.apiKey'),
    ...(referer ? { referer } : {}),
    ...(title ? { title } : {})
  }
}

/** Vercel AI Gateway base URL + auth from settings/secrets. `apiKey` is '' when unset. */
export function resolveVercelGatewayConfig(): VercelGatewayProviderConfig {
  return {
    baseUrl: settingsService.get('vercelGateway.baseUrl') || 'https://ai-gateway.vercel.sh/v1',
    apiKey: getSecretsService().get('vercelGateway.apiKey')
  }
}

export function resolveProvider(brand: AgentBrand): HttpProvider {
  switch (brand) {
    case 'ollama': {
      const baseUrl = settingsService.get('ollama.baseUrl') || 'http://localhost:11434'
      // Native `/api/chat` (not the `/v1` shim) so `options.num_ctx` is honored —
      // the `/v1` path ignores it, starving multi-turn context. See ollama.ts.
      return new OllamaProvider(baseUrl)
    }
    case 'openrouter': {
      const config = resolveOpenRouterConfig()
      if (!config.apiKey) {
        throw new Error(
          'OpenRouter API key is not configured. Add it in Settings → Providers & Keys → OpenRouter.'
        )
      }
      return new OpenRouterProvider(config)
    }
    case 'vercel-gateway': {
      const config = resolveVercelGatewayConfig()
      if (!config.apiKey) {
        throw new Error(
          'Vercel AI Gateway API key is not configured. Add it in Settings → Providers & Keys → Vercel AI Gateway.'
        )
      }
      return new VercelGatewayProvider(config)
    }
    case 'kimi':
      throw new Error(
        `[http-agentic] provider '${brand}' adapter is not wired yet (see the Kimi provider card)`
      )
    default:
      throw new Error(`[http-agentic] no HTTP provider for brand '${brand}'`)
  }
}
