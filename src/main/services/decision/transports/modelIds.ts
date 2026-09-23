// transports/modelIds.ts — `decision.model` → the id each transport expects.
// Jev is addressed by a fixed id only (never listed in a chat catalog). Ids
// verified live in WS23-1; unknown logical ids pass through unchanged so a user
// can pin a raw transport id from settings.

import type { DecisionTransportId } from '../../../../shared/decision/types'

const JEV_MODEL_IDS: Record<string, Record<DecisionTransportId, string>> = {
  'jev-latest': {
    typesafe: 'jev-latest',
    openrouter: 'typesafe/jev-1.13',
    'vercel-gateway': 'typesafe-ai/jev'
  }
}

export function transportModelId(transport: DecisionTransportId, model: string): string {
  return JEV_MODEL_IDS[model]?.[transport] ?? model
}
