import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { markRaw, nextTick, ref, toRaw, type Ref } from 'vue'
import MarkdownIt from 'markdown-it'
import { settledMarkdownEnd, useMessageSegments } from '../useMessageSegments'
import { renderMarkdown } from '@renderer/utils/markdown'
import type { ChatMessage, ChatMessagePart } from '../../types'

vi.mock('@renderer/utils/markdown', () => ({
  renderMarkdown: vi.fn((text: string) => `[${text}]`)
}))

beforeEach(() => {
  setActivePinia(createPinia())
  vi.mocked(renderMarkdown).mockClear()
})

const FENCED = 'Intro\n\n```ts\nconst a = 1\n```\nMiddle\n\n~~~\nplain\n~~~\nTail'

describe('settledMarkdownEnd', () => {
  it('ends after the last closed column-0 fence', () => {
    expect(FENCED.slice(0, settledMarkdownEnd(FENCED))).toBe(
      'Intro\n\n```ts\nconst a = 1\n```\nMiddle\n\n~~~\nplain\n~~~\n'
    )
  })

  it('settles nothing while a fence is open or its closing line is incomplete', () => {
    expect(settledMarkdownEnd('Intro\n```ts\nconst a = 1\n')).toBe(0)
    expect(settledMarkdownEnd('Intro\n```ts\nconst a = 1\n```')).toBe(0)
  })

  it('needs the closer to match the opener', () => {
    const text = '````md\n```js\nx\n```\n````\nafter'
    expect(text.slice(0, settledMarkdownEnd(text))).toBe('````md\n```js\nx\n```\n````\n')
    expect(settledMarkdownEnd('```\nx\n~~~\nmore')).toBe(0)
  })

  it('never splits inside a list item or after inline code', () => {
    expect(settledMarkdownEnd('- item\n  ```\n  x\n  ```\n- next')).toBe(0)
    expect(settledMarkdownEnd('```inline``` text\nmore\n')).toBe(0)
  })

  it('resumes from an earlier boundary', () => {
    const first = settledMarkdownEnd(FENCED)
    const longer = `${FENCED}\n\n\`\`\`\nmore\n\`\`\`\n`
    expect(settledMarkdownEnd(longer, first)).toBe(longer.length)
  })

  it('renders the same split at its boundaries as whole', () => {
    const md = new MarkdownIt({ html: false, linkify: true })
    const samples = [
      FENCED,
      '1. one\n2. two\n```sh\nls\n```\n3. three\n\nend',
      '- a\n\n- b\n```\ncode\n```\n> quote\n\n| a | b |\n|---|---|\n| 1 | 2 |\n',
      'Para\n```\nx\n```\n---\n```\ny\n```\nSetext\n==='
    ]
    for (const text of samples) {
      // Stream it a line at a time, settling chunks the way the composable does.
      const parts: string[] = []
      let from = 0
      for (let nl = text.indexOf('\n'); nl !== -1; nl = text.indexOf('\n', nl + 1)) {
        const end = settledMarkdownEnd(text.slice(0, nl + 1), from)
        if (end > from) parts.push(text.slice(from, end))
        from = end
      }
      parts.push(text.slice(from))
      expect(parts.length).toBeGreaterThan(1)
      expect(parts.map((p) => md.render(p)).join('')).toBe(md.render(text))
    }
  })
})

function streamingMsg(text: string): Ref<ChatMessage> {
  return ref<ChatMessage>({
    id: 'm1',
    role: 'agent',
    content: '',
    timestamp: '2026-01-01T00:00:00Z',
    parts: [{ type: 'text', text } as ChatMessagePart],
    streaming: true
  } as ChatMessage)
}

const calls = (): string[] => vi.mocked(renderMarkdown).mock.calls.map((c) => c[0])

describe('useMessageSegments — streaming markdown', () => {
  it('renders a closed fence once and only the tail per flush', async () => {
    const msg = streamingMsg('Intro\n```ts\nconst a = 1\n```\nTa')
    const { renderedTextHtml } = useMessageSegments(msg)
    expect([...renderedTextHtml.value.values()]).toEqual(['[Intro\n```ts\nconst a = 1\n```\n][Ta]'])

    vi.mocked(renderMarkdown).mockClear()
    const part = msg.value.parts![0] as { text: string }
    part.text += 'il'
    await nextTick()
    expect([...renderedTextHtml.value.values()]).toEqual([
      '[Intro\n```ts\nconst a = 1\n```\n][Tail]'
    ])
    expect(calls()).toEqual(['Tail'])
  })

  it('keeps the streamed HTML at the turn end when it is exact', async () => {
    const msg = streamingMsg('Intro\n```ts\nx\n```\nEnd')
    const { renderedTextHtml } = useMessageSegments(msg)
    void renderedTextHtml.value
    vi.mocked(renderMarkdown).mockClear()

    msg.value = markRaw({ ...toRaw(msg.value), streaming: false })
    await nextTick()
    void renderedTextHtml.value
    expect(calls()).toEqual([])
  })

  it('re-renders whole at the turn end when a reference definition spans chunks', async () => {
    const text = 'See [docs][d]\n```\nx\n```\n[d]: https://example.com\n'
    const msg = streamingMsg(text)
    const { renderedTextHtml } = useMessageSegments(msg)
    void renderedTextHtml.value
    vi.mocked(renderMarkdown).mockClear()

    msg.value = markRaw({ ...toRaw(msg.value), streaming: false })
    await nextTick()
    expect([...renderedTextHtml.value.values()]).toEqual([`[${text}]`])
    expect(calls()).toEqual([text])
  })

  it('renders a whole-message markdown fence whole while streaming', () => {
    const text = '```markdown\n# Title\n```\n'
    const { renderedTextHtml } = useMessageSegments(streamingMsg(text))
    void renderedTextHtml.value
    expect(vi.mocked(renderMarkdown).mock.calls).toEqual([[text]])
  })
})
