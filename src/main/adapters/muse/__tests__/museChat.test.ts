import { mkdtempSync } from 'fs'
import { homedir, tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import type { ToolCallUpdate } from '@agentclientprotocol/sdk'
import {
  museConfigFor,
  MUSE_CHAT_PROFILE,
  MUSE_EVENT_DIALECT,
  MUSE_PERMISSION_DIALECT,
  resolveMuseCwd
} from '../museChat'
import type { AcpConfig } from '../../acp/chatProfile'
import {
  createAcpEventState,
  normalizeAcpUpdate,
  settleAcpTurn,
  type AcpEvent,
  type AcpEventContext,
  type AcpToolCall,
  type AcpUpdate
} from '../../acp/events'
import {
  wireBranchMeta,
  wireContentText,
  wireShellEnvelope,
  wireToolCall,
  wireToolCallUpdate,
  wireWorkflowMeta
} from './wireShapes'

function config(overrides: { model?: string[]; mode?: string[] } = {}): AcpConfig {
  return {
    values: new Map(),
    choices: new Map<string, string[]>([
      ['model', overrides.model ?? ['muse-ember-1.1', 'muse-wonder-1.0']],
      ['mode', overrides.mode ?? ['allowAll', 'promptUnmatched', 'onRequest', 'denyUnmatched']]
    ]),
    baseMode: undefined,
    models: undefined,
    currentModel: undefined
  }
}

function toolCall(overrides: Partial<AcpToolCall> = {}): AcpToolCall {
  return {
    callId: 'call-1',
    content: [],
    locations: [],
    announced: false,
    settled: false,
    ...overrides
  }
}

function update(name: unknown, rawInput?: unknown): ToolCallUpdate {
  return {
    sessionUpdate: 'tool_call',
    toolCallId: 'call-1',
    title: 'title',
    status: 'in_progress',
    ...(name !== undefined ? { name } : {}),
    ...(rawInput !== undefined ? { rawInput } : {})
  } as unknown as ToolCallUpdate
}

describe('museConfigFor', () => {
  it('maps Default to onRequest and Auto to allowAll', () => {
    expect(
      museConfigFor({ mode: 'default', model: undefined, effort: undefined }, config())
    ).toEqual([['mode', 'onRequest']])
    expect(museConfigFor({ mode: 'auto', model: undefined, effort: undefined }, config())).toEqual([
      ['mode', 'allowAll']
    ])
  })

  it('keeps Plan on onRequest (plan is Kleron-emulated, not a Muse mode)', () => {
    expect(museConfigFor({ mode: 'plan', model: undefined, effort: undefined }, config())).toEqual([
      ['mode', 'onRequest']
    ])
  })

  it('sends the model only when the session offers it', () => {
    expect(
      museConfigFor({ mode: 'default', model: 'muse-wonder-1.0', effort: undefined }, config())
    ).toEqual([
      ['model', 'muse-wonder-1.0'],
      ['mode', 'onRequest']
    ])
    expect(
      museConfigFor({ mode: 'default', model: 'muse-gone-9.9', effort: undefined }, config())
    ).toEqual([['mode', 'onRequest']])
  })

  // acceptEdits must never reach allowAll for Muse (allowAll is a blanket approval mode; no
  // edits-scoped mode is proven). Only bypassPermissions, with auto-permission allowed, maps to
  // auto.
  it('maps composer modes safely: acceptEdits prompts, bypassPermissions may auto-approve', () => {
    const modeFor = MUSE_CHAT_PROFILE.modeFor
    expect(modeFor).toBeDefined()
    const call = modeFor!
    expect(call('plan', true)).toBe('plan')
    expect(call('plan', false)).toBe('plan')
    expect(call('default', true)).toBe('default')
    expect(call('default', false)).toBe('default')
    expect(call('acceptEdits', true)).toBe('default')
    expect(call('acceptEdits', false)).toBe('default')
    expect(call('bypassPermissions', true)).toBe('auto')
    expect(call('bypassPermissions', false)).toBe('default')
    // End to end through museModeFor: acceptEdits lands on onRequest.
    expect(
      museConfigFor(
        { mode: call('acceptEdits', true), model: undefined, effort: undefined },
        config()
      )
    ).toEqual([['mode', 'onRequest']])
    expect(
      museConfigFor(
        { mode: call('bypassPermissions', true), model: undefined, effort: undefined },
        config()
      )
    ).toEqual([['mode', 'allowAll']])
  })

  it('sends nothing a session does not advertise', () => {
    const bare = config({ model: [], mode: [] })
    expect(
      museConfigFor({ mode: 'auto', model: 'muse-ember-1.1', effort: undefined }, bare)
    ).toEqual([])
  })
})

describe('muse dialect patchToolCall', () => {
  it('maps Muse tool names onto canonical names and keeps the description as summary', () => {
    const call = toolCall()
    MUSE_PERMISSION_DIALECT.patchToolCall?.(
      call,
      update('powershell', { command: 'Get-ChildItem', description: 'List root directory names' }),
      { cwd: '.', dialect: MUSE_PERMISSION_DIALECT }
    )
    expect(call.rawName).toBe('powershell')
    expect(call.canonicalName).toBe('Bash')
    expect(call.summary).toBe('List root directory names')

    const read = toolCall({ callId: 'call-2' })
    MUSE_PERMISSION_DIALECT.patchToolCall?.(read, update('read_file', { path: 'a.ts' }), {
      cwd: '.',
      dialect: MUSE_PERMISSION_DIALECT
    })
    expect(read.canonicalName).toBe('Read')
  })

  it('splits an mcp__ server/tool name onto the call', () => {
    const call = toolCall()
    MUSE_PERMISSION_DIALECT.patchToolCall?.(call, update('mcp__kleron__kleron_wiki_read'), {
      cwd: '.',
      dialect: MUSE_PERMISSION_DIALECT
    })
    expect(call.serverName).toBe('kleron')
    expect(call.mcpTool).toBe('kleron_wiki_read')
    expect(call.canonicalName).toBeUndefined()
  })

  it('keeps the merged name when a follow-up patch omits it', () => {
    const call = toolCall({ rawName: 'edit_file', canonicalName: 'Edit' })
    MUSE_PERMISSION_DIALECT.patchToolCall?.(call, update(undefined, { path: 'b.ts' }), {
      cwd: '.',
      dialect: MUSE_PERMISSION_DIALECT
    })
    expect(call.rawName).toBe('edit_file')
    expect(call.canonicalName).toBe('Edit')
  })
})

describe('muse permission dialect', () => {
  it('reads the shell command from a powershell call (kind other)', () => {
    const call = toolCall({
      rawName: 'powershell',
      kind: 'other',
      rawInput: { command: 'Get-ChildItem -Name', description: 'List files' }
    })
    expect(MUSE_PERMISSION_DIALECT.permissionMeta({} as never, call)).toEqual({
      command: 'Get-ChildItem -Name',
      consent: { capability: 'shell' }
    })
  })

  it('names MCP calls by server so Kleron can recognize its own', () => {
    const call = toolCall({
      rawName: 'mcp__kleron__kleron_task_list',
      serverName: 'kleron',
      mcpTool: 'kleron_task_list'
    })
    const meta = MUSE_PERMISSION_DIALECT.permissionMeta({} as never, call)
    expect(meta).toEqual({
      consent: { capability: 'mcp' },
      mcpTool: { identity: { serverName: 'kleron', toolName: 'kleron_task_list' } }
    })
    expect(MUSE_PERMISSION_DIALECT.isOwnMcpCall(call, meta, 'kleron')).toBe(true)
    expect(MUSE_PERMISSION_DIALECT.isOwnMcpCall(call, meta, 'other-server')).toBe(false)
  })

  it('returns no shell meta without a command', () => {
    const call = toolCall({ rawName: 'powershell', kind: 'other', rawInput: { description: 'x' } })
    expect(MUSE_PERMISSION_DIALECT.permissionMeta({} as never, call)).toBeUndefined()
  })

  // Interop: Muse names its shell tool after the host shell. Windows was
  // recorded (`powershell`); POSIX shells (`bash`/`sh`) take the same path
  // so their commands still gate on the exact command string.
  it('reads the shell command from bash/sh calls (POSIX host shells)', () => {
    for (const rawName of ['bash', 'sh']) {
      const call = toolCall({
        rawName,
        kind: 'other',
        rawInput: { command: 'ls -la', description: 'List files' }
      })
      expect(MUSE_PERMISSION_DIALECT.permissionMeta({} as never, call)).toEqual({
        command: 'ls -la',
        consent: { capability: 'shell' }
      })
      const patched = toolCall()
      MUSE_EVENT_DIALECT.patchToolCall?.(patched, update(rawName), {
        cwd: '.',
        dialect: MUSE_EVENT_DIALECT
      })
      expect(patched.canonicalName).toBe('Bash')
    }
  })

  it('does not treat a read tool as shell on any platform', () => {
    const call = toolCall({
      rawName: 'read_file',
      kind: 'other',
      rawInput: { command: 'ls -la' }
    })
    expect(MUSE_PERMISSION_DIALECT.permissionMeta({} as never, call)).toBeUndefined()
  })
})

// Muse sends shell as kind `other` with a JSON-envelope `rawOutput` string;
// the dialect normalizes it onto the shared `execute` path.
describe('muse shell kind normalization', () => {
  const ctx: AcpEventContext = { cwd: '/ws', dialect: MUSE_EVENT_DIALECT }
  const asUpdate = (u: Record<string, unknown>): AcpUpdate => u as unknown as AcpUpdate
  const shellCall = wireToolCall({
    toolCallId: 'sh-1',
    name: 'powershell',
    kind: 'other',
    status: 'in_progress',
    title: 'Run powershell',
    rawInput: { command: 'Get-Date', description: 'Show the date' }
  })

  it('renders a powershell call (kind other) as a shell card', () => {
    const state = createAcpEventState()
    const events = normalizeAcpUpdate(asUpdate(shellCall), state, ctx)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: 'agent:shell-cmd',
      toolName: 'Bash',
      toolInput: { command: 'Get-Date', description: 'Show the date' }
    })
    expect(state.tools.get('sh-1')?.kind).toBe('execute')
  })

  // Envelope variants are table-driven: one announce and one update per row.
  interface ShellCase {
    name: string
    announce?: Record<string, unknown>
    update: Record<string, unknown>
    length?: number
    result?: { content?: string; exitCode?: number; isError?: boolean }
    contentNotContains?: string
    settled?: boolean
  }
  const shellUpdate = (fields: Record<string, unknown>): Record<string, unknown> =>
    wireToolCallUpdate({ toolCallId: 'sh-1', name: 'powershell', ...fields })
  const shellCases: ShellCase[] = [
    {
      name: 'surfaces the envelope output and exit code without echoing the command',
      update: shellUpdate({
        status: 'completed',
        content: wireContentText('```powershell\nGet-Date\n```\nTue Dec 16'),
        rawOutput: wireShellEnvelope({
          chunkId: 'c1',
          command: 'Get-Date',
          exitCode: 0,
          output: 'Tue Dec 16'
        })
      }),
      result: { content: 'Tue Dec 16', exitCode: 0, isError: false },
      contentNotContains: 'Get-Date'
    },
    {
      // Live Linux capture (Muse 1.5.0 in Docker, 2026-12-16): `bash` arrives
      // already kind `execute`, same JSON envelope shape as powershell's.
      name: 'surfaces a bash envelope output and exit code on Linux',
      announce: wireToolCall({
        toolCallId: 'lx-1',
        name: 'bash',
        kind: 'execute',
        status: 'in_progress',
        title: 'Print linux-shell-ok',
        rawInput: { command: 'printf linux-shell-ok', description: 'Print linux-shell-ok' }
      }),
      update: wireToolCallUpdate({
        toolCallId: 'lx-1',
        status: 'completed',
        rawOutput: wireShellEnvelope({
          chunkId: 'exec-1-1',
          command: 'printf linux-shell-ok',
          description: 'Print linux-shell-ok',
          exitCode: 0,
          terminalStatus: 'completed',
          output: 'linux-shell-ok'
        })
      }),
      result: { content: 'linux-shell-ok', exitCode: 0, isError: false }
    },
    {
      name: 'does not settle on an in-progress plain-output update',
      update: shellUpdate({ status: 'in_progress', rawOutput: 'Tue Dec 16' }),
      length: 0,
      settled: false
    },
    {
      name: 'marks a non-zero envelope exit code as an error',
      update: shellUpdate({
        status: 'completed',
        rawOutput: wireShellEnvelope({
          chunkId: 'c2',
          command: 'Get-Date',
          exitCode: 7,
          output: 'boom'
        })
      }),
      result: { content: 'boom', exitCode: 7, isError: true }
    },
    {
      name: 'strips the echoed command when the envelope has no output',
      update: shellUpdate({
        status: 'completed',
        content: wireContentText('```powershell\nGet-Date\n```\nTue Dec 16'),
        rawOutput: wireShellEnvelope({ chunkId: 'c3', command: 'Get-Date', exitCode: 7 })
      }),
      result: { content: 'Tue Dec 16', exitCode: 7, isError: true }
    },
    {
      name: 'surfaces a numeric-string envelope exit code as an error',
      update: shellUpdate({
        status: 'completed',
        rawOutput: wireShellEnvelope({
          chunkId: 'c4',
          command: 'Get-Date',
          exitCode: '7',
          output: 'boom'
        })
      }),
      result: { content: 'boom', exitCode: 7, isError: true }
    },
    {
      name: 'keeps envelope output that itself opens with the command fence',
      update: shellUpdate({
        status: 'completed',
        rawOutput: wireShellEnvelope({
          chunkId: 'c5',
          command: 'Get-Date',
          exitCode: 0,
          output: '```powershell\nGet-Date\n```\nreal-out'
        })
      }),
      result: { content: '```powershell\nGet-Date\n```\nreal-out' }
    },
    // Echo-strip variants (padded command announce): content-only updates.
    ...[
      '```powershell\nGet-Date\n```\nTue',
      '\n```powershell\nGet-Date\n```\nTue',
      '~~~powershell\nGet-Date\n~~~\nTue'
    ].map((text, i) => ({
      name: `strips echo variant ${i + 1} (padded command, leading blank, tilde fence)`,
      announce: { ...shellCall, rawInput: { command: 'Get-Date  ', description: 'Show the date' } },
      update: shellUpdate({ status: 'completed', content: wireContentText(text) }),
      result: { content: 'Tue' }
    }))
  ]
  for (const c of shellCases) {
    it(c.name, () => {
      const state = createAcpEventState()
      normalizeAcpUpdate(asUpdate(c.announce ?? shellCall), state, ctx)
      const events = normalizeAcpUpdate(asUpdate(c.update), state, ctx)
      expect(events).toHaveLength(c.length ?? 1)
      if (c.result) expect(events[0]).toMatchObject({ type: 'agent:tool-result', ...c.result })
      if (c.contentNotContains) expect(events[0]?.content).not.toContain(c.contentNotContains)
      if (c.settled === true)
        expect(state.tools.get(String(c.update.toolCallId))?.settled).toBe(true)
      if (c.settled === false)
        expect(state.tools.get(String(c.update.toolCallId))?.settled).toBeFalsy()
    })
  }

  it('still gates shell consent on the exact command after normalization', () => {
    const call = toolCall({ rawInput: { command: 'Get-Date', description: 'Show the date' } })
    MUSE_PERMISSION_DIALECT.patchToolCall?.(
      call,
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'call-1',
        kind: 'other',
        name: 'powershell',
        rawInput: { command: 'Get-Date', description: 'Show the date' }
      } as unknown as ToolCallUpdate,
      { cwd: '.', dialect: MUSE_PERMISSION_DIALECT }
    )
    expect(call.kind).toBe('execute')
    expect(MUSE_PERMISSION_DIALECT.permissionMeta({} as never, call)).toEqual({
      command: 'Get-Date',
      consent: { capability: 'shell' }
    })
  })

  it('leaves read_file rendering unchanged (no execute promotion)', () => {
    const state = createAcpEventState()
    const events = normalizeAcpUpdate(
      asUpdate(
        wireToolCall({
          toolCallId: 'rd-1',
          name: 'read_file',
          kind: 'other',
          status: 'in_progress',
          title: 'Run read_file',
          rawInput: { path: 'a.ts' }
        })
      ),
      state,
      ctx
    )
    expect(state.tools.get('rd-1')?.kind).toBe('other')
    expect(events[0]?.type).toBe('agent:tool-use')
    expect(events[0]?.toolName).toBe('Read')
  })
})

// Muse 1.5.0 live capture: a workflow launch is two calls. The workflow call completes in-turn;
// the nameless run call (title Workflow <name>) settles only when the run ends. Turn-end settling
// must not error-close it.
describe('muse background tool calls at turn end', () => {
  const ctx: AcpEventContext = { cwd: '/ws', dialect: MUSE_EVENT_DIALECT }
  const asUpdate = (u: Record<string, unknown>): AcpUpdate => u as unknown as AcpUpdate
  const workflowCall = wireToolCall({
    toolCallId: 'wf-1',
    name: 'workflow',
    kind: 'other',
    status: 'in_progress',
    title: 'Run workflow',
    rawInput: { script: 'export default async function workflow() { return 1 }' }
  })

  it('does not error-close a workflow call the launching turn left unsettled', () => {
    const state = createAcpEventState()
    const announced = normalizeAcpUpdate(asUpdate(workflowCall), state, ctx)
    expect(announced).toHaveLength(1)
    expect(announced[0]?.toolName).toBe('workflow')
    // Preserved across turns: no result at all at turn end, so the card stays pending and the call
    // survives for its late terminal.
    expect(settleAcpTurn(state, ctx)).toEqual([])
    expect(state.tools.get('wf-1')?.settled).toBe(false)
    const late = normalizeAcpUpdate(
      asUpdate(
        wireToolCallUpdate({
          toolCallId: 'wf-1',
          name: 'workflow',
          status: 'completed',
          rawOutput: 'workflow result: 1'
        })
      ),
      state,
      ctx
    )
    expect(late).toHaveLength(1)
    expect(late[0]).toMatchObject({
      type: 'agent:tool-result',
      callId: 'wf-1',
      content: 'workflow result: 1',
      isError: false
    })
  })

  it('still error-closes a normal call the turn left unsettled', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(
      asUpdate(
        wireToolCall({
          toolCallId: 'sh-9',
          name: 'powershell',
          kind: 'other',
          status: 'in_progress',
          title: 'Run powershell',
          rawInput: { command: 'Get-Date', description: 'Show the date' }
        })
      ),
      state,
      ctx
    )
    const settled = settleAcpTurn(state, ctx)
    expect(settled).toHaveLength(1)
    expect(settled[0]).toMatchObject({ callId: 'sh-9', isError: true })
    expect(settled[0]?.content).toContain('Muse ended the turn before this tool call finished.')
  })

  it('settles a workflow call from its terminal update when one arrives in-turn', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(asUpdate(workflowCall), state, ctx)
    const events = normalizeAcpUpdate(
      asUpdate(
        wireToolCallUpdate({
          toolCallId: 'wf-1',
          name: 'workflow',
          status: 'completed',
          rawOutput: 'workflow result: 1'
        })
      ),
      state,
      ctx
    )
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: 'agent:tool-result',
      content: 'workflow result: 1',
      isError: false
    })
    expect(settleAcpTurn(state, ctx)).toEqual([])
  })

  it('does not error-close the workflow-run call a turn leaves unsettled (live shape)', () => {
    const state = createAcpEventState()
    // The workflow tool call completes in-turn with the launched result.
    normalizeAcpUpdate(asUpdate(workflowCall), state, ctx)
    normalizeAcpUpdate(
      asUpdate(
        wireToolCallUpdate({
          toolCallId: 'wf-1',
          status: 'completed',
          rawOutput: JSON.stringify({ status: 'launched', entryId: 'trivial-return-one' })
        })
      ),
      state,
      ctx
    )
    // The run announcement: no name, title "Workflow <name>", workflow _meta.
    const announced = normalizeAcpUpdate(
      asUpdate(
        wireToolCall({
          toolCallId: 'run-1',
          kind: 'other',
          status: 'in_progress',
          title: 'Workflow trivial-return-one',
          content: wireContentText('Workflow: trivial-return-one'),
          _meta: wireWorkflowMeta()
        })
      ),
      state,
      ctx
    )
    // The run announcement also starts its live background task.
    expect(announced).toHaveLength(2)
    expect(announced[1]).toMatchObject({
      type: 'agent:task-started',
      backgroundTask: {
        id: 'workflow-run-model-tool-call_01',
        toolUseId: 'run-1',
        taskType: 'workflow',
        label: 'Workflow trivial-return-one',
        status: 'running'
      }
    })
    // Preserved unsettled: no informational result, no error.
    expect(settleAcpTurn(state, ctx)).toEqual([])
    expect(state.tools.get('run-1')?.settled).toBe(false)
    // The late terminal (status completed after prompt end_turn, live
    // capture shape) merges into the real result for the launching card.
    const late = normalizeAcpUpdate(
      asUpdate(
        wireToolCallUpdate({
          toolCallId: 'run-1',
          kind: 'other',
          status: 'completed',
          title: 'Workflow trivial-return-one',
          _meta: wireWorkflowMeta({ message: 'workflow result: 1' })
        })
      ),
      state,
      ctx
    )
    expect(late).toHaveLength(2)
    expect(late[0]).toMatchObject({ type: 'agent:tool-result', callId: 'run-1', isError: false })
    expect(late[1]).toMatchObject({
      type: 'agent:task-done',
      backgroundTask: { id: 'workflow-run-model-tool-call_01', status: 'done' }
    })
  })

  it('updates the workflow task label as children start (WS31-11)', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(
      asUpdate(
        wireToolCall({
          toolCallId: 'run-1',
          kind: 'other',
          status: 'in_progress',
          title: 'Workflow trivial-return-one',
          _meta: wireWorkflowMeta()
        })
      ),
      state,
      ctx
    )
    const progress = normalizeAcpUpdate(
      asUpdate(
        wireToolCallUpdate({
          toolCallId: 'run-1',
          kind: 'other',
          status: 'in_progress',
          title: 'Workflow trivial-return-one',
          content: wireContentText('main/workflow-agent/1: started'),
          _meta: wireWorkflowMeta({
            children: [
              { id: 'main/workflow-agent/1', status: 'started' },
              { id: 'main/workflow-agent/2', status: 'scheduled' }
            ]
          })
        })
      ),
      state,
      ctx
    )
    expect(progress).toHaveLength(1)
    expect(progress[0]).toMatchObject({
      type: 'agent:task-updated',
      backgroundTask: {
        id: 'workflow-run-model-tool-call_01',
        label: 'Workflow trivial-return-one · 1/2 agents running',
        status: 'running'
      }
    })
  })

  it('marks a workflow-run call by its title when no _meta workflow block arrives', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(
      asUpdate(
        wireToolCall({
          toolCallId: 'run-2',
          kind: 'other',
          status: 'in_progress',
          title: 'Workflow trivial-return-one',
          content: wireContentText('Workflow: trivial-return-one')
        })
      ),
      state,
      ctx
    )
    expect(settleAcpTurn(state, ctx)).toEqual([])
    expect(state.tools.get('run-2')?.settled).toBe(false)
  })

  it('treats a shell call launched in the background as background work', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(
      asUpdate(
        wireToolCall({
          toolCallId: 'sh-bg',
          name: 'powershell',
          kind: 'other',
          status: 'in_progress',
          title: 'Run dev server',
          rawInput: {
            command: 'npm run dev',
            description: 'Start the dev server',
            run_in_background: true
          }
        })
      ),
      state,
      ctx
    )
    // Preserved, so neither the error close nor any result yet.
    expect(settleAcpTurn(state, ctx)).toEqual([])
    expect(state.tools.get('sh-bg')?.settled).toBe(false)
  })
})

// These shapes follow the names a saved chat holds. The raw events were never recorded.
describe('muse subagent rows', () => {
  const ctx: AcpEventContext = { cwd: '/ws', dialect: MUSE_EVENT_DIALECT }

  function session(): {
    open: (id: string, title: string) => void
    finish: (id: string, rawOutput: unknown) => string[]
    running: () => string[]
  } {
    const state = createAcpEventState()
    const send = (fields: Record<string, unknown>): AcpEvent[] =>
      normalizeAcpUpdate(wireToolCallUpdate(fields) as unknown as AcpUpdate, state, ctx)
    return {
      open: (id, title) => void send({ toolCallId: id, title, status: 'in_progress' }),
      finish: (id, rawOutput) =>
        send({ toolCallId: id, title: 'subagentResult', status: 'completed', rawOutput })
          .filter((e) => e.type === 'agent:tool-result')
          .map((e) => e.callId ?? ''),
      running: () => [...state.tools.values()].filter((c) => !c.settled).map((c) => c.callId)
    }
  }

  it("ends the row when that subagent's result arrives", () => {
    const s = session()
    s.open('row', 'main/reviewer/1')
    expect(s.finish('r1', 'Looks good.')).toEqual(['r1', 'row'])
    expect(s.running()).toEqual([])
  })

  it('ends only the row a result names, and leaves the other running', () => {
    const s = session()
    s.open('a', 'main/review/1')
    s.open('b', 'main/reviewer/1')
    expect(s.finish('r1', { agent: 'reviewer', text: 'main/review is still going' })).toEqual([
      'r1',
      'b'
    ])
    expect(s.running()).toEqual(['a'])
  })

  it('keeps every row running until unnamed results could cover them all', () => {
    const s = session()
    s.open('a', 'main/reviewer/1')
    s.open('b', 'main/tester/1')
    expect(s.finish('r1', 'Done.')).toEqual(['r1'])
    expect(s.running()).toEqual(['a', 'b'])
    expect(s.finish('r2', 'Done.')).toEqual(['r2', 'a', 'b'])
  })

  it('leaves other open calls alone', () => {
    const s = session()
    s.open('sh', 'powershell')
    expect(s.finish('r1', 'Done.')).toEqual(['r1'])
    expect(s.running()).toEqual(['sh'])
  })
})

// Payloads below are the recorded Muse 1.5.0 wire shapes, verbatim, names in wire order. The
// captures they came from were stripped from the repo.
describe('muse recorded updates (WS31-6)', () => {
  const ctx: AcpEventContext = { cwd: '/ws', dialect: MUSE_EVENT_DIALECT }
  const asUpdate = (u: Record<string, unknown>): AcpUpdate => u as unknown as AcpUpdate

  it('records the real available_commands_update on state and emits it', () => {
    const state = createAcpEventState()
    const names = [
      'compact',
      'create-plugin',
      'create-skill',
      'doctor',
      'gamedev',
      'grill',
      'import',
      'manage-settings',
      'migrate',
      'plan',
      'resume-claude',
      'resume-codex',
      'wow-forever'
    ]
    const events = normalizeAcpUpdate(
      asUpdate({
        sessionUpdate: 'available_commands_update',
        availableCommands: names.map((name) => ({ name, description: `${name} command` }))
      }),
      state,
      ctx
    )
    expect(events).toHaveLength(1)
    expect(events[0]?.type).toBe('agent:commands')
    expect(events[0]?.commands?.map((c) => c.name)).toEqual(names)
  })

  it('counts Muse session_info_update as :branch, not :none', () => {
    const state = createAcpEventState()
    const events = normalizeAcpUpdate(
      asUpdate({
        sessionUpdate: 'session_info_update',
        _meta: wireBranchMeta('ws31/muse-critical')
      }),
      state,
      ctx
    )
    expect(events).toEqual([])
    expect(state.ignored.get('session_info_update:branch')).toBe(1)
    expect(state.ignored.has('session_info_update:none')).toBe(false)
  })

  it('falls back to :none for a session_info_update without branch meta', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(asUpdate({ sessionUpdate: 'session_info_update' }), state, ctx)
    expect(state.ignored.get('session_info_update:none')).toBe(1)
  })

  it('parses MCP tool names whose server name contains underscores', () => {
    const state = createAcpEventState()
    const events = normalizeAcpUpdate(
      asUpdate(
        wireToolCall({
          toolCallId: 'mcp-1',
          kind: 'other',
          status: 'in_progress',
          title: 'my tool',
          name: 'mcp__my_server__do_work'
        })
      ),
      state,
      ctx
    )
    const call = state.tools.get('mcp-1')
    expect(call?.serverName).toBe('my_server')
    expect(call?.mcpTool).toBe('do_work')
    expect(events.some((e) => e.type === 'agent:tool-use')).toBe(true)
  })

  it('does not classify a named tool with a "Workflow ..." title as a background workflow', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(
      asUpdate(
        wireToolCall({
          toolCallId: 'named-wf',
          kind: 'read',
          status: 'in_progress',
          title: 'Workflow notes.md',
          name: 'read_file'
        })
      ),
      state,
      ctx
    )
    expect(state.tools.get('named-wf')?.background).toBeFalsy()
  })

  it('strips stale running-agent counts from backgroundLabel on terminal update without workflow meta', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(
      asUpdate(
        wireToolCall({
          toolCallId: 'wf-clean',
          kind: 'other',
          status: 'in_progress',
          title: 'Workflow alpha',
          _meta: wireWorkflowMeta({
            entryId: 'alpha',
            workflowRunId: 'wf-run-1',
            children: [{ status: 'running' }, { status: 'completed' }]
          })
        })
      ),
      state,
      ctx
    )
    expect(state.tools.get('wf-clean')?.backgroundLabel).toBe('Workflow alpha · 1/2 agents running')

    const terminalEvents = normalizeAcpUpdate(
      asUpdate(
        wireToolCallUpdate({
          toolCallId: 'wf-clean',
          kind: 'other',
          status: 'completed',
          rawOutput: 'done'
        })
      ),
      state,
      ctx
    )
    expect(state.tools.get('wf-clean')?.backgroundLabel).toBe('Workflow alpha')
    const taskDone = terminalEvents.find((e) => e.type === 'agent:task-done')
    expect(taskDone?.message).toBe('Workflow alpha')
  })
})

// WS31 live probe (2026-12-16): a shell call announced with cwd = the home
// directory never settles in Muse, while empty subdirs settle normally.
// Folder-less chats land on the home fallback, so they get the scratch dir.
describe('resolveMuseCwd', () => {
  const scratch = join(tmpdir(), 'kleron-muse-scratch-test')

  it('substitutes the scratch dir for the home-directory fallback', () => {
    expect(resolveMuseCwd(undefined, () => scratch)).toBe(scratch)
  })

  it('substitutes the scratch dir when the home directory is requested', () => {
    expect(resolveMuseCwd(homedir(), () => scratch)).toBe(scratch)
  })

  it('keeps a real project directory and never calls the scratch factory', () => {
    const project = mkdtempSync(join(tmpdir(), 'kleron-muse-project-'))
    let calls = 0
    expect(
      resolveMuseCwd(project, () => {
        calls++
        return scratch
      })
    ).toBe(project)
    expect(calls).toBe(0)
  })

  it('keeps another existing directory outside the home fallback', () => {
    const subdir = mkdtempSync(join(tmpdir(), 'kleron-muse-subdir-'))
    expect(resolveMuseCwd(subdir, () => scratch)).toBe(subdir)
  })
})
