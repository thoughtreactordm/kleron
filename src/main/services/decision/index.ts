// decision/index.ts — electron-bound wrapper: wires secrets + settings into the
// electron-free DecisionService core. Tests import the core modules directly.

import { settingsService } from '../SettingsService'
import { getSecretsService } from '../secretsHost'
import { DecisionService } from './DecisionService'
import { TypesafeTransport } from './transports/typesafe'

let singleton: DecisionService | undefined

export function getDecisionService(): DecisionService {
  singleton ??= new DecisionService({
    transports: [
      new TypesafeTransport({ getApiKey: () => getSecretsService().get('typesafe.apiKey') })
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
