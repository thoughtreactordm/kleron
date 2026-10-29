// shared/familiar/avatar.ts — the look Familiar wears (spec-familiar-avatar
// §9): the default, and reading a stored or sent look back safely.

import {
  FAMILIAR_EYE_COLORS,
  FAMILIAR_FUR_COLORS,
  FAMILIAR_SPECIES_IDS,
  FAMILIAR_TONES,
  type FamiliarAvatar
} from './types'

/** The look until you pick one: a midnight cat with amber eyes. */
export const DEFAULT_FAMILIAR_AVATAR: FamiliarAvatar = {
  species: 'cat',
  color: 'midnight',
  eye: 'amber',
  tone: 'soft'
}

const oneOf = <T extends string>(values: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (values as readonly string[]).includes(v)

/**
 * A look, or null when `value` isn't one: an unknown animal, fur, eye or tone
 * falls back to the default look rather than throwing. Extra fields are dropped.
 */
export function parseFamiliarAvatar(value: unknown): FamiliarAvatar | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (
    !oneOf(FAMILIAR_SPECIES_IDS, v.species) ||
    !oneOf(FAMILIAR_FUR_COLORS, v.color) ||
    !oneOf(FAMILIAR_EYE_COLORS, v.eye) ||
    !oneOf(FAMILIAR_TONES, v.tone)
  ) {
    return null
  }
  return { species: v.species, color: v.color, eye: v.eye, tone: v.tone }
}
