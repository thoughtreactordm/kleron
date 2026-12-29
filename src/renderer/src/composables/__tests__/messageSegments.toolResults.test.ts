import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { groupRoundParts, useMessageSegments } from '../useMessageSegments'
import type { ChatMessage, ChatMessagePart } from '../../types'

// Tool results paired with promoted edits, and the edit-progress counter. Once Claude results
// reached the renderer, a promoted Write/Edit left its result orphaned under every edit card, and
// the "Editing files… X/N" counter flashed back to a random phrase once results arrived.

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

describe('useMessageSegments — a compaction inside a reply', () => {
  const bash = (callId?: string): ChatMessagePart => ({
    type: 'tool-use',
    toolName: 'Bash',
    summary: 'Bash: ls',
    ...(callId && { callId })
  })
  const divider: ChatMessagePart = { type: 'compaction-divider', id: 'c1', trigger: 'auto' }

  it('splits the tools around it into two rounds', () => {
    const { segments } = useMessageSegments(
      ref(message([bash('a'), result('a'), divider, bash('b'), result('b')]))
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['round', 'compaction', 'round'])
  })

  it('pairs a call with its result on the far side', () => {
    const { segments } = useMessageSegments(
      ref(message([bash('a'), divider, result('a', 'Compacted.'), bash('b')]))
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['round', 'compaction', 'round'])
    expect(segments.value[0]).toMatchObject({
      parts: [{ callId: 'a' }, { type: 'tool-result', content: 'Compacted.' }]
    })
    expect(segments.value[2]).toMatchObject({ parts: [{ callId: 'b' }] })
  })

  it('still pairs an edit with a result on its far side', () => {
    const edit = { ...write('w1', 'a.ts'), callId: undefined } as ChatMessagePart
    const denied: ChatMessagePart = {
      type: 'tool-result',
      isError: true,
      content: "The user doesn't want to proceed with this tool use."
    }
    const { segments } = useMessageSegments(ref(message([edit, divider, denied])))
    expect(segments.value[0]).toMatchObject({ kind: 'diff-slice', rejected: true })
  })
})

describe('useMessageSegments — calls that run side by side', () => {
  // A tool each: neighbouring calls of one tool fold into a single ×N row.
  const call = (callId: string): ChatMessagePart => ({
    type: 'tool-use',
    toolName: `Tool ${callId}`,
    summary: callId,
    callId
  })
  const waiting = (parts: ChatMessagePart[]): string[] =>
    useMessageSegments(ref(message(parts)))
      .segments.value.flatMap((s) => (s.kind === 'round' ? groupRoundParts(s.parts) : []))
      .flatMap((g) => (g.kind === 'tool-card' && !g.result ? [g.toolUse.callId ?? ''] : []))

  it('keeps each waiting until its own result arrives', () => {
    expect(waiting([call('a'), call('b')])).toEqual(['a', 'b'])
    expect(waiting([call('a'), call('b'), result('b')])).toEqual(['a'])
    expect(waiting([call('a'), call('b'), result('b'), result('a')])).toEqual([])
  })

  it('pairs a call with its result across an edit card', () => {
    expect(waiting([call('a'), write('w', 'a.ts'), result('w'), result('a')])).toEqual([])
  })

  it('keeps the failed one of two edits visible', () => {
    const { segments } = useMessageSegments(
      ref(message([write('w1', 'a.ts'), write('w2', 'b.ts'), result('w1', 'EACCES', true)]))
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['diff-slice', 'diff-slice', 'round'])
  })

  it('keeps a settled round the same object while the reply grows', () => {
    const msg = ref(message([call('a'), write('w', 'a.ts'), result('a')]))
    const { segments } = useMessageSegments(msg)
    const before = segments.value[0]
    msg.value.parts!.push({ type: 'text', text: 'Done.' })
    expect(segments.value).toHaveLength(3)
    expect(segments.value[0]).toBe(before)
  })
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
    // Claude issued three parallel Agent calls in one message; the same-tool condensation folded
    // them into one chip keyed to the first callId, so the transcript showed a single subagent
    // card.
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

  it('keeps parallel calls apart once one has a result, so each result sits with its own call', () => {
    const bash = (callId: string, summary: string): ChatMessagePart => ({
      type: 'tool-use',
      toolName: 'Bash',
      callId,
      summary
    })
    const { segments } = useMessageSegments(
      ref(
        message([
          bash('b1', 'Shell: lint'),
          bash('b2', 'Shell: build'),
          { type: 'tool-result', callId: 'b1', content: 'lint ok' },
          { type: 'tool-result', callId: 'b2', content: 'built' }
        ])
      )
    )
    const round = segments.value[0]
    if (round.kind !== 'round') throw new Error('expected a round')
    const rows = groupRoundParts(round.parts).map((g) =>
      g.kind === 'tool-card' ? [g.toolUse.summary, g.result?.content] : [g.kind]
    )
    expect(rows).toEqual([
      ['Shell: lint', 'lint ok'],
      ['Shell: build', 'built']
    ])
  })
})
