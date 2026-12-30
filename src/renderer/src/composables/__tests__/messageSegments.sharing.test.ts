import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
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

beforeEach(() => {
  setActivePinia(createPinia())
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

  it('marks a live diff slice rejected when its denial arrives', async () => {
    const msg = msgRef([edit('1')])
    const { segments } = useMessageSegments(msg)
    expect(segments.value[0]).not.toHaveProperty('rejected')

    const denial = 'The user declined this action.'
    msg.value.parts!.push(p({ type: 'tool-result', callId: '1', content: denial, isError: true }))
    await nextTick()

    expect(segments.value).toMatchObject([
      { kind: 'diff-slice', rejected: true, rejectionReason: denial }
    ])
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
    const { segments, renderedTextChunks } = useMessageSegments(msg)
    const slice = segments.value[1] as { files: unknown }
    expect(renderedTextChunks.value.size).toBe(1)
    vi.mocked(renderMarkdown).mockClear()

    // What freezeCompletedMessage does: swap in the raw, non-reactive message.
    msg.value = markRaw({ ...toRaw(msg.value), streaming: false })
    await nextTick()

    expect((segments.value[1] as { files: unknown }).files).toBe(slice.files)
    expect([...renderedTextChunks.value.values()].flat().map((c) => c.html)).toEqual([
      '<p>done</p>'
    ])
    expect(renderMarkdown).not.toHaveBeenCalled()
  })

  it('replaces a round segment when it gains an awaitResult and shares it when unchanged', async () => {
    const msg = msgRef([
      p({
        type: 'tool-use',
        toolName: 'kleron_delegate',
        callId: 's1',
        toolInput: { prompt: 'Reply with probe-A' }
      }),
      p({
        type: 'tool-result',
        callId: 's1',
        content: JSON.stringify({ jobId: 'dlg-1', status: 'started' })
      }),
      p({ type: 'text', text: 'Waiting…' })
    ])
    const { segments } = useMessageSegments(msg)
    const beforeRound = segments.value[0]

    msg.value.parts!.push(
      p({
        type: 'tool-use',
        toolName: 'kleron_delegate_await',
        callId: 'a1',
        toolInput: { jobId: 'dlg-1' }
      }),
      p({
        type: 'tool-result',
        callId: 'a1',
        content: JSON.stringify({ success: true, result: 'probe-A', durationMs: 250 })
      })
    )
    await nextTick()
    const afterRound = segments.value[0]

    expect(afterRound).not.toBe(beforeRound)
    expect(afterRound.kind === 'round' && afterRound.awaitResults?.get('dlg-1')).toMatchObject({
      success: true,
      result: 'probe-A',
      durationMs: 250
    })

    msg.value.parts!.push(p({ type: 'text', text: 'Done.' }))
    await nextTick()
    expect(segments.value[0]).toBe(afterRound)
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

  it('replaces a delegate spawn group when a folded awaitResult arrives', () => {
    const spawn = p({
      type: 'tool-use',
      toolName: 'kleron_delegate',
      callId: 's1',
      toolInput: { prompt: 'Reply with probe-A' }
    }) as RoundInnerPart
    const spawnResult = p({
      type: 'tool-result',
      callId: 's1',
      content: JSON.stringify({ jobId: 'dlg-1', status: 'started' })
    }) as RoundInnerPart
    const awaitUse = p({
      type: 'tool-use',
      toolName: 'kleron_delegate_await',
      callId: 'a1',
      toolInput: { jobId: 'dlg-1' }
    }) as RoundInnerPart
    const awaitResult = p({
      type: 'tool-result',
      callId: 'a1',
      content: JSON.stringify({ success: true, result: 'probe-A', durationMs: 250 })
    }) as RoundInnerPart

    const beforeAwait = shareRoundGroups([], groupRoundParts([spawn, spawnResult]))
    const afterAwait = shareRoundGroups(
      beforeAwait,
      groupRoundParts([spawn, spawnResult, awaitUse, awaitResult])
    )

    expect(afterAwait).toHaveLength(1)
    expect(afterAwait[0]).not.toBe(beforeAwait[0])
    expect(afterAwait[0]).toMatchObject({
      kind: 'tool-card',
      awaitResult: { success: true, result: 'probe-A', durationMs: 250 }
    })
    expect(
      shareRoundGroups(afterAwait, groupRoundParts([spawn, spawnResult, awaitUse, awaitResult]))
    ).toBe(afterAwait)
  })
})
