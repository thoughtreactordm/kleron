import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'
import { buildEditSliceDiff } from '../../../shared/editSliceDiff'

// The parser module's only Electron-bound import is `broadcast` (used by the
// manager class, not AgentParser). Stub it so importing the module stays
// Electron-free ([[vitest-no-electron-stub]]).
vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { CursorStreamParser: AgentParser } = await import('../CursorStreamParser')

/** Drive an AgentParser with raw NDJSON frames and collect every StreamEvent. */
function run(frames: object[]): StreamEvent[] {
  const events: StreamEvent[] = []
  const parser = new AgentParser(
    'stream:conv1',
    'Cursor',
    (e: StreamEvent) => events.push(e),
    () => {},
    () => {}
  )
  parser.feed(frames.map((f) => JSON.stringify(f)).join('\n') + '\n')
  return events
}

// ---------------------------------------------------------------------------
// Captured verbatim from `cursor-agent -p --output-format stream-json`
// (cursor-agent editing / creating a file). Do not hand-edit — these are the
// real frame shapes the parser must handle.
// ---------------------------------------------------------------------------

const EDIT_STARTED = {
  type: 'tool_call',
  subtype: 'started',
  call_id: 'call-e5e5\nfc_cd40_0',
  tool_call: {
    editToolCall: {
      args: { path: '/tmp/cursor-probe/sample.txt', streamContent: 'line 2 CHANGED' }
    },
    hookAdditionalContexts: [],
    toolCallId: 'call-e5e5\nfc_cd40_0',
    startedAtMs: '1787338719787'
  }
}

const EDIT_COMPLETED = {
  type: 'tool_call',
  subtype: 'completed',
  call_id: 'call-e5e5\nfc_cd40_0',
  tool_call: {
    editToolCall: {
      args: { path: '/tmp/cursor-probe/sample.txt', streamContent: 'line 2 CHANGED' },
      result: {
        success: {
          path: '/tmp/cursor-probe/sample.txt',
          linesAdded: 1,
          linesRemoved: 1,
          diffString:
            '--- a//tmp/cursor-probe/sample.txt\n+++ b//tmp/cursor-probe/sample.txt\n@@ -1,3 +1,3 @@\n line one\n-line two\n+line 2 CHANGED\n line three',
          beforeFullFileContent: 'line one\nline two\nline three\n',
          afterFullFileContent: 'line one\nline 2 CHANGED\nline three\n',
          message: 'The file /tmp/cursor-probe/sample.txt has been updated.'
        }
      }
    },
    hookAdditionalContexts: [],
    toolCallId: 'call-e5e5\nfc_cd40_0',
    startedAtMs: '1787338719787',
    completedAtMs: '1787338719831'
  }
}

const CREATE_COMPLETED = {
  type: 'tool_call',
  subtype: 'completed',
  call_id: 'call-ad21\nfc_3e21_0',
  tool_call: {
    editToolCall: {
      args: { path: '/tmp/cursor-probe/greet.txt', streamContent: 'hello world\n' },
      result: {
        success: {
          path: '/tmp/cursor-probe/greet.txt',
          linesAdded: 1,
          linesRemoved: 0,
          diffString:
            '--- /dev/null\n+++ b//tmp/cursor-probe/greet.txt\n@@ -1,0 +1 @@\n+hello world',
          afterFullFileContent: 'hello world\n',
          message: 'Wrote contents to /tmp/cursor-probe/greet.txt'
        }
      }
    },
    hookAdditionalContexts: [],
    toolCallId: 'call-ad21\nfc_3e21_0',
    startedAtMs: '1787338805486',
    completedAtMs: '1787338805570'
  }
}

const READ_STARTED = {
  type: 'tool_call',
  subtype: 'started',
  call_id: 'call-read-0',
  tool_call: {
    readToolCall: { args: { path: '/tmp/cursor-probe/sample.txt' } },
    hookAdditionalContexts: [],
    toolCallId: 'call-read-0'
  }
}

const READ_COMPLETED = {
  type: 'tool_call',
  subtype: 'completed',
  call_id: 'call-read-0',
  tool_call: {
    readToolCall: {
      args: { path: '/tmp/cursor-probe/sample.txt' },
      result: { success: { content: 'line one\nline two\nline three\n' } }
    },
    hookAdditionalContexts: [],
    toolCallId: 'call-read-0'
  }
}

describe('AgentParser — Cursor file edits → inline diff slices (WS16-13)', () => {
  it('defers the edit off the started frame (no diff payload there) and emits it on completed', () => {
    const events = run([EDIT_STARTED, EDIT_COMPLETED])

    // The started frame carries only { path, streamContent } — nothing to diff.
    // Exactly one file-edit is emitted, from the completed frame.
    const edits = events.filter((e) => e.type === 'agent:file-edit')
    expect(edits).toHaveLength(1)
    // No orphan tool-result for the edit (it's replaced by the file-edit).
    expect(events.map((e) => e.type)).not.toContain('agent:tool-result')
  })

  it('maps an update onto a before/after payload that renders a real diff slice', () => {
    const events = run([EDIT_STARTED, EDIT_COMPLETED])
    const edit = events.find((e) => e.type === 'agent:file-edit')!
    const input = edit.toolInput as Record<string, unknown>

    expect(input.file_path).toBe('/tmp/cursor-probe/sample.txt')
    expect(input.before_content).toBe('line one\nline two\nline three\n')
    expect(input.content).toBe('line one\nline 2 CHANGED\nline three\n')

    const slice = buildEditSliceDiff(edit.toolName!, input)
    expect(slice).not.toBeNull()
    expect(slice!.additions).toBe(1)
    expect(slice!.deletions).toBe(1)
    expect(slice!.patch).toContain('-line two')
    expect(slice!.patch).toContain('+line 2 CHANGED')
  })

  it('renders a file create as an additions-only slice (no before snapshot)', () => {
    const events = run([CREATE_COMPLETED])
    const edit = events.find((e) => e.type === 'agent:file-edit')!
    const input = edit.toolInput as Record<string, unknown>

    expect(input.file_path).toBe('/tmp/cursor-probe/greet.txt')
    // New file → before_content key present but null so the snapshot branch runs.
    expect(input.before_content).toBeNull()

    const slice = buildEditSliceDiff(edit.toolName!, input)
    expect(slice).not.toBeNull()
    // Additions-only (no deletions) — additions count follows the existing
    // lineDiff('', content) behaviour Claude's Write path also uses (a trailing
    // newline yields a phantom empty final line, matching the app today).
    expect(slice!.additions).toBeGreaterThanOrEqual(1)
    expect(slice!.deletions).toBe(0)
    expect(slice!.patch).toContain('+hello world')
  })

  it('leaves non-edit tools (read) as an ordinary tool-use + tool-result pair', () => {
    const events = run([READ_STARTED, READ_COMPLETED])
    expect(events.map((e) => e.type)).toEqual(['agent:tool-use', 'agent:tool-result'])
    expect(events.find((e) => e.type === 'agent:tool-use')?.toolName).toBe('Read')
  })
})

// Shapes from a gated Familiar run on Cursor 2026.10.22 (WS31-82).
const completed = (key: string, result: object): object => ({
  type: 'tool_call',
  subtype: 'completed',
  call_id: `call-${key}`,
  tool_call: { [key]: { args: {}, result }, toolCallId: `call-${key}` }
})

describe('AgentParser — Cursor tool results in a gated run (WS31-82)', () => {
  it("marks a hook's deny and a failure as errors, and names the tool", () => {
    const results = run([
      completed('shellToolCall', { rejected: { command: 'git push', reason: 'Hook denied' } }),
      completed('mcpToolCall', { permissionDenied: { error: 'blocked by a hook' } }),
      completed('getMcpToolsToolCall', { error: 'namespace "kleron" not found' }),
      completed('shellToolCall', { success: { command: 'echo ALIVE', exitCode: 0 } })
    ]).filter((e) => e.type === 'agent:tool-result')
    expect(results.map((e) => [e.toolName, e.isError])).toEqual([
      ['shell', true],
      ['mcp_tool', true],
      ['getMcpTools', true],
      ['shell', false]
    ])
  })

  it('ends a turn whose process exited before its result (an interrupt)', () => {
    const events: StreamEvent[] = []
    const parser = new AgentParser(
      'stream:conv1',
      'Cursor',
      (e: StreamEvent) => events.push(e),
      () => {},
      () => {},
      'stream-session'
    )
    const init = { type: 'system', subtype: 'init', session_id: 's1', model: 'Composer' }
    parser.feed(JSON.stringify(init) + '\n')
    parser.completeStaleTurn()
    parser.completeStaleTurn()
    expect(events.filter((e) => e.type === 'turn:end').map((e) => e.message)).toEqual([
      'Turn finished (process exit)'
    ])
    // A turn that got its result is already over.
    events.length = 0
    parser.feed(JSON.stringify(init) + '\n')
    parser.feed(JSON.stringify({ type: 'result', subtype: 'success', duration_ms: 10 }) + '\n')
    parser.completeStaleTurn()
    expect(events.filter((e) => e.type === 'turn:end')).toHaveLength(1)
  })
})
