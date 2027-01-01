import { afterEach, describe, expect, it, vi } from 'vitest'

interface CatalogCommand {
  id: string
  label: string
}

import { COMMAND_SEED, COMMAND_SETTING_GATES } from '../commands'

const gatedIds: string[] = [
  'ollama:open-catalog',
  'ollama:open-hardware-fit',
  'ollama:open-ab-test'
]

describe('ollama catalog commands', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each(gatedIds)('seeds exactly one command for %s', (id: string): void => {
    const matches: CatalogCommand[] = (COMMAND_SEED as unknown as CatalogCommand[]).filter(
      (command: CatalogCommand) => command.id === id
    )
    expect(matches).toHaveLength(1)
    expect(matches[0].label.startsWith('Ollama: ')).toBe(true)
  })

  it.each(gatedIds)('gates %s behind ollama.enabled', (id: string): void => {
    const gates = COMMAND_SETTING_GATES as unknown as Record<string, string>
    expect(gates[id]).toBe('ollama.enabled')
  })

  it('leaves ollama:pull-model ungated because it opens the page where local models are switched on', () => {
    const gates = COMMAND_SETTING_GATES as unknown as Record<string, string>
    expect(gates['ollama:pull-model']).toBeUndefined()
  })
})
