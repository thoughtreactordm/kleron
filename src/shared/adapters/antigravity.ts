import {
  GATE_HOOK_TIMEOUT_S,
  NO_MCP_INJECTION,
  type KleronAgentAdapter,
  type ShellHookInvocation
} from './types'

/**
 * agy <= 1.5.18 registers MCP tools eagerly as `mcp_<server>_<tool>` with flat arguments. agy >=
 * 1.5.28 lazy-loads them behind `call_mcp_tool` ({ ServerName, ToolName, Arguments }), plus
 * `list_resources` / `read_resource` ({ ServerName }).
 */
export interface AgyMcpCallInfo {
  server: string
  tool: string
  /** Set for lazy `call_mcp_tool` wrapper calls: the unwrapped tool arguments. */
  args?: Record<string, unknown>
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * Matches `knownServers` (longest first) for `mcp_<server>_<tool>` before the single-segment
 * regex, so server names containing underscores split cleanly. Lazy `call_mcp_tool` calls yield
 * the unwrapped arguments.
 */
export function agyMcpTool(
  name: string,
  knownServers?: readonly string[],
  rawInput?: unknown
): AgyMcpCallInfo | undefined {
  const input = asRecord(rawInput)
  if (name === 'call_mcp_tool') {
    const server = nonEmptyString(input?.ServerName) ?? nonEmptyString(input?.serverName)
    const tool = nonEmptyString(input?.ToolName) ?? nonEmptyString(input?.toolName)
    if (!server || !tool) return undefined
    const args = asRecord(input?.Arguments ?? input?.arguments) ?? {}
    return { server, tool, args }
  }
  if (name === 'list_resources' || name === 'read_resource') {
    const server = nonEmptyString(input?.ServerName) ?? nonEmptyString(input?.serverName)
    if (!server) return undefined
    return { server, tool: name }
  }
  if (!name.startsWith('mcp_')) return undefined
  const rest = name.slice(4)
  if (knownServers?.length) {
    const sorted = [...knownServers].sort((a, b) => b.length - a.length)
    for (const server of sorted) {
      if (server && rest.startsWith(`${server}_`) && rest.length > server.length + 1) {
        return { server, tool: rest.slice(server.length + 1) }
      }
    }
  }
  const m = /^([^_]+)_(.+)$/.exec(rest)
  return m ? { server: m[1], tool: m[2] } : undefined
}

/** Where `agy acp` reads a workspace's hooks, relative to its cwd. */
export const AGY_WORKSPACE_HOOKS_FILE = '.agents/hooks.json'

export const AGY_GATE_HOOK_SET = 'kleron-gate'

/**
 * Sends every tool call through the gate script. A crash or timeout fails the call closed in agy.
 * The handler timeout, under the 60 s MCP tool-call ceiling, only bounds a stuck relay, whose own
 * deadline is shorter.
 */
export function agyGateHooksJson(hook: ShellHookInvocation): string {
  const handler = {
    type: 'command',
    command: hook.command('agy-pretooluse-hook'),
    timeout: GATE_HOOK_TIMEOUT_S
  }
  return JSON.stringify(
    { [AGY_GATE_HOOK_SET]: { PreToolUse: [{ matcher: '*', hooks: [handler] }] } },
    null,
    2
  )
}

/**
 * Antigravity over `agy acp`, for a session with no `plan` mode. MCP is declared as an ACP HTTP
 * server, so `mcpInjection` is the no-op recipe. agy's own tools are gated via permission requests
 * and the `PreToolUse` hook.
 */
export const ANTIGRAVITY_ADAPTER: KleronAgentAdapter = {
  brand: 'antigravity',
  // No text stream to parse — the ACP session synthesizes StreamEvents directly.
  parser: 'none',
  capabilities: {
    // Plan only where the session offers it: see ANTIGRAVITY_PLAN_ADAPTER.
    nativeInteractionTools: false,
    mcp: 'streamable-http',
    planFlow: 'none',
    multiTurn: 'stream-session', // resumes via a persisted ACP session id, not a resume-exec re-spawn
    // Verified live on agy 1.5.31: `session/load` restores history (resetting
    // model to default), and `session/set_config_option` switches model + thought_level.
    resumeAcrossModels: true,
    permissionModes: ['default', 'auto'],
    taskSource: 'none',
    usesMarkerFallback: false,
    // agy advertises `/compact` in its ACP `available_commands_update`.
    manualCompact: 'slash'
  },
  mcpInjection: NO_MCP_INJECTION,
  // A delegate's shell is gated in-process (`agyPermissionVerdict`). A gated
  // run under `agy acp` needs the `PreToolUse` hook, which agy reads only from
  // its workspace (or a whole replacement `--gemini-dir`), so the recipe writes
  // it into the run's worktree.
  shellGate: {
    wire: 'in-process',
    toolWire: 'agy-pretooluse-hook',
    buildWorkspaceFiles: (hook): Record<string, string> => ({
      [AGY_WORKSPACE_HOOKS_FILE]: agyGateHooksJson(hook)
    })
  }
}

/**
 * Plan maps onto agy's `plan` mode (`agyConfigFor`), probed on agy 1.5.18: every edit, shell
 * command and MCP call still asks. agy writes its plan outside the workspace and asks for approval
 * in prose. planFlow stays 'none' because agy sends no ACP plan updates.
 */
export const ANTIGRAVITY_PLAN_ADAPTER: KleronAgentAdapter = {
  ...ANTIGRAVITY_ADAPTER,
  capabilities: {
    ...ANTIGRAVITY_ADAPTER.capabilities,
    permissionModes: ['default', 'auto', 'plan']
  }
}
