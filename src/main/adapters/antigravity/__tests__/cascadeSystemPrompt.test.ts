// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { buildAppendPromptSectionsConfig } from '../cascadeSystemPrompt'

describe('buildAppendPromptSectionsConfig', () => {
  // The bare PromptSectionCustomizationConfig, which is what plannerConfig
  // field 41 takes. The CustomAgentSpec wrapper is the shape the server
  // rejects with HTTP 500.
  it('builds the bare appendPromptSections fragment, with no CustomAgentSpec wrapper', () => {
    const config = buildAppendPromptSectionsConfig('Kleron contract text.')

    expect(config).toEqual({
      appendPromptSections: [{ title: 'Kleron', content: 'Kleron contract text.' }]
    })
    expect(config).not.toHaveProperty('promptSectionCustomization')
  })

  it('is a pure function with no file I/O', () => {
    const first = buildAppendPromptSectionsConfig('a')
    const second = buildAppendPromptSectionsConfig('a')

    expect(first).toEqual(second)
  })
})
