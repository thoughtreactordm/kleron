// providers/resolve.ts — brand → HttpProvider. The generic OpenAI-compat
// provider backs all three brands; per-provider files override probe/list/wire
// quirks in later cards. Ollama is keyless and configurable today; OpenRouter
// and Kimi need API-key + base-URL settings that land with the secrets card
// (card 8), so resolving them throws a clear "not configured yet" error — the
// seam is in place, but the brands aren't wired end-to-end yet.

import { settingsService } from '../../../services/SettingsService'
import { OpenAiCompatProvider } from './openaiCompat'
import type { HttpProvider } from './types'
import type { AgentBrand } from '../../../../shared/adapters/types'

export function resolveProvider(brand: AgentBrand): HttpProvider {
  switch (brand) {
    case 'ollama': {
      const baseUrl = settingsService.get('ollama.baseUrl') || 'http://localhost:11434'
      // Ollama exposes an OpenAI-compatible chat endpoint under `/v1`.
      return new OpenAiCompatProvider({ id: 'ollama', baseUrl, chatPath: '/v1/chat/completions' })
    }
    case 'openrouter':
    case 'kimi':
      throw new Error(
        `[http-agentic] provider '${brand}' is not configured yet (pending the secrets card)`
      )
    default:
      throw new Error(`[http-agentic] no HTTP provider for brand '${brand}'`)
  }
}
