// shared/familiar/avatar.ts — the look Familiar wears (spec-familiar-avatar
// §9): the default, and reading a stored or sent look back safely.

export const FAMILIAR_SPECIES_IDS = [
  'cat',
  'fox',
  'rabbit',
  'bear',
  'owl',
  'frog',
  'raven',
  'bat',
  'mouse',
  'redpanda',
  'axolotl',
  'shiba',
  'moth',
  'otter'
] as const
export type FamiliarSpeciesId = (typeof FAMILIAR_SPECIES_IDS)[number]

export const FAMILIAR_FUR_COLORS = [
  'midnight',
  'amber',
  'orange',
  'rose',
  'pink',
  'violet',
  'indigo',
  'sky',
  'teal',
  'emerald',
  'lime',
  'stone',
  'slate'
] as const
export type FamiliarFurColor = (typeof FAMILIAR_FUR_COLORS)[number]

export const FAMILIAR_EYE_COLORS = [
  'ink',
  'amber',
  'lime',
  'emerald',
  'sky',
  'violet',
  'rose'
] as const
export type FamiliarEyeColor = (typeof FAMILIAR_EYE_COLORS)[number]

export const FAMILIAR_TONES = ['pastel', 'soft', 'rich'] as const
export type FamiliarTone = (typeof FAMILIAR_TONES)[number]

/** What Familiar looks like: an animal, its fur, how rich the fur is, and its accent. */
export interface FamiliarAvatar {
  species: FamiliarSpeciesId
  color: FamiliarFurColor
  /**
   * The accent colour. Named `eye` because it began as eye colour and stored
   * looks keep the key; each animal paints it on its own part (kit.ts `accent`).
   */
  eye: FamiliarEyeColor
  tone: FamiliarTone
}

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
