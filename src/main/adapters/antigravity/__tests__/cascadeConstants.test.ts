// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  isCascadeTurnTerminal,
  isTerminalStepStatus,
  TERMINAL_STATUSES
} from '../AntigravityCascadeProtocol'
import type { CascadeStep } from '../AntigravityCascadeClient'
import {
  CASCADE_FILE_EDIT_TOOLS,
  CASCADE_PATH_ARG_KEYS,
  CASCADE_WRITE_TOOLS,
  cascadePathArgs,
  cascadeWritePaths
} from '../cascadeEditSnapshots'

describe('isTerminalStepStatus', () => {
  it('is false for undefined', () => {
    expect(isTerminalStepStatus(undefined)).toBe(false)
  })

  it('is false for QUEUED, RUNNING, PENDING, GENERATING, WAITING', () => {
    const nonTerminalStatuses = [
      'QUEUED',
      'RUNNING',
      'PENDING',
      'GENERATING',
      'WAITING',
      'CORTEX_STEP_STATUS_QUEUED',
      'CORTEX_STEP_STATUS_RUNNING',
      'CORTEX_STEP_STATUS_PENDING',
      'CORTEX_STEP_STATUS_GENERATING',
      'CORTEX_STEP_STATUS_WAITING'
    ]
    for (const status of nonTerminalStatuses) {
      expect(isTerminalStepStatus(status)).toBe(false)
    }
  })

  it('is true for each status in the terminal set', () => {
    expect(TERMINAL_STATUSES.size).toBeGreaterThan(0)
    for (const status of TERMINAL_STATUSES) {
      expect(isTerminalStepStatus(status)).toBe(true)
    }
  })
})

describe('cascadeWritePaths', () => {
  it('returns the path for each of the 7 write tools', () => {
    expect(CASCADE_WRITE_TOOLS.size).toBe(7)
    const expectedTools = [
      'write_to_file',
      'replace_file_content',
      'multi_replace_file_content',
      'edit_file',
      'delete_file',
      'move_file',
      'rename_file'
    ]
    for (const tool of expectedTools) {
      expect(CASCADE_WRITE_TOOLS.has(tool)).toBe(true)
      expect(cascadeWritePaths(tool, { FilePath: '/test/example.ts' })).toEqual([
        '/test/example.ts'
      ])
    }
  })

  it('reads TargetFile', () => {
    expect(cascadeWritePaths('write_to_file', { TargetFile: '/path/to/target.ts' })).toEqual([
      '/path/to/target.ts'
    ])
    expect(cascadeWritePaths('replace_file_content', { TargetFile: '/path/to/target.ts' })).toEqual(
      ['/path/to/target.ts']
    )
  })

  it('returns [] for view_file', () => {
    expect(cascadeWritePaths('view_file', { AbsolutePath: '/path/to/view.ts' })).toEqual([])
    expect(cascadeWritePaths('view_file', { TargetFile: '/path/to/view.ts' })).toEqual([])
  })

  it('recognizes all keys in CASCADE_PATH_ARG_KEYS', () => {
    const expectedKeys = [
      'TargetFile',
      'AbsolutePath',
      'FilePath',
      'file_path',
      'File',
      'Path',
      'path',
      'TargetPath',
      'SourcePath',
      'DestinationPath'
    ]
    for (const key of expectedKeys) {
      expect(CASCADE_PATH_ARG_KEYS.has(key)).toBe(true)
    }
  })

  it('returns all matching string path arguments for multi-path tools', () => {
    expect(
      cascadeWritePaths('move_file', {
        SourcePath: '/src/old.ts',
        DestinationPath: '/src/new.ts'
      })
    ).toEqual(['/src/old.ts', '/src/new.ts'])
  })

  it('returns [] for empty or undefined args or non-write tools', () => {
    expect(cascadeWritePaths('write_to_file')).toEqual([])
    expect(cascadeWritePaths('write_to_file', {})).toEqual([])
    expect(cascadeWritePaths('run_command', { command: 'echo 1' })).toEqual([])
  })
})

describe('cascadePathArgs and CASCADE_FILE_EDIT_TOOLS', () => {
  it('reads a path from any tool, so view_file cards keep their summary', () => {
    expect(cascadePathArgs({ AbsolutePath: '/path/to/view.ts' })).toEqual(['/path/to/view.ts'])
  })

  it('renders only content-changing tools as file-edit cards', () => {
    for (const tool of [
      'write_to_file',
      'replace_file_content',
      'multi_replace_file_content',
      'edit_file'
    ]) {
      expect(CASCADE_FILE_EDIT_TOOLS.has(tool)).toBe(true)
    }
    for (const tool of ['delete_file', 'move_file', 'rename_file', 'view_file']) {
      expect(CASCADE_FILE_EDIT_TOOLS.has(tool)).toBe(false)
    }
  })
})

describe('isCascadeTurnTerminal on a failed planner step', () => {
  const planner = (status: string, plannerResponse: Record<string, unknown>): CascadeStep =>
    ({ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status, plannerResponse }) as CascadeStep

  it('ends the turn when the step failed, even with tool calls or a token cap on it', () => {
    const toolCalls = [{ id: 'c1', name: 'run_command' }]
    expect(isCascadeTurnTerminal(planner('CORTEX_STEP_STATUS_ERROR', { toolCalls }))).toBe(true)
    expect(
      isCascadeTurnTerminal(
        planner('CORTEX_STEP_STATUS_ERROR', { stopReason: 'STOP_REASON_MAX_TOKENS' })
      )
    ).toBe(true)
  })

  it('does not end the turn on a step that is still generating or that announced tool calls', () => {
    const toolCalls = [{ id: 'c1', name: 'run_command' }]
    expect(isCascadeTurnTerminal(planner('CORTEX_STEP_STATUS_GENERATING', { toolCalls }))).toBe(
      false
    )
    expect(isCascadeTurnTerminal(planner('CORTEX_STEP_STATUS_DONE', { toolCalls }))).toBe(false)
  })
})
