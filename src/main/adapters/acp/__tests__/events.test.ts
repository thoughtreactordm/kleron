import { describe, expect, it } from 'vitest'
import { agyMcpTool } from '../../../../shared/adapters/antigravity'
import { formatKleronTool, formatToolMessage } from '../../../services/streamParser/toolMessages'
import { AGY_EVENT_DIALECT } from '../../antigravity/agyChat'
import {
  createAcpEventState,
  normalizeAcpUpdate,
  type AcpEvent,
  type AcpEventContext,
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
      message: 'Update steps'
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
    ['mcp__kleron__kleron_squad_file_card', { title: 'Fix CSS' }, 'File squad card: Fix CSS'],
    ['mcp__kleron__kleron_squad_message', { text: 'Ship it' }, 'Squad message: Ship it']
  ])('%s → %s', (toolName, input, expected) => {
    expect(formatKleronTool(toolName, input)).toBe(expected)
    expect(formatToolMessage(toolName, input)).toBe(expected)
  })
})
