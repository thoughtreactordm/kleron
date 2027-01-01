import { describe, expect, it } from 'vitest'
import { agyMcpTool } from '../../../../shared/adapters/antigravity'
import { formatKleronTool, formatToolMessage } from '../../../services/streamParser/toolMessages'
import { AGY_EVENT_DIALECT } from '../../antigravity/agyChat'
import {
  abandonAcpBackgroundCalls,
  createAcpEventState,
  normalizeAcpUpdate,
  settleAcpTurn,
  type AcpEvent,
  type AcpEventContext,
  type AcpEventDialect,
  type AcpUpdate
} from '../events'

const asUpdate = (u: Record<string, unknown>): AcpUpdate => u as unknown as AcpUpdate

function normalizeAgy(
  updates: Record<string, unknown>[],
  opts: Partial<AcpEventContext> = {}
): AcpEvent[] {
  const state = createAcpEventState()
  const ctx: AcpEventContext = {
    cwd: '/ws',
    dialect: AGY_EVENT_DIALECT,
    ...opts
  }
  return updates.flatMap((u) => normalizeAcpUpdate(asUpdate(u), state, ctx))
}

describe('agyMcpTool', () => {
  it('splits standard and hyphenated MCP server names', () => {
    expect(agyMcpTool('mcp_kleron_kleron_wiki_read')).toEqual({
      server: 'kleron',
      tool: 'kleron_wiki_read'
    })
    expect(agyMcpTool('mcp_nuxt-ui-remote_get-component')).toEqual({
      server: 'nuxt-ui-remote',
      tool: 'get-component'
    })
  })

  it('matches known server names containing underscores before regex fallback', () => {
    expect(agyMcpTool('mcp_my_custom_server_run_query', ['my_custom_server'])).toEqual({
      server: 'my_custom_server',
      tool: 'run_query'
    })
    // Longest matching server wins.
    expect(agyMcpTool('mcp_my_srv_v2_ping', ['my_srv', 'my_srv_v2'])).toEqual({
      server: 'my_srv_v2',
      tool: 'ping'
    })
  })

  it('extracts lazy call_mcp_tool, list_resources, and read_resource calls (agy 1.5.28+)', () => {
    expect(
      agyMcpTool('call_mcp_tool', ['kleron'], {
        ServerName: 'kleron',
        ToolName: 'kleron_wiki_read',
        Arguments: { name: 'architecture' }
      })
    ).toEqual({
      server: 'kleron',
      tool: 'kleron_wiki_read',
      args: { name: 'architecture' }
    })
    expect(
      agyMcpTool('call_mcp_tool', undefined, {
        ServerName: 'kleron',
        ToolName: 'kleron_wiki_list'
      })
    ).toEqual({
      server: 'kleron',
      tool: 'kleron_wiki_list',
      args: {}
    })
    expect(agyMcpTool('list_resources', undefined, { ServerName: 'kleron' })).toEqual({
      server: 'kleron',
      tool: 'list_resources'
    })
    expect(
      agyMcpTool('read_resource', undefined, { ServerName: 'kleron', Uri: 'kleron://info' })
    ).toEqual({
      server: 'kleron',
      tool: 'read_resource'
    })
    expect(agyMcpTool('call_mcp_tool', undefined, { ServerName: 'kleron' })).toBeUndefined()
  })
})

describe('ACP available_commands_update recording (WS31-6)', () => {
  it('records commands on state for any brand and emits them for the composer', () => {
    const state = createAcpEventState()
    const ctx: AcpEventContext = { cwd: '/ws', dialect: AGY_EVENT_DIALECT }
    // Names from the Antigravity fixture (agy-acp/apikey-basic.ndjson).
    const names = ['goal', 'compact', 'schedule', 'browser', 'plan', 'grill-me', 'swarm']
    const events = normalizeAcpUpdate(
      asUpdate({
        sessionUpdate: 'available_commands_update',
        availableCommands: names.map((name) => ({ name, description: `${name} command` }))
      }),
      state,
      ctx
    )
    expect(events).toEqual([
      {
        type: 'agent:commands',
        message: '',
        commands: names.map((name) => ({ name, description: `${name} command` }))
      }
    ])
  })

  it('preserves input.hint verbatim and emits an empty list as a clear', () => {
    const state = createAcpEventState()
    const ctx: AcpEventContext = { cwd: '/ws', dialect: AGY_EVENT_DIALECT }
    const events = normalizeAcpUpdate(
      asUpdate({
        sessionUpdate: 'available_commands_update',
        availableCommands: [
          { name: 'import', description: 'Import', input: { hint: 'session id or path' } }
        ]
      }),
      state,
      ctx
    )
    expect(events[0]?.commands).toEqual([
      { name: 'import', description: 'Import', hint: 'session id or path' }
    ])
    const cleared = normalizeAcpUpdate(
      asUpdate({ sessionUpdate: 'available_commands_update', availableCommands: [] }),
      state,
      ctx
    )
    expect(cleared[0]?.commands).toEqual([])
  })
})

describe('ACP settleAcpTurn', () => {
  const backgroundDialect: AcpEventDialect = {
    ...AGY_EVENT_DIALECT,
    patchToolCall(call, update) {
      AGY_EVENT_DIALECT.patchToolCall?.(call, update, { cwd: '/ws', dialect: backgroundDialect })
      if ((update as { name?: unknown }).name === 'workflow') call.background = true
    }
  }
  const ctx: AcpEventContext = { cwd: '/ws', dialect: backgroundDialect }
  const toolCall = {
    sessionUpdate: 'tool_call',
    toolCallId: 'bg-1',
    name: 'workflow',
    kind: 'other',
    status: 'in_progress',
    title: 'Run workflow',
    rawInput: {}
  }

  it('preserves a dialect-marked background call across the turn boundary (WS31-13)', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(asUpdate(toolCall), state, ctx)
    // No informational result, no error: the card stays pending and the
    // call survives for its late terminal update.
    expect(settleAcpTurn(state, ctx)).toEqual([])
    expect(state.tools.size).toBe(1)
    expect(state.tools.get('bg-1')?.settled).toBe(false)
  })

  it('merges a late completed terminal into the preserved call as the real result', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(asUpdate(toolCall), state, ctx)
    settleAcpTurn(state, ctx)
    const events = normalizeAcpUpdate(
      asUpdate({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'bg-1',
        name: 'workflow',
        status: 'completed',
        rawOutput: 'late result'
      }),
      state,
      ctx
    )
    // Result only: the use was already announced in the launching turn.
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: 'agent:tool-result',
      callId: 'bg-1',
      content: 'late result',
      isError: false
    })
  })

  it('merges a late failed terminal as an error result, not a silent success', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(asUpdate(toolCall), state, ctx)
    settleAcpTurn(state, ctx)
    const events = normalizeAcpUpdate(
      asUpdate({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'bg-1',
        name: 'workflow',
        status: 'failed',
        rawOutput: 'boom'
      }),
      state,
      ctx
    )
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: 'agent:tool-result', callId: 'bg-1', isError: true })
  })

  it('abandons preserved background calls when the session ends (not error, not spinner)', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(asUpdate(toolCall), state, ctx)
    settleAcpTurn(state, ctx)
    const abandoned = abandonAcpBackgroundCalls(state, ctx)
    expect(abandoned).toHaveLength(1)
    expect(abandoned[0]).toMatchObject({
      type: 'agent:tool-result',
      callId: 'bg-1',
      isError: false
    })
    expect(abandoned[0]?.content).toContain('session ended before this background work finished')
    expect(state.tools.size).toBe(0)
    // Idempotent: a second pass (closeLink after onLinkDown) emits nothing.
    expect(abandonAcpBackgroundCalls(state, ctx)).toEqual([])
  })

  it('still error-closes an unmarked unsettled call', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(asUpdate({ ...toolCall, name: 'read_file', toolCallId: 'rd-1' }), state, ctx)
    const settled = settleAcpTurn(state, ctx)
    expect(settled).toHaveLength(1)
    expect(settled[0]).toMatchObject({ callId: 'rd-1', isError: true })
    expect(settled[0]?.content).toContain('ended the turn before this tool call finished.')
  })

  it('leaves settled and unannounced calls alone', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(asUpdate(toolCall), state, ctx)
    normalizeAcpUpdate(
      asUpdate({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'bg-1',
        name: 'workflow',
        status: 'completed',
        rawOutput: 'done'
      }),
      state,
      ctx
    )
    expect(settleAcpTurn(state, ctx)).toEqual([])
  })
})

describe('ACP background task lifecycle (WS31-11)', () => {
  const taskDialect: AcpEventDialect = {
    ...AGY_EVENT_DIALECT,
    patchToolCall(call, update) {
      AGY_EVENT_DIALECT.patchToolCall?.(call, update, { cwd: '/ws', dialect: taskDialect })
      const u = update as { name?: unknown; progressLabel?: unknown }
      if (u.name === 'workflow') {
        call.background = true
        call.backgroundTaskId = `wf-${call.callId}`
        call.backgroundTaskType = 'workflow'
        call.backgroundLabel =
          typeof u.progressLabel === 'string' ? u.progressLabel : (call.title ?? 'Workflow')
      }
    }
  }
  const taskCtx: AcpEventContext = { cwd: '/ws', dialect: taskDialect }
  const announce = {
    sessionUpdate: 'tool_call',
    toolCallId: 'run-1',
    name: 'workflow',
    kind: 'other',
    status: 'in_progress',
    title: 'Workflow a'
  }
  const types = (events: AcpEvent[]): string[] => events.map((e) => e.type)

  it('emits started on announcement, updated only on label change, done on late terminal', () => {
    const state = createAcpEventState()
    const started = normalizeAcpUpdate(asUpdate(announce), state, taskCtx)
    expect(types(started)).toEqual(['agent:tool-use', 'agent:task-started'])
    const task1 = started[1]?.backgroundTask
    expect(task1).toMatchObject({
      id: 'wf-run-1',
      toolUseId: 'run-1',
      taskType: 'workflow',
      label: 'Workflow a',
      status: 'running'
    })
    expect(typeof task1?.startedAt).toBe('number')

    // Same label: no duplicate update event.
    const silent = normalizeAcpUpdate(
      asUpdate({ ...announce, sessionUpdate: 'tool_call_update' }),
      state,
      taskCtx
    )
    expect(silent).toEqual([])

    // Progress changes the label: one updated event, original startedAt.
    const updated = normalizeAcpUpdate(
      asUpdate({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'run-1',
        name: 'workflow',
        status: 'in_progress',
        progressLabel: 'Workflow a · 1/2 running'
      }),
      state,
      taskCtx
    )
    expect(types(updated)).toEqual(['agent:task-updated'])
    expect(updated[0]?.backgroundTask).toMatchObject({
      id: 'wf-run-1',
      label: 'Workflow a · 1/2 running',
      startedAt: task1?.startedAt,
      status: 'running'
    })

    // Turn ends: preserved, task still live.
    expect(settleAcpTurn(state, taskCtx)).toEqual([])
    expect(state.backgroundTasks.get('run-1')?.label).toBe('Workflow a · 1/2 running')

    // Late completed terminal: result + task-done, task registry cleared.
    const late = normalizeAcpUpdate(
      asUpdate({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'run-1',
        name: 'workflow',
        status: 'completed',
        rawOutput: 'done'
      }),
      state,
      taskCtx
    )
    expect(types(late)).toEqual(['agent:tool-result', 'agent:task-done'])
    expect(late[1]?.backgroundTask).toMatchObject({
      id: 'wf-run-1',
      startedAt: task1?.startedAt,
      status: 'done'
    })
    expect(typeof late[1]?.backgroundTask?.finishedAt).toBe('number')
    expect(state.backgroundTasks.size).toBe(0)
  })

  it('marks a late failed terminal as a failed task, never done', () => {
    const state = createAcpEventState()
    normalizeAcpUpdate(asUpdate(announce), state, taskCtx)
    const late = normalizeAcpUpdate(
      asUpdate({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'run-1',
        name: 'workflow',
        status: 'failed',
        rawOutput: 'boom'
      }),
      state,
      taskCtx
    )
    expect(types(late)).toEqual(['agent:tool-result', 'agent:task-done'])
    expect(late[1]?.backgroundTask?.status).toBe('failed')
    expect(late[0]).toMatchObject({ isError: true })
  })

  it('abandons the task (never failed) when the session ends mid-run', () => {
    const state = createAcpEventState()
    const started = normalizeAcpUpdate(asUpdate(announce), state, taskCtx)
    settleAcpTurn(state, taskCtx)
    const abandoned = abandonAcpBackgroundCalls(state, taskCtx)
    expect(types(abandoned)).toEqual(['agent:task-updated', 'agent:tool-result'])
    expect(abandoned[0]?.backgroundTask).toMatchObject({
      id: 'wf-run-1',
      startedAt: started[1]?.backgroundTask?.startedAt,
      status: 'abandoned'
    })
    expect(typeof abandoned[0]?.backgroundTask?.finishedAt).toBe('number')
    expect(state.backgroundTasks.size).toBe(0)
  })

  it('emits no task events for a background call without a stamped identity', () => {
    const state = createAcpEventState()
    const events = normalizeAcpUpdate(
      asUpdate({ ...announce, name: 'powershell', title: 'Run dev server' }),
      state,
      taskCtx
    )
    expect(types(events)).toEqual(['agent:tool-use'])
    expect(state.backgroundTasks.size).toBe(0)
  })
})

describe('ACP normalizeAcpUpdate with AGY_EVENT_DIALECT', () => {
  it('formats lazy call_mcp_tool calls with unwrapped arguments and backfills MCP results', () => {
    const resolveCalls: Array<{ server: string; tool: string; input: Record<string, unknown> }> = []
    const events = normalizeAgy(
      [
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'lazy1',
          name: 'call_mcp_tool',
          kind: 'other',
          status: 'in_progress',
          title: 'Run call_mcp_tool',
          rawInput: {
            ServerName: 'kleron',
            ToolName: 'kleron_wiki_read',
            Arguments: { name: 'architecture' }
          }
        },
        {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'lazy1',
          status: 'completed'
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'lazy2',
          name: 'call_mcp_tool',
          kind: 'other',
          status: 'in_progress',
          title: 'Run call_mcp_tool',
          rawInput: {
            ServerName: 'nuxt-ui-remote',
            ToolName: 'get-component',
            Arguments: { componentName: 'UButton' }
          }
        }
      ],
      {
        mcpServers: ['kleron'],
        resolveMcpResult: (server, tool, input) => {
          resolveCalls.push({ server, tool, input })
          return { content: '# Architecture' }
        }
      }
    )

    expect(events[0]).toMatchObject({
      type: 'agent:tool-use',
      toolName: 'mcp__kleron__kleron_wiki_read',
      message: 'Read doc: architecture',
      toolInput: { name: 'architecture' }
    })
    expect(events[1]).toMatchObject({
      type: 'agent:tool-result',
      callId: 'lazy1',
      content: '# Architecture',
      isError: false
    })
    expect(resolveCalls).toEqual([
      { server: 'kleron', tool: 'kleron_wiki_read', input: { name: 'architecture' } }
    ])
    expect(events[2]).toMatchObject({
      type: 'agent:tool-use',
      toolName: 'mcp__nuxt-ui-remote__get-component',
      message: 'nuxt-ui-remote: get component',
      toolInput: { componentName: 'UButton' }
    })
  })
  it('formats Kleron MCP calls through formatKleronTool instead of raw Run mcp_ titles', () => {
    const events = normalizeAgy(
      [
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'k1',
          name: 'mcp_kleron_kleron_wiki_read',
          kind: 'other',
          status: 'in_progress',
          title: 'Run mcp_kleron_kleron_wiki_read',
          rawInput: { name: 'architecture', toolSummary: 'Read architecture doc' }
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'k2',
          name: 'mcp_kleron_kleron_workspace_info',
          kind: 'other',
          status: 'in_progress',
          title: 'Run mcp_kleron_kleron_workspace_info',
          rawInput: { toolSummary: 'Inspect workspace folders' }
        }
      ],
      { mcpServers: ['kleron'] }
    )

    expect(events[0]).toMatchObject({
      type: 'agent:tool-use',
      toolName: 'mcp__kleron__kleron_wiki_read',
      message: 'Read doc: architecture',
      toolInput: { name: 'architecture' }
    })
    expect(events[1]).toMatchObject({
      type: 'agent:tool-use',
      toolName: 'mcp__kleron__kleron_workspace_info',
      message: 'Workspace info',
      toolInput: {}
    })
  })

  it('formats third-party MCP calls as <server>: <summary or humanized tool>', () => {
    const events = normalizeAgy([
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'm1',
        name: 'mcp_nuxt-ui-remote_get-component',
        kind: 'other',
        status: 'in_progress',
        title: 'Run mcp_nuxt-ui-remote_get-component',
        rawInput: { componentName: 'UButton', toolSummary: 'Look up UButton docs' }
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'm2',
        name: 'mcp_github_list_pull_requests',
        kind: 'other',
        status: 'in_progress',
        title: 'Run mcp_github_list_pull_requests',
        rawInput: { repo: 'kleron' }
      }
    ])

    expect(events[0]).toMatchObject({
      toolName: 'mcp__nuxt-ui-remote__get-component',
      message: 'nuxt-ui-remote: Look up UButton docs',
      toolInput: { componentName: 'UButton' }
    })
    expect(events[1]).toMatchObject({
      toolName: 'mcp__github__list_pull_requests',
      message: 'github: list pull requests',
      toolInput: { repo: 'kleron' }
    })
  })

  it('canonicalizes agy built-in tools and their argument keys', () => {
    const events = normalizeAgy([
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'b1',
        name: 'grep_search',
        kind: 'other',
        status: 'in_progress',
        title: 'Run grep_search',
        rawInput: {
          Query: 'formatToolMessage',
          SearchPath: '/ws/src/main',
          toolSummary: 'Search formatToolMessage'
        }
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'b2',
        name: 'find_by_name',
        kind: 'other',
        status: 'in_progress',
        title: 'Run find_by_name',
        rawInput: { Pattern: '*.test.ts', SearchDirectory: '/ws/src' }
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'b3',
        name: 'list_dir',
        kind: 'other',
        status: 'in_progress',
        title: 'Run list_dir',
        rawInput: { DirectoryPath: '/ws/src/shared' }
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'b4',
        name: 'search_web',
        kind: 'other',
        status: 'in_progress',
        title: 'Run search_web',
        rawInput: { query: 'electron 45 release notes' }
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'b5',
        name: 'read_url_content',
        kind: 'other',
        status: 'in_progress',
        title: 'Run read_url_content',
        rawInput: { Url: 'https://ui.nuxt.com/llms.txt' }
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'b6',
        name: 'invoke_subagent',
        kind: 'other',
        status: 'in_progress',
        title: 'Run invoke_subagent',
        rawInput: { Role: 'Codebase Researcher', Prompt: 'Audit tool cards' }
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'b7',
        name: 'update_steps',
        kind: 'other',
        status: 'in_progress',
        title: 'Run update_steps',
        rawInput: { steps: [] }
      }
    ])

    expect(events[0]).toMatchObject({
      toolName: 'Grep',
      message: 'Grep: "formatToolMessage" in src/main',
      toolInput: { pattern: 'formatToolMessage', path: 'src/main' }
    })
    expect(events[1]).toMatchObject({
      toolName: 'Glob',
      message: 'Glob: *.test.ts in src',
      toolInput: { pattern: '*.test.ts', path: 'src' }
    })
    expect(events[2]).toMatchObject({
      toolName: 'LS',
      message: 'LS: src/shared',
      toolInput: { path: 'src/shared' }
    })
    expect(events[3]).toMatchObject({
      toolName: 'WebSearch',
      message: 'WebSearch: electron 45 release notes',
      toolInput: { query: 'electron 45 release notes' }
    })
    expect(events[4]).toMatchObject({
      toolName: 'WebFetch',
      message: 'WebFetch: https://ui.nuxt.com/llms.txt',
      toolInput: { url: 'https://ui.nuxt.com/llms.txt' }
    })
    expect(events[5]).toMatchObject({
      toolName: 'Agent',
      message: 'Agent: Codebase Researcher',
      toolInput: { description: 'Codebase Researcher' }
    })
    expect(events[6]).toMatchObject({
      toolName: 'TodoWrite',
      message: 'Update steps',
      toolInput: { todos: [] }
    })
  })

  it('normalizes agy update_steps payloads into canonical TodoWrite todos', () => {
    const events = normalizeAgy([
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'steps-1',
        name: 'update_steps',
        kind: 'other',
        status: 'in_progress',
        title: 'Run update_steps',
        rawInput: {
          steps: [
            { title: 'Audit store', status: 'done' },
            { title: 'Wire checklist', status: 'in_progress' },
            { title: 'Skip extra check', status: 'skipped' },
            { title: 'Retry failed step', status: 'failed' },
            { title: 'Ship tests', status: 'pending' }
          ]
        }
      }
    ])

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: 'agent:tool-use',
      toolName: 'TodoWrite',
      message: 'Update steps',
      toolInput: {
        todos: [
          { content: 'Audit store', status: 'completed' },
          { content: 'Wire checklist', status: 'in_progress' },
          { content: 'Skip extra check', status: 'completed' },
          { content: 'Retry failed step', status: 'pending' },
          { content: 'Ship tests', status: 'pending' }
        ]
      }
    })
  })

  it('passes unknown rawName through cleanly and never shows Run <rawName>', () => {
    const events = normalizeAgy([
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'u1',
        name: 'some_custom_tool',
        kind: 'other',
        status: 'in_progress',
        title: 'Run some_custom_tool',
        rawInput: { toolSummary: 'Inspect custom state' }
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'u2',
        name: 'bare_tool',
        kind: 'other',
        status: 'in_progress',
        title: 'Run bare_tool',
        rawInput: {}
      }
    ])

    expect(events[0]).toMatchObject({
      toolName: 'some_custom_tool',
      message: 'Inspect custom state'
    })
    expect(events[1]).toMatchObject({
      toolName: 'bare_tool',
      message: 'bare_tool'
    })
  })

  it('maps read_file StartLine/EndLine to offset/limit and handles omitted output gracefully', () => {
    const events = normalizeAgy([
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'r1',
        name: 'read_file',
        kind: 'read',
        status: 'in_progress',
        title: 'File events.ts',
        rawInput: { Path: '/ws/src/events.ts', StartLine: 10, EndLine: 40 }
      },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'r1',
        name: 'read_file',
        kind: 'read',
        status: 'completed',
        title: 'File events.ts',
        rawInput: { Path: '/ws/src/events.ts', StartLine: 10, EndLine: 40 }
      }
    ])

    expect(events[0]).toMatchObject({
      type: 'agent:tool-use',
      toolName: 'Read',
      message: 'Read: src/events.ts',
      toolInput: { file_path: 'src/events.ts', offset: 10, limit: 40 }
    })
    expect(events[1]).toMatchObject({
      type: 'agent:tool-result',
      callId: 'r1',
      content: '',
      isError: false
    })
  })

  it('classifies agy MCP tools sent with kind execute as MCP calls, never Bash/Shell', () => {
    const events = normalizeAgy(
      [
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'mcp-exec-1',
          kind: 'execute',
          status: 'in_progress',
          title: 'MCP Tool kleron_delegate',
          rawInput: {
            ServerName: 'kleron',
            ToolName: 'kleron_delegate',
            Arguments: { prompt: 'Inspect ChatToolCard.vue' }
          }
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'mcp-exec-2',
          kind: 'execute',
          status: 'in_progress',
          title: 'MCP Tool kleron_delegate_await',
          rawInput: {}
        },
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'mcp-exec-3',
          name: 'call_mcp_tool',
          kind: 'execute',
          status: 'in_progress',
          title: 'MCP Tool kleron_wiki_list',
          rawInput: {}
        }
      ],
      { mcpServers: ['kleron'] }
    )

    expect(events[0]).toMatchObject({
      type: 'agent:tool-use',
      toolName: 'mcp__kleron__kleron_delegate',
      message: 'Delegate: Inspect ChatToolCard.vue',
      toolInput: { prompt: 'Inspect ChatToolCard.vue' }
    })
    expect(events[1]).toMatchObject({
      type: 'agent:tool-use',
      toolName: 'mcp__kleron__kleron_delegate_await',
      message: 'Delegate await'
    })
    expect(events[2]).toMatchObject({
      type: 'agent:tool-use',
      toolName: 'mcp__kleron__kleron_wiki_list',
      message: 'List docs'
    })
  })

  it('unwraps shell wrappers and drops the Shell: prefix on execute calls', () => {
    const events = normalizeAgy([
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'sh-1',
        name: 'run_command',
        kind: 'execute',
        status: 'in_progress',
        rawInput: {
          CommandLine:
            '"C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -NoProfile -Command "git status --short"'
        }
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'sh-2',
        name: 'run_command',
        kind: 'execute',
        status: 'in_progress',
        rawInput: {
          CommandLine: 'npm run lint',
          toolSummary: 'Run linter'
        }
      }
    ])

    expect(events[0]).toMatchObject({
      type: 'agent:shell-cmd',
      toolName: 'Bash',
      message: 'git status --short'
    })
    expect(events[1]).toMatchObject({
      type: 'agent:shell-cmd',
      toolName: 'Bash',
      message: 'Run linter'
    })
  })
})

describe('agy calls that do not clearly name their tool', () => {
  const RESULT = '{"taskId":"CARD1","status":"done"}'
  const start = (extra: Record<string, unknown>): Record<string, unknown> => ({
    sessionUpdate: 'tool_call',
    toolCallId: 'c1',
    kind: 'execute',
    status: 'in_progress',
    ...extra
  })
  const finish = (text = RESULT): Record<string, unknown> => ({
    sessionUpdate: 'tool_call_update',
    toolCallId: 'c1',
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text } }]
  })
  const ownRun = {
    serverName: 'kleron',
    toolName: 'kleron_kanban_move_card',
    args: { taskId: 'CARD1', column: 'done' }
  }

  it('corrects the row from the tool Kleron ran, before its result', () => {
    const shapes: unknown[][] = []
    const events = normalizeAgy(
      [
        start({ name: 'use_tool', title: 'Using a tool', rawInput: { Server: 'kleron' } }),
        finish()
      ],
      {
        mcpServers: ['kleron'],
        matchOwnToolRun: (content) => (content === RESULT ? ownRun : null),
        onUnclearCall: (...args) => void shapes.push(args)
      }
    )
    expect(events.map((e) => [e.type, e.callId])).toEqual([
      ['agent:shell-cmd', 'c1'],
      ['agent:tool-use', 'c1'],
      ['agent:tool-result', 'c1']
    ])
    expect(events[1]).toMatchObject({
      toolName: 'mcp__kleron__kleron_kanban_move_card',
      toolInput: ownRun.args,
      replacesCall: true
    })
    expect(shapes).toEqual([['use_tool/execute(Server)', 'kleron_kanban_move_card']])
  })

  it('keeps a shell command a shell command, whatever its title and output say', () => {
    const events = normalizeAgy(
      [
        start({
          title: 'MCP Tool kleron_kanban_move_card',
          rawInput: { CommandLine: 'MCP Tool kleron_kanban_move_card' }
        }),
        finish()
      ],
      { mcpServers: ['kleron'], matchOwnToolRun: () => ownRun }
    )
    expect(events.map((e) => e.type)).toEqual(['agent:shell-cmd', 'agent:tool-result'])
  })

  it('leaves a clearly named call alone and reports each unclear shape once', () => {
    const shapes: string[] = []
    const ctx: AcpEventContext = {
      cwd: '/ws',
      dialect: AGY_EVENT_DIALECT,
      mcpServers: ['kleron'],
      matchOwnToolRun: () => null,
      onUnclearCall: (shape) => void shapes.push(shape)
    }
    const state = createAcpEventState()
    const run = (id: string, extra: Record<string, unknown>): void => {
      for (const u of [start(extra), finish()])
        normalizeAcpUpdate(asUpdate({ ...u, toolCallId: id }), state, ctx)
    }
    run('a', { name: 'mcp_kleron_kleron_wiki_list', title: 'List' })
    run('b', { name: 'run_command', rawInput: { CommandLine: 'ls' } })
    expect(shapes).toEqual([])
    run('c', { title: 'Something' })
    run('d', { title: 'Something else' })
    expect(shapes).toEqual(['unnamed/execute()'])
  })
})

describe('formatToolMessage / formatKleronTool expanded labels', () => {
  it.each([
    ['mcp__kleron__kleron_workspace_info', {}, 'Workspace info'],
    ['mcp__kleron__kleron_preview_navigate', { path: '/settings' }, 'Preview: /settings'],
    ['mcp__kleron__kleron_preview_screenshot', { selector: '#app' }, 'Screenshot preview: #app'],
    ['mcp__kleron__kleron_preview_snapshot', {}, 'Preview snapshot'],
    ['mcp__kleron__kleron_preview_console', { level: 'error' }, 'Preview console (error)'],
    ['mcp__kleron__kleron_preview_network', { failedOnly: false }, 'Preview network (all)'],
    ['mcp__kleron__kleron_preview_wait_for', { text: 'Loaded' }, 'Wait for preview: Loaded'],
    [
      'mcp__kleron__kleron_preview_viewport',
      { width: 375, height: 812 },
      'Preview viewport: 375×812'
    ],
    [
      'mcp__kleron__kleron_create_artifact',
      { title: 'Perf Report' },
      'Create artifact: Perf Report'
    ],
    ['mcp__kleron__kleron_screenshot_artifact', { id: 'art-1' }, 'Screenshot artifact: art-1'],
    ['mcp__kleron__kleron_chat_search', { query: 'ACP' }, 'Search chats: ACP'],
    ['mcp__kleron__kleron_chat_peek', { action: 'list' }, 'List related chats'],
    [
      'mcp__kleron__kleron_chat_peek',
      { action: 'read', conversationId: 'conv-1' },
      'Peek at related chat'
    ],
    [
      'mcp__kleron__kleron_run_checks',
      { checks: ['lint', 'typecheck'] },
      'Run checks: lint, typecheck'
    ],
    [
      'mcp__kleron__kleron_ask_user',
      { questions: [{ question: 'Pick a branch?' }] },
      'Ask user: Pick a branch?'
    ],
    ['mcp__kleron__kleron_task_create', { subject: 'Wire tests' }, 'Create task: Wire tests'],
    ['mcp__kleron__kleron_task_update', { status: 'completed' }, 'Update task → completed'],
    ['mcp__kleron__kleron_kanban_assign_to_me', {}, 'Assign card'],
    ['mcp__kleron__kleron_kanban_unassign', {}, 'Unassign card'],
    ['mcp__kleron__kleron_delegate_route', {}, 'Check delegate route'],
    ['mcp__kleron__kleron_space_dispatch', { space: 'kleron' }, 'Dispatch to kleron'],
    ['mcp__kleron__kleron_squad_file_card', { title: 'Fix CSS' }, 'File Familiar card: Fix CSS'],
    ['mcp__kleron__kleron_squad_message', { text: 'Ship it' }, 'Familiar message: Ship it']
  ])('%s → %s', (toolName, input, expected) => {
    expect(formatKleronTool(toolName, input)).toBe(expected)
    expect(formatToolMessage(toolName, input)).toBe(expected)
  })
})
