import { describe, expect, it } from 'vitest'
import { COMMAND_SEED } from '../commands'

describe('Ollama models commands', () => {
  it('exposes the Open Ollama Models command in the palette', () => {
    expect(COMMAND_SEED).toContainEqual({
      id: 'settings:open-ollama',
      label: 'Settings: Open Ollama Models',
      category: 'Panels',
      icon: 'simple-icons:ollama'
    })
  })

  it('exposes the Pull a Model command in the palette', () => {
    expect(COMMAND_SEED).toContainEqual({
      id: 'ollama:pull-model',
      label: 'Ollama: Pull a Model…',
      category: 'Panels',
      icon: 'i-lucide-download'
    })
  })

  it('exposes the Open Provider API Keys command in the palette', () => {
    expect(COMMAND_SEED).toContainEqual({
      id: 'settings:open-provider-keys',
      label: 'Settings: Open Provider API Keys',
      category: 'Panels',
      icon: 'i-lucide-key-round'
    })
  })

  it('exposes the Refresh OpenRouter Models command in the palette', () => {
    expect(COMMAND_SEED).toContainEqual({
      id: 'openrouter:refresh-models',
      label: 'OpenRouter: Refresh Models',
      category: 'Panels',
      icon: 'i-lucide-refresh-cw'
    })
  })
})
