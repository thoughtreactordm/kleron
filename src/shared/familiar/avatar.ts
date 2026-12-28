// The look Familiar wears, and the default.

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

export const DEFAULT_FAMILIAR_AVATAR: FamiliarAvatar = {
  species: 'cat',
  color: 'midnight',
  eye: 'amber',
  tone: 'soft'
}
