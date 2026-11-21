import type { FamiliarLook } from '@renderer/components/panels/familiar/avatar/expression'
import type { MockFamiliar } from '../squad/fixtures'

/** Suggested Familiars for the two off-by-default domains (names and looks are proposals). */
export const EIKO: MockFamiliar = {
  id: 'eiko',
  name: 'Eiko',
  domain: 'App QA and design',
  outcome: 'Catches regressions and design drift after changes land.',
  look: { species: 'rabbit', color: 'violet', eye: 'ink', tone: 'soft' } as FamiliarLook
}

export const CECIL: MockFamiliar = {
  id: 'cecil',
  name: 'Cecil',
  domain: 'Docs and releases',
  outcome: 'Keeps docs in step with the code and drafts release notes.',
  look: { species: 'cat', color: 'stone', eye: 'ink', tone: 'pastel' } as FamiliarLook
}

/** Professor's Familiar (R35): name and look are proposals. */
export const RYDIA: MockFamiliar = {
  id: 'rydia',
  name: 'Rydia',
  domain: 'Professor',
  outcome: 'Keeps you fluent in your own codebase.',
  look: { species: 'fox', color: 'emerald', eye: 'amber', tone: 'soft' } as FamiliarLook
}

/** A custom Familiar drafted from a sentence (round A example). */
export const BRAM: MockFamiliar = {
  id: 'bram',
  name: 'Bram',
  domain: 'Site copy',
  outcome: 'Keeps the kleron-site feature pages in step with what ships.',
  look: { species: 'bear', color: 'stone', eye: 'amber', tone: 'soft' } as FamiliarLook
}
