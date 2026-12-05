import { describe, expect, it } from 'vitest'
import { pickInstalledModel } from '../useOllama'

const installed = [
  { name: 'qwen3-coder:30b', size: 18 },
  { name: 'gpt-oss:20b', size: 13 },
  { name: 'nomic-embed-text:latest', size: 1 }
]

describe('pickInstalledModel', () => {
  it('keeps the configured model when installed', () => {
    expect(pickInstalledModel('qwen3-coder:30b', installed)).toBe('qwen3-coder:30b')
  })

  it('matches an untagged name to :latest', () => {
    expect(pickInstalledModel('llama3.2', [{ name: 'llama3.2:latest', size: 2 }])).toBe('llama3.2')
  })

  it('falls back to the smallest installed model, skipping embedding models', () => {
    expect(pickInstalledModel('llama3.2', installed)).toBe('gpt-oss:20b')
  })

  it('prefers gemma3 when the configured model is missing', () => {
    expect(
      pickInstalledModel('llama3.2', [
        { name: 'qwen3-coder:30b', size: 18 },
        { name: 'gemma3:4b', size: 3 },
        { name: 'llama3.2:1b', size: 1 }
      ])
    ).toBe('gemma3:4b')
  })

  it('keeps the configured model when nothing usable is installed', () => {
    expect(pickInstalledModel('llama3.2', [])).toBe('llama3.2')
    expect(pickInstalledModel('llama3.2', [{ name: 'nomic-embed-text:latest', size: 1 }])).toBe(
      'llama3.2'
    )
  })
})
