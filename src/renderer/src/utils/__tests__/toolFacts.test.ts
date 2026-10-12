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
  it('parses Claude exit codes from error content', () => {
    const [outcome, tail] = toolFacts(
      use('Bash'),
      result('Exit code 2\nerror TS2304: Cannot find name', { isError: true })
    )
    expect(outcome).toMatchObject({ label: 'exit 2', color: 'error' })
    expect(tail).toMatchObject({ kind: 'text', label: 'error TS2304: Cannot find name' })
  })

  it('prefers the structured Codex exit code', () => {
    const [outcome] = toolFacts(
      use('command_execution'),
      result('boom', { isError: true, exitCode: 127 })
    )
    expect(outcome.label).toBe('exit 127')
  })

  it('marks success with an icon-only badge and the last line', () => {
    const facts = toolFacts(use('Bash'), result('building…\n\nFound 0 errors.\n'))
    expect(facts[0]).toMatchObject({ label: '', color: 'success' })
    expect(facts[1].label).toBe('Found 0 errors.')
  })

  it('omits the last line when the content was truncated', () => {
    const facts = toolFacts(use('Bash'), result('partial output', { truncated: true }))
    expect(facts).toHaveLength(1)
  })

  it('shows nothing while running', () => {
    expect(toolFacts(use('Bash'))).toEqual([])
  })
})

describe('toolFacts — JSON results', () => {
  it('surfaces card title and a status the summary lacks', () => {
    const facts = toolFacts(
      use('mcp__kleron__kleron_kanban_get_card', { taskId: 'x' }, 'Get card'),
      result(JSON.stringify({ taskId: 'x', title: 'Polish chat', status: 'in-progress' }))
    )
    expect(facts).toEqual([
      { kind: 'badge', label: 'in-progress', color: 'neutral' },
      { kind: 'text', label: 'Polish chat', title: 'Polish chat' }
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
})
