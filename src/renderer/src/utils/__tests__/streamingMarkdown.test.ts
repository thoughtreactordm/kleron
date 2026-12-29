import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { markRaw, nextTick, ref, toRaw, type Ref } from 'vue'
import MarkdownIt from 'markdown-it'
import { splitStreamingMarkdown } from '../streamingMarkdown'
import { useMessageSegments } from '@renderer/composables/useMessageSegments'
import { renderMarkdown } from '@renderer/utils/markdown'
import type { ChatMessage, ChatMessagePart } from '@renderer/types'

vi.mock('@renderer/utils/markdown', () => ({
  renderMarkdown: vi.fn((text: string) => `[${text}]`)
}))

beforeEach(() => {
  setActivePinia(createPinia())
  vi.mocked(renderMarkdown).mockClear()
})

describe('splitStreamingMarkdown', () => {
  it('holds an incomplete table while streaming and closes it once a blank line arrives', () => {
    const partial = 'Intro\n\n| Col A | Col B |\n| --- | --- |\n| 1 | 2 |\n'
    const during = splitStreamingMarkdown(partial, true)
    expect(during.map((b) => [b.kind, b.closed])).toEqual([
      ['prose', true],
      ['table', false]
    ])
    expect(during[1].pending).toEqual({
      kind: 'table',
      icon: 'i-tabler-table',
      label: 'Formatting table…',
      detail: '1 row'
    })

    const finished = splitStreamingMarkdown(`${partial}\nAfter`, true)
    expect(finished.map((b) => [b.kind, b.closed])).toEqual([
      ['prose', true],
      ['table', true],
      ['prose', false]
    ])
  })

  it('holds a leading-pipe header line before the delimiter row arrives, and releases non-tables', () => {
    const firstLineOnly = 'Intro\n\n| Name | Role'
    const held = splitStreamingMarkdown(firstLineOnly, true)
    expect(held.map((b) => [b.kind, b.closed])).toEqual([
      ['prose', true],
      ['table', false]
    ])

    // If the next line turns out not to be a table delimiter, it falls back to prose.
    const notATable = 'Intro\n\n| Name | Role\nJust normal text\n'
    const released = splitStreamingMarkdown(notATable, true)
    expect(released.every((b) => b.kind === 'prose')).toBe(true)
  })

  it('holds an open fenced code block with language & line count until its closing newline', () => {
    const open = 'Before\n\n```ts\nconst a = 1\nconst b = 2\n'
    const during = splitStreamingMarkdown(open, true)
    expect(during.map((b) => [b.kind, b.closed])).toEqual([
      ['prose', true],
      ['code', false]
    ])
    expect(during[1].pending).toEqual({
      kind: 'code',
      icon: 'i-tabler-code-circle',
      label: 'Writing TypeScript…',
      detail: '2 lines'
    })

    // Closing backticks without trailing newline stay held while streaming.
    expect(splitStreamingMarkdown(`${open}\`\`\``, true)[1].closed).toBe(false)

    // Trailing newline closes the fence immediately.
    const closed = splitStreamingMarkdown(`${open}\`\`\`\nAfter`, true)
    expect(closed.map((b) => [b.kind, b.closed])).toEqual([
      ['prose', true],
      ['code', true],
      ['prose', false]
    ])
  })

  it('holds open blockquotes and callouts until a blank line ends them', () => {
    const callout = 'Note:\n\n> [!tip] Fast path\n> Keep it simple\n'
    const during = splitStreamingMarkdown(callout, true)
    expect(during[1]).toMatchObject({
      kind: 'blockquote',
      closed: false,
      pending: {
        kind: 'blockquote',
        icon: 'i-tabler-message-2',
        label: 'Formatting callout…'
      }
    })

    const closed = splitStreamingMarkdown(`${callout}\nDone`, true)
    expect(closed.map((b) => [b.kind, b.closed])).toEqual([
      ['prose', true],
      ['blockquote', true],
      ['prose', false]
    ])
  })

  it('holds an open <details> block (including inner code fences) as one chunk until </details>', () => {
    const partial = [
      'Diagnostics',
      '',
      '<details> <summary>Relevant log excerpts (scrubbed)</summary>',
      '',
      '```json',
      '{"ok": false}',
      '```',
      ''
    ].join('\n')

    const during = splitStreamingMarkdown(partial, true)
    expect(during.map((b) => [b.kind, b.closed])).toEqual([
      ['prose', true],
      ['details', false]
    ])
    expect(during[1].pending).toMatchObject({
      kind: 'details',
      label: 'Formatting Relevant log excerpts (scrubbed)…'
    })

    const finished = splitStreamingMarkdown(`${partial}</details>\nAfter`, true)
    expect(finished.map((b) => [b.kind, b.closed])).toEqual([
      ['prose', true],
      ['details', true],
      ['prose', false]
    ])
  })

  it('ignores </details> inside a fenced code block within <details>', () => {
    const partial = [
      '<details>',
      '<summary>Example</summary>',
      '',
      '```html',
      '<details></details>',
      '```',
      ''
    ].join('\n')

    const during = splitStreamingMarkdown(partial, true)
    expect(during).toHaveLength(1)
    expect(during[0]).toMatchObject({ kind: 'details', closed: false })
  })

  it('produces identical MarkdownIt output when all blocks are closed', () => {
    const md = new MarkdownIt({ html: false, linkify: true })
    const doc = [
      'Intro paragraph.',
      '',
      '| Key | Value |',
      '| --- | --- |',
      '| A | 1 |',
      '| B | 2 |',
      '',
      'Middle prose.',
      '',
      '```ts',
      'export const x = 42',
      '```',
      '',
      '> Quoted note',
      '> line two',
      '',
      '- item one',
      '- item two'
    ].join('\n')

    const blocks = splitStreamingMarkdown(doc, false)
    expect(blocks.every((b) => b.closed)).toBe(true)
    const stitched = blocks.map((b) => md.render(doc.slice(b.start, b.end))).join('')
    expect(stitched).toBe(md.render(doc))
  })
})

function streamingMsg(text: string, streaming = true): Ref<ChatMessage> {
  return ref<ChatMessage>({
    id: 'm1',
    role: 'agent',
    content: '',
    timestamp: '2026-01-01T00:00:00Z',
    parts: [{ type: 'text', text } as ChatMessagePart],
    streaming
  } as ChatMessage)
}

describe('useMessageSegments — renderedTextChunks hold & fade-in reveal', () => {
  it('holds a streaming table, reveals it once when closed, and never re-renders it on later tokens', async () => {
    const msg = streamingMsg('Intro\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n')
    const { renderedTextChunks } = useMessageSegments(msg)

    const part = msg.value.parts![0] as { type: 'text'; text: string }
    const step1 = renderedTextChunks.value.get(part)!
    expect(step1).toHaveLength(2)
    expect(step1[0].key).toBe('prose-0')
    expect(step1[1].pending?.kind).toBe('table')

    // Close table with a blank line + start trailing prose.
    vi.mocked(renderMarkdown).mockClear()
    part.text += '\nFollowing'
    await nextTick()

    const step2 = renderedTextChunks.value.get(part)!
    expect(step2.map((c) => [c.key, c.reveal])).toEqual([
      ['prose-0', undefined],
      ['table-7', true],
      ['prose-41', undefined]
    ])
    // Prose-0 stayed cached; only the closed table and new tail rendered.
    expect(vi.mocked(renderMarkdown).mock.calls.map((c) => c[0])).toEqual([
      '| A | B |\n| --- | --- |\n| 1 | 2 |\n',
      '\nFollowing'
    ])

    // Subsequent tokens on trailing prose must NOT re-render the closed table.
    vi.mocked(renderMarkdown).mockClear()
    part.text += ' paragraph'
    await nextTick()

    const step3 = renderedTextChunks.value.get(part)!
    expect(step3[1].key).toBe('table-7')
    expect(vi.mocked(renderMarkdown).mock.calls.map((c) => c[0])).toEqual(['\nFollowing paragraph'])
  })

  it('reveals a trailing pending table immediately when streaming finishes', async () => {
    const msg = streamingMsg('| A | B |\n| --- | --- |\n| 1 | 2 |')
    const { renderedTextChunks } = useMessageSegments(msg)
    const part = msg.value.parts![0] as { type: 'text'; text: string }

    expect(renderedTextChunks.value.get(part)![0].pending?.kind).toBe('table')

    msg.value = markRaw({ ...toRaw(msg.value), streaming: false })
    await nextTick()

    const finalChunks = [...renderedTextChunks.value.values()][0]
    expect(finalChunks).toHaveLength(1)
    expect(finalChunks[0].pending).toBeUndefined()
    expect(finalChunks[0].reveal).toBe(true)
  })

  it('renders already-finished history messages as a single non-animated chunk', () => {
    const msg = streamingMsg('| A | B |\n| --- | --- |\n| 1 | 2 |', false)
    const { renderedTextChunks } = useMessageSegments(msg)
    const part = msg.value.parts![0] as { type: 'text'; text: string }

    expect(renderedTextChunks.value.get(part)).toEqual([
      {
        key: 'full',
        html: '[| A | B |\n| --- | --- |\n| 1 | 2 |]',
        reveal: false
      }
    ])
  })

  it('re-renders whole at the turn end when a reference definition spans chunks', async () => {
    const text = 'See [docs][d]\n```\nx\n```\n[d]: https://example.com\n'
    const msg = streamingMsg(text)
    const { renderedTextChunks } = useMessageSegments(msg)
    void renderedTextChunks.value
    vi.mocked(renderMarkdown).mockClear()

    msg.value = markRaw({ ...toRaw(msg.value), streaming: false })
    await nextTick()
    expect([...renderedTextChunks.value.values()].flat().map((c) => c.html)).toEqual([`[${text}]`])
    expect(vi.mocked(renderMarkdown).mock.calls).toEqual([[text]])
  })

  it('renders a whole-message markdown fence whole while streaming', () => {
    const text = '```markdown\n# Title\n```\n'
    const { renderedTextChunks } = useMessageSegments(streamingMsg(text))
    void renderedTextChunks.value
    expect(vi.mocked(renderMarkdown).mock.calls).toEqual([[text]])
  })
})
