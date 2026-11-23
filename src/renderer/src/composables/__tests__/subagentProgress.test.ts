import { describe, expect, it } from 'vitest'
import { subagentProgress } from '../useSubagentSpecs'
import type { SubagentStep } from '@shared/streamEvents'

function makeToolUse(
  toolName: string,
  toolInput?: unknown,
  callId?: string,
  timestamp = 1000
): SubagentStep {
  return {
    kind: 'tool-use',
    timestamp,
    toolName,
    toolInput,
    callId
  }
}

function makeToolResult(
  callId: string,
  isError = false,
  text = '',
  timestamp = 2000
): SubagentStep {
  return {
    kind: 'tool-result',
    timestamp,
    callId,
    isError,
    text
  }
}

describe('subagentProgress', () => {
  it('returns empty writtenFiles and no lastTool when there are no steps', () => {
    expect(subagentProgress([])).toEqual({ writtenFiles: [] })
    expect(subagentProgress()).toEqual({ writtenFiles: [] })
  })

  it('tracks last tool with and without a target', () => {
    const withoutTarget: SubagentStep[] = [makeToolUse('Bash', { command: 'npm test' })]
    expect(subagentProgress(withoutTarget)).toEqual({
      lastTool: { name: 'Bash' },
      writtenFiles: []
    })

    const withTarget: SubagentStep[] = [
      makeToolUse('Bash', { command: 'ls' }),
      makeToolUse('read_file', { path: 'src/main.ts' })
    ]
    expect(subagentProgress(withTarget)).toEqual({
      lastTool: { name: 'read_file', target: 'src/main.ts' },
      writtenFiles: []
    })
  })

  it('collects writes across brands in first-write order', () => {
    const steps: SubagentStep[] = [
      makeToolUse('write_file', { path: 'src/a.ts' }),
      makeToolUse('Write', { file_path: 'src/b.ts' }),
      makeToolUse('file_change', { path: 'src/c.ts' }),
      makeToolUse('replace_file_content', { TargetFile: 'src/d.ts' })
    ]
    const result = subagentProgress(steps)
    expect(result.lastTool).toEqual({
      name: 'replace_file_content',
      target: 'src/d.ts'
    })
    expect(result.writtenFiles).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'])
  })

  it('does not treat reads as writes', () => {
    const steps: SubagentStep[] = [
      makeToolUse('read_file', { path: 'src/a.ts' }),
      makeToolUse('Read', { file_path: 'src/b.ts' }),
      makeToolUse('view_file', { path: 'src/c.ts' }),
      makeToolUse('grep', { path: 'src/d.ts' }),
      makeToolUse('bash', { command: 'cat src/e.ts' })
    ]
    const result = subagentProgress(steps)
    expect(result.writtenFiles).toEqual([])
    expect(result.lastTool).toEqual({
      name: 'bash'
    })
  })

  it('leaves out a failed write', () => {
    const steps: SubagentStep[] = [
      makeToolUse('write_file', { path: 'src/failed.ts' }, 'call-1'),
      makeToolResult('call-1', true, 'permission denied'),
      makeToolUse('write_file', { path: 'src/success.ts' }, 'call-2'),
      makeToolResult('call-2', false, 'ok'),
      makeToolUse('Write', { file_path: 'src/in-progress.ts' }, 'call-3')
    ]
    const result = subagentProgress(steps)
    expect(result.writtenFiles).toEqual(['src/success.ts', 'src/in-progress.ts'])
  })

  it('lists the same file written twice only once', () => {
    const steps: SubagentStep[] = [
      makeToolUse('write_file', { path: 'src/duplicate.ts' }, 'call-1'),
      makeToolResult('call-1', false),
      makeToolUse('edit_file', { path: 'src/other.ts' }, 'call-2'),
      makeToolResult('call-2', false),
      makeToolUse('replace_file_content', { TargetFile: 'src/duplicate.ts' }, 'call-3')
    ]
    const result = subagentProgress(steps)
    expect(result.writtenFiles).toEqual(['src/duplicate.ts', 'src/other.ts'])
  })
})
