import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { useMessageSegments } from '../useMessageSegments'
import type { ChatMessage, ChatMessagePart } from '../../types'

// ---------------------------------------------------------------------------
// Tool results paired with promoted edits, and the edit-progress counter.
//
// Claude tool results only started reaching the renderer with the parent
// tool_result fix (docs/plans/claude-parent-tool-results-dropped.md). Two
// things that fix exposed:
//   - a Write/Edit promoted to a diff slice leaves its result orphaned in the
//     next round, rendering a bare "Result" row under every edit card;
//   - the "Editing files… X/N" counter only ever showed while a result was
//     missing, so once results arrive it flashed back to a random phrase.
// ---------------------------------------------------------------------------

function message(parts: ChatMessage['parts'], streaming = true): ChatMessage {
  return {
    id: 'm1',
    role: 'agent',
    content: '',
    timestamp: '2026-09-22T00:00:00.000Z',
    streaming,
    parts
  }
}

const write = (callId: string, file: string): ChatMessagePart => ({
  type: 'tool-use',
  toolName: 'Write',
  callId,
  summary: `Write: ${file}`,
  filePath: file,
  toolInput: { file_path: file, content: 'hello\n' }
})

const result = (
  callId: string,
  content = 'File created successfully',
  isError = false
): ChatMessagePart => ({ type: 'tool-result', callId, content, isError })

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('useMessageSegments — results of promoted edit slices', () => {
  it('drops the success result of a Write promoted to a diff slice', () => {
    const { segments } = useMessageSegments(
      ref(
        message([
          write('c1', 'a.txt'),
          result('c1'),
          write('c2', 'b.txt'),
          result('c2'),
          { type: 'text', text: 'Done.' }
        ])
      )
    )
    // No orphan round between the slices — just slice, slice, text.
    expect(segments.value.map((s) => s.kind)).toEqual(['diff-slice', 'diff-slice', 'text'])
  })

  it('keeps an error result for a promoted edit so a failed write stays visible', () => {
    const { segments } = useMessageSegments(
      ref(message([write('c1', 'a.txt'), result('c1', 'EACCES: permission denied', true)]))
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['diff-slice', 'round'])
    const round = segments.value[1]
    expect(round.kind === 'round' && round.parts).toEqual([
      { type: 'tool-result', callId: 'c1', content: 'EACCES: permission denied', isError: true }
    ])
  })

  it('leaves results of non-promoted tools in their round for card pairing', () => {
    const { segments } = useMessageSegments(
      ref(
        message([
          { type: 'tool-use', toolName: 'Read', callId: 'r1', summary: 'Read' },
          result('r1', '1\tRed is warm'),
          { type: 'tool-use', toolName: 'Read', callId: 'r2', summary: 'Read' },
          result('r2', '1\tBlue is cool')
        ])
      )
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['round'])
    const round = segments.value[0]
    expect(round.kind === 'round' && round.parts.map((p) => p.type)).toEqual([
      'tool-use',
      'tool-result',
      'tool-use',
      'tool-result'
    ])
  })
})

describe('useMessageSegments — parallel subagent spawns', () => {
  const agent = (callId: string, description: string): ChatMessagePart => ({
    type: 'tool-use',
    toolName: 'Agent',
    callId,
    summary: 'Agent',
    toolInput: { description, subagent_type: 'Explore', prompt: `Do: ${description}` }
  })

  it('keeps three back-to-back Agent calls as three tool-uses, not one ×3 chip', () => {
    // Live 2026-09-22: Claude issued three parallel Agent calls in one
    // message; the same-tool condensation folded them into one chip keyed to
    // the first callId, so the transcript showed a single subagent card.
    const { segments } = useMessageSegments(
      ref(
        message([
          agent('a1', 'List stores'),
          agent('a2', 'List IPC handlers'),
          agent('a3', 'List adapters'),
          result('a2', 'done 2'),
          result('a1', 'done 1'),
          result('a3', 'done 3')
        ])
      )
    )
    expect(segments.value).toHaveLength(1)
    const round = segments.value[0]
    const toolUses = round.kind === 'round' ? round.parts.filter((p) => p.type === 'tool-use') : []
    expect(toolUses.map((p) => p.type === 'tool-use' && p.callId)).toEqual(['a1', 'a2', 'a3'])
    expect(toolUses.every((p) => (p.count ?? 1) === 1)).toBe(true)
  })

  it('still condenses back-to-back calls of an ordinary tool with no results between them', () => {
    const { segments } = useMessageSegments(
      ref(
        message([
          { type: 'tool-use', toolName: 'Grep', callId: 'g1', summary: 'Grep' },
          { type: 'tool-use', toolName: 'Grep', callId: 'g2', summary: 'Grep' }
        ])
      )
    )
    const round = segments.value[0]
    expect(round.kind === 'round' && round.parts).toHaveLength(1)
    expect(round.kind === 'round' && round.parts[0].count).toBe(2)
  })
})

describe('useMessageSegments — edit progress counter', () => {
  it('counts an edit as done once its result arrives', () => {
    const { progressState } = useMessageSegments(
      ref(message([write('c1', 'a.txt'), result('c1'), write('c2', 'b.txt')]))
    )
    expect(progressState.value).toEqual({ kind: 'file-edits', total: 2, done: 1 })
  })

  it('keeps reporting edit progress when every edit has its result', () => {
    // The gap between the last result and the next call is where the user
    // actually sees the indicator — it must not fall back to a random phrase.
    const { progressState } = useMessageSegments(
      ref(message([write('c1', 'a.txt'), result('c1'), write('c2', 'b.txt'), result('c2')]))
    )
    expect(progressState.value).toEqual({ kind: 'file-edits', total: 2, done: 2 })
  })

  it('falls back to no progress once a later non-edit call has completed', () => {
    const { progressState } = useMessageSegments(
      ref(
        message([
          write('c1', 'a.txt'),
          result('c1'),
          { type: 'tool-use', toolName: 'Read', callId: 'r1', summary: 'Read' },
          result('r1', 'contents')
        ])
      )
    )
    expect(progressState.value).toEqual({ kind: null, total: 0, done: 0 })
  })

  it('reports nothing once the message stops streaming', () => {
    const { progressState } = useMessageSegments(
      ref(message([write('c1', 'a.txt'), result('c1')], false))
    )
    expect(progressState.value).toEqual({ kind: null, total: 0, done: 0 })
  })
})
