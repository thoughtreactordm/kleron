import { describe, expect, it } from 'vitest'
import { lineDelta, toolFacts } from '../toolFacts'

const use = (toolName: string, toolInput?: Record<string, unknown>, summary = toolName) =>
  ({ type: 'tool-use', toolName, toolInput, summary }) as const

const result = (
  content: string,
  extra: { isError?: boolean; exitCode?: number; truncated?: boolean } = {}
) => ({ type: 'tool-result', content, ...extra }) as const

describe('lineDelta', () => {
  it('counts only the changed middle', () => {
    expect(lineDelta('a\nb\nc', 'a\nB\nB2\nc')).toEqual({ added: 2, removed: 1 })
  })

  it('handles pure insertion and deletion', () => {
    expect(lineDelta('', 'x\ny')).toEqual({ added: 2, removed: 0 })
    expect(lineDelta('x\ny\n', '')).toEqual({ added: 0, removed: 2 })
  })
})

describe('toolFacts — edits', () => {
  it('reports +/- for Edit', () => {
    const facts = toolFacts(use('Edit', { old_string: 'a\nb', new_string: 'a\nc\nd' }))
    expect(facts.map((f) => f.label)).toEqual(['+2', '−1'])
  })

  it('sums MultiEdit edits', () => {
    const facts = toolFacts(
      use('MultiEdit', {
        edits: [
          { old_string: 'a', new_string: 'b' },
          { old_string: 'c', new_string: 'd\ne' }
        ]
      })
    )
    expect(facts.map((f) => f.label)).toEqual(['+3', '−2'])
  })

  it('counts Write content as additions', () => {
    expect(toolFacts(use('Write', { content: 'one\ntwo\n' })).map((f) => f.label)).toEqual(['+2'])
  })

  it('shows nothing for a failed edit', () => {
    expect(
      toolFacts(
        use('Edit', { old_string: 'a', new_string: 'b' }),
        result('nope', { isError: true })
      )
    ).toEqual([])
  })
})

describe('toolFacts — shell', () => {
  it('defers shell outcome, exit code, and raw stdout tails to ChatToolCard', () => {
    expect(
      toolFacts(
        use('Bash'),
        result('Exit code 2\nerror TS2304: Cannot find name', { isError: true })
      )
    ).toEqual([])
    expect(
      toolFacts(use('command_execution'), result('boom', { isError: true, exitCode: 127 }))
    ).toEqual([])
    expect(toolFacts(use('Bash'), result('building…\n\nFound 0 errors.\n'))).toEqual([])
    expect(
      toolFacts(
        use('Bash'),
        result('{"jobId":"dlg-1","model":"ollama:gemma4:latest","status":"started"}')
      )
    ).toEqual([])
    expect(toolFacts(use('Bash'))).toEqual([])
  })
})

describe('toolFacts — JSON results', () => {
  it('surfaces card title and a status the summary lacks as unboxed inline facts', () => {
    const facts = toolFacts(
      use('mcp__kleron__kleron_kanban_get_card', { taskId: 'x' }, 'Get card'),
      result(JSON.stringify({ taskId: 'x', title: 'Polish chat', status: 'in-progress' }))
    )
    expect(facts).toEqual([
      { kind: 'text', label: 'Polish chat', title: 'Polish chat' },
      { kind: 'text', label: 'in-progress' }
    ])
  })

  it('skips a status already in the summary', () => {
    const facts = toolFacts(
      use('mcp__kleron__kleron_kanban_move_card', {}, 'Move card → in-review'),
      result(JSON.stringify({ title: 'T', status: 'in-review' }))
    )
    expect(facts.map((f) => f.label)).toEqual(['T'])
  })

  it('counts array results', () => {
    expect(toolFacts(use('mcp__x__list'), result('[1,2,3]'))[0].label).toBe('3 items')
  })

  it('ignores truncated or non-JSON content', () => {
    expect(toolFacts(use('mcp__x__list'), result('[{"a":1},{"b":'))).toEqual([])
    expect(toolFacts(use('mcp__x__list'), result('plain text'))).toEqual([])
  })

  it('strips brand prefixes from model facts and skips JSON-looking titles', () => {
    const facts = toolFacts(
      use('mcp__kleron__kleron_delegate', {}, 'Delegate: inspect'),
      result(
        JSON.stringify({
          jobId: 'dlg-1',
          model: 'ollama:gemma4:latest',
          status: 'started',
          title: '{"raw":"json"}'
        })
      )
    )
    expect(facts).toEqual([
      { kind: 'text', label: 'started' },
      { kind: 'text', label: 'gemma4:latest' }
    ])
  })
})
