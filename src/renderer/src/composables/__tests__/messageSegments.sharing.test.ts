import { describe, expect, it, vi } from 'vitest'
import { markRaw, nextTick, ref, toRaw, type Ref } from 'vue'
import {
  groupRoundParts,
  shareRoundGroups,
  useMessageSegments,
  type RoundInnerPart
} from '../useMessageSegments'
import { renderMarkdown } from '@renderer/utils/markdown'
import type { ChatMessage, ChatMessagePart } from '../../types'

vi.mock('@renderer/utils/markdown', () => ({
  renderMarkdown: vi.fn((text: string) => `<p>${text}</p>`)
}))

function msgRef(parts: ChatMessagePart[]): Ref<ChatMessage> {
  return ref<ChatMessage>({
    id: 'm1',
    role: 'agent',
    content: '',
    timestamp: '2026-01-01T00:00:00Z',
    parts,
    streaming: true
  } as ChatMessage)
}

const p = (part: Record<string, unknown>): ChatMessagePart => part as unknown as ChatMessagePart

const edit = (callId: string): ChatMessagePart =>
  p({
    type: 'tool-use',
    toolName: 'Edit',
    callId,
    filePath: 'src/a.ts',
    toolInput: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' }
  })

describe('useMessageSegments — structural sharing across recomputes', () => {
  it('keeps settled segments identical when a part is appended', async () => {
    const msg = msgRef([
      p({ type: 'text', text: 'intro' }),
      p({ type: 'tool-use', toolName: 'Read', callId: '1' }),
      p({ type: 'tool-result', callId: '1', content: 'ok' }),
      edit('2'),
      p({ type: 'text', text: 'middle' }),
      p({ type: 'tool-use', toolName: 'Grep', callId: '3' })
    ])
    const { segments } = useMessageSegments(msg)
    const before = segments.value

    msg.value.parts!.push(p({ type: 'tool-result', callId: '3', content: 'hit' }))
    await nextTick()
    const after = segments.value

    expect(after).not.toBe(before)
    expect(after.map((s) => s.kind)).toEqual(['text', 'round', 'diff-slice', 'text', 'round'])
    // Everything before the growing round is the same object as last time.
    for (let i = 0; i < 4; i++) expect(after[i]).toBe(before[i])
    expect(after[4]).not.toBe(before[4])
  })

  it('keeps the unchanged tool-use clones inside a growing round', async () => {
    const msg = msgRef([
      p({ type: 'tool-use', toolName: 'Read', callId: '1' }),
      p({ type: 'tool-result', callId: '1', content: 'ok' })
    ])
    const { segments } = useMessageSegments(msg)
    const firstUse = (segments.value[0] as { parts: RoundInnerPart[] }).parts[0]

    msg.value.parts!.push(p({ type: 'tool-use', toolName: 'Grep', callId: '2' }))
    await nextTick()
    const round = segments.value[0] as { parts: RoundInnerPart[] }

    expect(round.parts).toHaveLength(3)
    expect(round.parts[0]).toBe(firstUse)
  })

  it('replaces a collapsed same-tool chip when its count grows', async () => {
    const msg = msgRef([
      p({ type: 'tool-use', toolName: 'Read', callId: '1', summary: 'a.ts' }),
      p({ type: 'tool-use', toolName: 'Read', callId: '2', summary: 'b.ts' })
    ])
    const { segments } = useMessageSegments(msg)
    const chip = (segments.value[0] as { parts: RoundInnerPart[] }).parts[0]
    expect(chip.count).toBe(2)

    msg.value.parts!.push(p({ type: 'tool-use', toolName: 'Read', callId: '3', summary: 'c.ts' }))
    await nextTick()
    const next = (segments.value[0] as { parts: RoundInnerPart[] }).parts[0]

    expect(next).not.toBe(chip)
    expect(next.count).toBe(3)
    expect(next.type === 'tool-use' && next.summary).toBe('c.ts')
  })

  it('returns the previous array when a recompute changes nothing', async () => {
    const parts = [p({ type: 'text', text: 'hi' }), edit('1')]
    const msg = msgRef(parts)
    const { segments } = useMessageSegments(msg)
    const before = segments.value

    msg.value.parts = [...msg.value.parts!]
    await nextTick()

    expect(segments.value).toBe(before)
  })

  it('reuses the diff slice and the markdown across the turn-end freeze', async () => {
    const msg = msgRef([p({ type: 'text', text: 'done' }), edit('1')])
    const { segments, renderedTextHtml } = useMessageSegments(msg)
    const slice = segments.value[1] as { files: unknown }
    expect(renderedTextHtml.value.size).toBe(1)
    vi.mocked(renderMarkdown).mockClear()

    // What freezeCompletedMessage does: swap in the raw, non-reactive message.
    msg.value = markRaw({ ...toRaw(msg.value), streaming: false })
    await nextTick()

    expect((segments.value[1] as { files: unknown }).files).toBe(slice.files)
    expect([...renderedTextHtml.value.values()]).toEqual(['<p>done</p>'])
    expect(renderMarkdown).not.toHaveBeenCalled()
  })
})

describe('shareRoundGroups', () => {
  it('keeps settled cards and replaces only the one whose result arrived', () => {
    const read = p({ type: 'tool-use', toolName: 'Read', callId: '1' }) as RoundInnerPart
    const readResult = p({ type: 'tool-result', callId: '1', content: 'ok' }) as RoundInnerPart
    const grep = p({ type: 'tool-use', toolName: 'Grep', callId: '2' }) as RoundInnerPart
    const grepResult = p({ type: 'tool-result', callId: '2', content: 'hit' }) as RoundInnerPart

    const first = shareRoundGroups([], groupRoundParts([read, readResult, grep]))
    const second = shareRoundGroups(first, groupRoundParts([read, readResult, grep, grepResult]))

    expect(second[0]).toBe(first[0])
    expect(second[1]).not.toBe(first[1])
    expect(shareRoundGroups(second, groupRoundParts([read, readResult, grep, grepResult]))).toBe(
      second
    )
  })
})
