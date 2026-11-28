/**
 * The look a Familiar's avatar wears (spec-familiar-avatar). Each squad
 * Familiar keeps its own in its domain file; the face it shows is derived
 * from its state by the caller (`squadLook`, the squad's tiles).
 */
import type { FamiliarAvatar } from '@shared/familiar/types'

/** The look an avatar wears (the shared `FamiliarAvatar`, named clear of the component). */
export type FamiliarLook = FamiliarAvatar
