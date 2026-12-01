// decision/index.ts — electron-bound wrapper: wires secrets + settings into the
// electron-free DecisionService core. Tests import the core modules directly.

import {
  resolveOpenRouterConfig,
  resolveVercelGatewayConfig
} from '../../adapters/http-agentic/providers/resolve'
import type {
  DecisionQuestion,
  DecisionTestOutcome,
  DecisionTransportId
} from '../../../shared/decision/types'
import { settingsService } from '../SettingsService'
import { getSecretsService, secretsReady } from '../secretsHost'
import { DecisionService } from './DecisionService'
import { OpenRouterTransport } from './transports/openrouter'
import { TypesafeTransport } from './transports/typesafe'
import { VercelGatewayTransport } from './transports/vercelGateway'
import { DecisionUnavailableError } from './types'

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

const TEST_STATE =
  'User asked the delegate: "Read src/main/index.ts and summarize what it registers at startup."'

const TEST_QUESTIONS: Record<string, DecisionQuestion> = {
  taskClass: {
    type: 'choice',
    instructions: 'What kind of task is this?',
    criteria: {
      'read-digest': 'Read files and summarize or extract from them',
      codegen: 'Write or modify code',
      reasoning: 'Plan, debug or reason through a problem'
    }
  },
  complexity: {
    type: 'score',
    instructions: 'How hard is this task?',
    levels: ['Trivial', 'Simple', 'Moderate', 'Hard', 'Expert-level']
  },
  needsWrite: { type: 'noul', instructions: 'The task requires writing files.' }
}

/** Timeout for a single-transport key check; Jev's slow mode runs 5–18 s. */
const SINGLE_TRANSPORT_TEST_TIMEOUT_MS = 20_000

/**
 * Settings → Decisions test. With `transport`, checks just that transport
 * under a generous timeout; without, runs the configured order under the
 * configured timeout, exactly as a real decision would. Resets breakers
 * first — an explicit test should always reach the wire.
 */
export async function testDecision(transport?: DecisionTransportId): Promise<DecisionTestOutcome> {
  await secretsReady()
  const svc = getDecisionService()
  svc.resetBreakers()
  const started = Date.now()
  try {
    const result = await svc.decide(
      {
        state: TEST_STATE,
        questions: TEST_QUESTIONS,
        ...(transport ? { timeoutMs: SINGLE_TRANSPORT_TEST_TIMEOUT_MS } : {})
      },
      transport ? { transports: [transport] } : {}
    )
    return { result, failures: result.failed ?? [], durationMs: Date.now() - started }
  } catch (err) {
    // surfaced: returned to Settings as failures/error in the test outcome
    const failures =
      err instanceof DecisionUnavailableError
        ? err.causes.map((c) => ({
            transport: c.transport,
            code: c.error.code,
            message: c.error.message
          }))
        : []
    return {
      failures,
      durationMs: Date.now() - started,
      ...(failures.length === 0 ? { error: err instanceof Error ? err.message : String(err) } : {})
    }
  }
}

export { DecisionService } from './DecisionService'
export { DecisionError, DecisionUnavailableError } from './types'
export { truncateState, DECISION_STATE_TOKEN_BUDGET } from './state'
