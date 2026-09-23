// decision/index.ts — electron-bound wrapper: wires secrets + settings into the
// electron-free DecisionService core. Tests import the core modules directly.

import {
  resolveOpenRouterConfig,
  resolveVercelGatewayConfig
} from '../../adapters/http-agentic/providers/resolve'
import { settingsService } from '../SettingsService'
import { getSecretsService } from '../secretsHost'
import { DecisionService } from './DecisionService'
import { OpenRouterTransport } from './transports/openrouter'
import { TypesafeTransport } from './transports/typesafe'
import { VercelGatewayTransport } from './transports/vercelGateway'

let singleton: DecisionService | undefined

export function getDecisionService(): DecisionService {
  singleton ??= new DecisionService({
    transports: [
      new TypesafeTransport({ getApiKey: () => getSecretsService().get('typesafe.apiKey') }),
      new VercelGatewayTransport({ getConfig: resolveVercelGatewayConfig }),
      new OpenRouterTransport({ getConfig: resolveOpenRouterConfig })
    ],
    getConfig: () => ({
      transports: settingsService.get('decision.transports'),
      model: settingsService.get('decision.model') || 'jev-latest',
      timeoutMs: settingsService.get('decision.timeoutMs')
    })
  })
  return singleton
}

export { DecisionService } from './DecisionService'
export { DecisionError, DecisionUnavailableError } from './types'
export { truncateState, DECISION_STATE_TOKEN_BUDGET } from './state'
