import { describe, expect, it } from 'vitest'
import { ref } from 'vue'

import { agentModelLabel } from '../useAgentConfig'
import { useSubagentStatus } from '../useSubagentStatus'
import type { AgentConfig } from '@renderer/types'
import type { BackgroundTask } from '@shared/streamEvents'

const CATALOGUE = [
  {
    id: 'antigravity:gemini-3.8-flash-high',
    label: 'Gemini 3.8 Flash (High)',
    model: 'gemini-3.8-flash-high',
    brand: 'antigravity'
  },
  { id: 'claude-sonnet-5.5', label: 'Sonnet 5.5', model: 'claude-sonnet-5-5', brand: 'claude' }
] as AgentConfig[]

const lookup = (model: string | null | undefined): string | undefined =>
  agentModelLabel(model, CATALOGUE)

function task(subagent: BackgroundTask['subagent']): BackgroundTask {
  return { id: 't1', label: 'work', startedAt: 1, status: 'running', subagent }
}

describe('useSubagentStatus model badge', () => {
  it('shows the family name for the spawn alias until the subagent replies', () => {
    const { model } = useSubagentStatus(
      () => task({ source: 'claude-native' }),
      () => ({ model: 'sonnet' }),
      () => true,
      () => undefined,
      lookup
    )
    expect(model.value).toBe('Sonnet')
  })

  it('shows the label of the id the stream reported once it arrives', () => {
    const current = ref(task({ source: 'claude-native' }))
    const { model } = useSubagentStatus(
      () => current.value,
      () => ({ model: 'sonnet' }),
      () => true,
      () => undefined,
      lookup
    )
    expect(model.value).toBe('Sonnet')
    current.value = task({ source: 'claude-native', model: 'claude-sonnet-5-5' })
    expect(model.value).toBe('Sonnet 5.5')
  })

  it("labels the parent's model when the spawn named none", () => {
    const { model } = useSubagentStatus(
      () => task({ source: 'claude-native' }),
      () => ({}),
      () => true,
      () => 'claude-sonnet-5-5',
      lookup
    )
    expect(model.value).toBe('Sonnet 5.5')
  })

  it('behaves as before when no lookup is passed', () => {
    const { model } = useSubagentStatus(
      () => task({ source: 'claude-native' }),
      () => ({ model: 'sonnet' })
    )
    expect(model.value).toBe('sonnet')
    const brandQualified = useSubagentStatus(() =>
      task({ source: 'kleron-delegate', model: 'antigravity:gemini-3.8-flash-high' })
    )
    expect(brandQualified.model.value).toBe('gemini-3.8-flash-high')
  })

  describe('delegate card', () => {
    it('shows the display name for a brand-qualified id the catalogue knows', () => {
      const { model } = useSubagentStatus(
        () => task({ source: 'kleron-delegate', model: 'antigravity:gemini-3.8-flash-high' }),
        undefined,
        () => true,
        () => undefined,
        lookup
      )
      expect(model.value).toBe('Gemini 3.8 Flash (High)')
    })

    it('shows the prefix-stripped id when the catalogue does not know it', () => {
      const { model } = useSubagentStatus(
        () => task({ source: 'kleron-delegate', model: 'openrouter:vendor/unlisted-model' }),
        undefined,
        () => true,
        () => undefined,
        lookup
      )
      expect(model.value).toBe('vendor/unlisted-model')
    })
  })
})
