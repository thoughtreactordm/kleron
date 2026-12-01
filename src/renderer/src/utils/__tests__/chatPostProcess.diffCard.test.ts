import { describe, it, expect, vi } from 'vitest'
import { reactive } from 'vue'
import { setupHarness } from '../../stores/__tests__/_harness'
import { injectDiffCard } from '../chatPostProcess'
import type { ChatMessage } from '../../types'

describe('injectDiffCard', () => {
  it('sends a plain untracked baseline over IPC, not the reactive proxy', async () => {
    const { api } = setupHarness() as unknown as {
      api: { gitDiffPatch: ReturnType<typeof vi.fn> }
    }
    // Mirror the IPC bridge: structured clone throws on a Proxy.
    api.gitDiffPatch.mockImplementation(async (...args: unknown[]) => {
      structuredClone(args)
      return { files: [] }
    })
    const messages = reactive<ChatMessage[]>([
      {
        id: 'u1',
        role: 'user',
        content: 'make a change',
        timestamp: '2026-12-01T00:00:00Z',
        baselineSha: 'abc123',
        untrackedBaseline: ['scratch.txt']
      } as ChatMessage,
      { id: 'a1', role: 'agent', content: 'done', timestamp: '2026-12-01T00:00:01Z' } as ChatMessage
    ])

    await injectDiffCard('stream:conv-1', messages[1], messages, '/projects/a')

    expect(api.gitDiffPatch).toHaveBeenCalledWith('abc123', '/projects/a', ['scratch.txt'])
    const sent = api.gitDiffPatch.mock.calls[0][2]
    expect(() => structuredClone(sent)).not.toThrow()
  })
})
