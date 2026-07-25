import { describe, expect, it } from 'vitest'
import { KLERON_MARKER_GRAMMAR } from '../../../../shared/adapters/markerGrammar'
import { CORE_TOOLS } from './coreTools'
import { CURATED_KLERON_TOOL_NAMES } from './curatedKleronToolNames'
import { MARKER_VERB_TO_TOOL } from './markerVerbTools'

const coreToolNames = new Set(CORE_TOOLS.map((t) => t.name))

describe('MARKER_VERB_TO_TOOL', () => {
  it('routes every verb in the grammar', () => {
    for (const verb of KLERON_MARKER_GRAMMAR.verbs) {
      expect(MARKER_VERB_TO_TOOL[verb], `no tool mapped for verb '${verb}'`).toBeTruthy()
    }
    expect(Object.keys(MARKER_VERB_TO_TOOL).sort()).toEqual([...KLERON_MARKER_GRAMMAR.verbs].sort())
  })

  // The compile-time `Record<MarkerVerb, string>` guarantees a verb has *an*
  // entry; it cannot catch a target that no longer exists. This does.
  it('maps every verb to a tool the loop actually exposes', () => {
    for (const [verb, tool] of Object.entries(MARKER_VERB_TO_TOOL)) {
      const known = tool.startsWith('kleron_')
        ? CURATED_KLERON_TOOL_NAMES.has(tool)
        : coreToolNames.has(tool)
      expect(known, `verb '${verb}' maps to unknown tool '${tool}'`).toBe(true)
    }
  })

  it('sends a create_artifact directive to the same handler as the tool call', () => {
    expect(MARKER_VERB_TO_TOOL.create_artifact).toBe('kleron_create_artifact')
  })
})
