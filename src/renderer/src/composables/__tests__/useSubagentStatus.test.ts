import { describe, expect, it } from 'vitest'
import { displayableModel, subagentTitle } from '../useSubagentStatus'

// A subagent badge showed `MODEL_PLACEHOLDER_M318` verbatim whenever the main
// process had not resolved the server enum to a label — on a run persisted
// before that resolution existed, or one spawned while the model catalog was
// still loading. Antigravity's own `Model: "inherit"` sentinel had the same
// problem: it is a directive, not a model name.
describe('displayableModel', () => {
  it('rejects unresolved Antigravity server enums', () => {
    expect(displayableModel('MODEL_PLACEHOLDER_M318')).toBeUndefined()
    expect(displayableModel('MODEL_PLACEHOLDER_M16')).toBeUndefined()
    expect(displayableModel('MODEL_GEMINI_3_FLASH')).toBeUndefined()
  })

  it('rejects the "inherit" sentinel in any casing', () => {
    expect(displayableModel('inherit')).toBeUndefined()
    expect(displayableModel('Inherit')).toBeUndefined()
    expect(displayableModel('INHERIT')).toBeUndefined()
  })

  it('rejects empty and absent values', () => {
    expect(displayableModel(undefined)).toBeUndefined()
    expect(displayableModel('')).toBeUndefined()
  })

  it('passes real model labels through untouched', () => {
    expect(displayableModel('Gemini 3.7 Flash High')).toBe('Gemini 3.7 Flash High')
    expect(displayableModel('claude-opus-5')).toBe('claude-opus-5')
    expect(displayableModel('gpt-5')).toBe('gpt-5')
    // Lowercase `model_*` is a plausible real id, not the SCREAMING_CASE enum.
    expect(displayableModel('model_xyz')).toBe('model_xyz')
  })

  // The badge resolution order the three consumers share: the child's own
  // model, then the parsed spec, then the parent session's model.
  it('falls through to the parent model only once the earlier sources are unusable', () => {
    const chain = (
      taskModel: string | undefined,
      specModel: string | undefined,
      parentModel: string | undefined
    ): string | undefined =>
      displayableModel(taskModel) ?? displayableModel(specModel) ?? displayableModel(parentModel)

    expect(chain('Gemini 3.7 Flash High', 'inherit', 'Parent Model')).toBe('Gemini 3.7 Flash High')
    expect(chain('MODEL_PLACEHOLDER_M318', 'Sonnet 5', 'Parent Model')).toBe('Sonnet 5')
    expect(chain('inherit', 'MODEL_PLACEHOLDER_M16', 'Parent Model')).toBe('Parent Model')
    expect(chain(undefined, undefined, undefined)).toBeUndefined()
  })
})

describe('subagentTitle', () => {
  it('prefers an explicit label, then the task role, then the spec role', () => {
    expect(subagentTitle(undefined, { label: 'Explore the repo', role: 'general-purpose' })).toBe(
      'Explore the repo'
    )
    expect(subagentTitle({ subagent: { role: 'reviewer' } } as never, { role: 'fallback' })).toBe(
      'reviewer'
    )
    expect(subagentTitle(undefined, { role: 'general-purpose' })).toBe('general-purpose')
    expect(subagentTitle(undefined, undefined)).toBe('Subagent')
  })
})
