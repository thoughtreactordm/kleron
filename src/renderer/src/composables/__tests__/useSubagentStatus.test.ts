import { describe, expect, it } from 'vitest'
import {
  cleanSubagentTitle,
  displayableModel,
  shortModelLabel,
  subagentTitle
} from '../useSubagentStatus'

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

describe('shortModelLabel', () => {
  it('returns plain model names unchanged', () => {
    expect(shortModelLabel('gemini-4-argon-medium')).toBe('gemini-4-argon-medium')
    expect(shortModelLabel('claude-sonnet-4')).toBe('claude-sonnet-4')
  })

  it('strips a leading brand prefix case-insensitively', () => {
    expect(shortModelLabel('antigravity:gemini-4-argon-medium')).toBe('gemini-4-argon-medium')
    expect(shortModelLabel('Claude:claude-opus-4')).toBe('claude-opus-4')
    expect(shortModelLabel('ollama:qwen3:8b')).toBe('qwen3:8b')
  })

  it('preserves nested slash model identifiers after stripping brand prefix', () => {
    expect(shortModelLabel('openrouter:anthropic/claude-haiku-5.5')).toBe(
      'anthropic/claude-haiku-5.5'
    )
  })

  it('returns undefined for empty or missing input', () => {
    expect(shortModelLabel(undefined)).toBeUndefined()
    expect(shortModelLabel(null)).toBeUndefined()
    expect(shortModelLabel('')).toBeUndefined()
    expect(shortModelLabel('antigravity:')).toBeUndefined()
  })
})

describe('cleanSubagentTitle', () => {
  it('strips Delegate and Delegate (model) prefixes', () => {
    expect(
      cleanSubagentTitle('Delegate (antigravity:gemini-4-argon-medium): Reply with probe-A')
    ).toBe('Reply with probe-A')
    expect(cleanSubagentTitle('Delegate: Summarize the changes')).toBe('Summarize the changes')
  })

  it('takes only the first non-empty line and collapses whitespace', () => {
    expect(cleanSubagentTitle('\n  First   line   here \nSecond line ignored')).toBe(
      'First line here'
    )
  })

  it('strips leading markdown markers', () => {
    expect(cleanSubagentTitle('### Heading prompt')).toBe('Heading prompt')
    expect(cleanSubagentTitle('> Quoted prompt')).toBe('Quoted prompt')
    expect(cleanSubagentTitle('- Bullet prompt')).toBe('Bullet prompt')
    expect(cleanSubagentTitle('`code` prompt')).toBe('code` prompt')
  })

  it('cuts long text at the last word boundary before maxLength with an ellipsis', () => {
    const long =
      'Reply with a detailed analysis of all subagent card header badges and layout rules'
    const cleaned = cleanSubagentTitle(long, 60)
    expect(cleaned).toBe('Reply with a detailed analysis of all subagent card header…')
    expect(cleaned!.length).toBeLessThanOrEqual(61)
  })

  it('returns undefined for empty or whitespace-only input', () => {
    expect(cleanSubagentTitle(undefined)).toBeUndefined()
    expect(cleanSubagentTitle(null)).toBeUndefined()
    expect(cleanSubagentTitle('   \n  ')).toBeUndefined()
    expect(cleanSubagentTitle('###   ')).toBeUndefined()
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

  it('cleans fallback task.label through cleanSubagentTitle', () => {
    expect(
      subagentTitle({
        label: 'Delegate (antigravity:gemini-4-argon-medium): # Audit tool cards\nExtra details'
      } as never)
    ).toBe('Audit tool cards')
  })
})
