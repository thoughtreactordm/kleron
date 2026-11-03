/**
 * Familiar's own colour, from its look: what its name is written in, the way a
 * chat app colours each member. Dark fur would vanish on a dark UI, so a dark
 * familiar is named in its eye colour instead.
 */
import type { FamiliarLook } from './expression'
import { IRIS, PAL } from './kit'

export function lookAccent(look: FamiliarLook): string {
  const palette = PAL[look.color]
  if (!palette.dark) return palette[400]
  return IRIS[look.eye] ?? IRIS.amber!
}
