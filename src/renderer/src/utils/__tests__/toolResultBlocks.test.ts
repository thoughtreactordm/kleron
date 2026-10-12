import { describe, expect, it } from 'vitest'
import { parseToolResult } from '../toolResultBlocks'

const bash = { toolName: 'Bash' }

describe('parseToolResult', () => {
  it('parses whole-body JSON', () => {
    expect(parseToolResult('{"taskId":"x","title":"T"}', { toolName: 'mcp__k__get' })).toEqual([
      { kind: 'json', value: { taskId: 'x', title: 'T' } }
    ])
  })

  it('highlights clipped JSON as code instead of failing over to text', () => {
    const [block] = parseToolResult('[{"a":1},{"b":', { toolName: 'x', truncated: true })
    expect(block).toMatchObject({ kind: 'code', language: 'json' })
  })

  it('treats unparseable JSON as clipped even without the flag (pre-flag history)', () => {
    const [block] = parseToolResult('{"workspace":"kleron","folders":[{"pa', { toolName: 'x' })
    expect(block).toMatchObject({ kind: 'code', language: 'json' })
  })

  it('leaves bracketed prose as text', () => {
    const [block] = parseToolResult('[warn] something happened', { toolName: 'x' })
    expect(block.kind).toBe('text')
  })

  it('lifts a <structured-data> wrapper into a labelled JSON block', () => {
    const blocks = parseToolResult('<structured-data>\n{"count":3}\n</structured-data>', bash)
    expect(blocks).toEqual([{ kind: 'json', value: { count: 3 }, label: 'Structured data' }])
  })

  it('splits a leading system-reminder from a numbered Read body', () => {
    const content =
      '<system-reminder>This memory is 40 days old.</system-reminder>\n' +
      '1\t---\n2\tname: thing\n3\t---'
    const blocks = parseToolResult(content, {
      toolName: 'Read',
      toolInput: { file_path: 'notes/thing.md' }
    })
    expect(blocks).toEqual([
      { kind: 'note', label: 'System reminder', text: 'This memory is 40 days old.' },
      { kind: 'code', code: '---\nname: thing\n---', language: 'markdown', firstLine: 1 }
    ])
  })

  it('keeps the start line of an offset Read', () => {
    const [block] = parseToolResult('   120\tconst a = 1\n   121\t\n   122\tconst b = 2', {
      toolName: 'Read',
      toolInput: { file_path: 'src/a.ts' }
    })
    expect(block).toMatchObject({ kind: 'code', firstLine: 120, language: 'typescript' })
    expect((block as { code: string }).code).toBe('const a = 1\n\nconst b = 2')
  })

  it('falls back to the bare extension for languages outside the small map', () => {
    const [block] = parseToolResult('1\tkey: value', {
      toolName: 'Read',
      toolInput: { file_path: 'config.yaml' }
    })
    expect(block).toMatchObject({ kind: 'code', language: 'yaml' })
  })

  it('parses persisted-output stubs with their preview', () => {
    const content =
      '<persisted-output>\nOutput too large (98.4KB). Full output saved to: /tmp/out/b1.txt\n\n' +
      'Preview (first 2KB):\ncommit 4b4ff233\nAuthor: Someone\n</persisted-output>'
    const [block] = parseToolResult(content, bash)
    expect(block).toMatchObject({ kind: 'persisted', size: '98.4KB', path: '/tmp/out/b1.txt' })
    expect((block as { preview: unknown[] }).preview).toEqual([
      { kind: 'text', text: 'commit 4b4ff233\nAuthor: Someone' }
    ])
  })

  it('maps the plain-text oversized-result error to a persisted block', () => {
    const content =
      'Error: result (157,234 characters) exceeds maximum allowed tokens. Output has been saved to ' +
      '/home/u/.claude/projects/p/tool-results/mcp-kleron-get_board-1.txt.\n' +
      'Use offset and limit parameters to read specific portions of the file.'
    expect(parseToolResult(content, bash)).toEqual([
      {
        kind: 'persisted',
        size: '157,234 characters',
        path: '/home/u/.claude/projects/p/tool-results/mcp-kleron-get_board-1.txt',
        preview: []
      }
    ])
  })

  it('unwraps tool_use_error as error text', () => {
    expect(parseToolResult('<tool_use_error>File does not exist.</tool_use_error>', bash)).toEqual([
      { kind: 'text', text: 'File does not exist.', error: true }
    ])
  })

  it('does not treat plain HTML/Vue tags as sections', () => {
    const content = '<template>\n  <div />\n</template>'
    expect(parseToolResult(content, bash)).toEqual([{ kind: 'text', text: content }])
  })

  it('strips ANSI from terminal output', () => {
    expect(parseToolResult('\u001b[32mok\u001b[0m done', bash)).toEqual([
      { kind: 'text', text: 'ok done' }
    ])
  })
})
