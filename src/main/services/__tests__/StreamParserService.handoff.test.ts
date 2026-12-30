import { describe, expect, it, vi } from 'vitest'
import type { HandoffData } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')

const init = { type: 'system', subtype: 'init', model: 'claude-sonnet-5-5', session_id: 's1' }
const result = { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01 }
const edit = (id: string, file: string): object => ({
  type: 'assistant',
  message: {
    id,
    content: [{ type: 'tool_use', id: `tool_${id}`, name: 'Edit', input: { file_path: file } }]
  }
})
const text = (id: string): object => ({
  type: 'assistant',
  message: { id, content: [{ type: 'text', text: id }] }
})

describe('Claude turn handoff', () => {
  it('lists only the files of the last turn, also in a chat past 1000 events', () => {
    const handoffs: HandoffData[] = []
    const parser = new AgentParser(
      'stream:conv1',
      'Claude',
      () => {},
      () => {},
      (h: HandoffData) => handoffs.push(h),
      'stream-session'
    )
    const feed = (...frames: object[]): void =>
      parser.feed(frames.map((f) => JSON.stringify(f)).join('\n') + '\n')

    const chatter = Array.from({ length: 1100 }, (_, i) => text(`msg_${i}`))
    feed(init, ...chatter, edit('a', '/repo/first.ts'), result)
    feed(init, edit('b', '/repo/second.ts'), result)

    const files = handoffs.map((h) => h.filesChanged.map((f) => f.path))
    expect(files).toEqual([['/repo/first.ts'], ['/repo/second.ts']])
  })
})
