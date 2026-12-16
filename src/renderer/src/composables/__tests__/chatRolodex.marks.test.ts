import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { rolodexLabel, rolodexMarksForMessage } from '../useChatRolodex'
import type { ChatMessage } from '../../types'

// ---------------------------------------------------------------------------
// Chat Rolodex marks: which items in a message become jump targets, and which
// rendered segment (`data-chat-seg`) each one lands on.
// ---------------------------------------------------------------------------

const opts = { showThinking: false, quiet: false }

function agent(parts: ChatMessage['parts'], extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'a1',
    role: 'agent',
    content: '',
    timestamp: '2026-12-15T00:00:00.000Z',
    parts,
    ...extra
  }
}

describe('rolodexLabel', () => {
  it('takes the first non-empty line and strips markdown syntax', () => {
    expect(rolodexLabel('\n## **Plan** for `auth`\nmore')).toBe('Plan for auth')
    expect(rolodexLabel('- see [the docs](https://x.y)')).toBe('see the docs')
  })

  it('clips long lines', () => {
    const label = rolodexLabel('x'.repeat(200))
    expect(label).toHaveLength(80)
    expect(label.endsWith('…')).toBe(true)
  })
})

describe('rolodexMarksForMessage', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('marks a user message with its display text', () => {
    const marks = rolodexMarksForMessage(
      {
        id: 'u1',
        role: 'user',
        content: 'raw prompt with context',
        displayContent: 'Fix the login bug',
        timestamp: ''
      },
      opts
    )
    expect(marks).toEqual([
      { key: 'u1:msg', messageId: 'u1', kind: 'user', label: 'Fix the login bug' }
    ])
  })

  it('skips system rows', () => {
    expect(
      rolodexMarksForMessage({ id: 's', role: 'system', content: 'x', timestamp: '' }, opts)
    ).toEqual([])
  })

  it('marks a reply, then each notable segment at its rendered index', () => {
    const marks = rolodexMarksForMessage(
      agent([
        { type: 'tool-use', toolName: 'Read', callId: 'c1', summary: 'Read: a.ts' },
        { type: 'tool-result', callId: 'c1', content: 'ok' },
        { type: 'text', text: 'Here is the plan.' },
        { type: 'plan', content: '# Ship the rolodex\n...', status: 'pending' },
        { type: 'error', text: 'Rate limited\nretry later' }
      ]),
      opts
    )
    expect(marks.map((m) => [m.kind, m.seg, m.label])).toEqual([
      ['reply', undefined, 'Here is the plan.'],
      ['tools', 0, expect.any(String)],
      ['plan', 2, 'Ship the rolodex'],
      ['error', 3, 'Rate limited']
    ])
  })

  it('marks a round with a failed tool result as an error, not tools', () => {
    const marks = rolodexMarksForMessage(
      agent([
        { type: 'tool-use', toolName: 'Bash', callId: 'c1', summary: 'Bash: npm test' },
        { type: 'tool-result', callId: 'c1', content: 'boom', isError: true },
        { type: 'text', text: 'Tests fail.' }
      ]),
      opts
    )
    expect(marks.map((m) => [m.kind, m.seg, m.label])).toEqual([
      ['reply', undefined, 'Tests fail.'],
      ['error', 0, 'Bash failed']
    ])
  })

  it('in Quiet, skips tool rounds and anchors a failed round to its message', () => {
    const marks = rolodexMarksForMessage(
      agent([
        { type: 'tool-use', toolName: 'Read', callId: 'c0', summary: 'Read: a.ts' },
        { type: 'tool-result', callId: 'c0', content: 'ok' },
        { type: 'text', text: 'Then' },
        { type: 'tool-use', toolName: 'Bash', callId: 'c1', summary: 'Bash' },
        { type: 'tool-result', callId: 'c1', content: 'boom', isError: true }
      ]),
      { showThinking: false, quiet: true }
    )
    expect(marks.map((m) => [m.kind, m.seg])).toEqual([
      ['reply', undefined],
      ['error', undefined]
    ])
    expect(new Set(marks.map((m) => m.key)).size).toBe(marks.length)
  })

  it("doesn't read a streaming reply's text for its label", () => {
    const [reply] = rolodexMarksForMessage(
      agent([{ type: 'text', text: 'partial' }], { streaming: true }),
      opts
    )
    expect(reply.label).toBe('Replying…')
  })
})
