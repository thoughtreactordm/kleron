// ladder.ts — structural validation of the user's tier ladder.

import {
  TIERS,
  type LadderIssue,
  type Tier,
  type TierLadder
} from '../../../../shared/delegate/route'
import { DelegateIdError, parseDelegateId } from '../delegateId'

export type { LadderIssue }

/**
 * Every ladder id must parse as a delegate id, `local` only accepts `ollama:*`,
 * and an id may sit in one tier only (its tier is what routing reports).
 */
export function validateLadder(ladder: TierLadder): LadderIssue[] {
  const issues: LadderIssue[] = []
  const seen = new Map<string, Tier>()
  for (const tier of TIERS) {
    for (const id of ladder[tier] ?? []) {
      let brand: string
      try {
        brand = parseDelegateId(id).brand
      } catch (err) {
        // surfaced: recorded as a ladder issue the settings UI shows
        issues.push({
          tier,
          id,
          message: err instanceof DelegateIdError ? err.message : String(err),
          ...(err instanceof DelegateIdError && err.note && { note: err.note })
        })
        continue
      }
      if (tier === 'local' && brand !== 'ollama') {
        issues.push({
          tier,
          id,
          message: `The local tier only accepts ollama:* models, not "${id}".`
        })
        continue
      }
      const first = seen.get(id)
      if (first) {
        issues.push({ tier, id, message: `"${id}" is already in the ${first} tier.` })
        continue
      }
      seen.set(id, tier)
    }
  }
  return issues
}
