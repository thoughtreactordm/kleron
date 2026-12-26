/**
 * Kleron Runtime Adapter — per-brand capability descriptors.
 *
 * A `KleronAgentAdapter` declares what an agent brand can do (interaction
 * tools, MCP attachment, plan flow, multi-turn strategy) and how Kleron's
 * internal MCP server is injected into its CLI spawn. Descriptors are pure
 * data + pure functions: importable from main and renderer alike.
 *
 * This is the template for new agent integrations — adding a brand means
 * writing one descriptor here plus (when it needs runtime behavior) a session
 * implementation under `src/main/adapters/<brand>/`.
 */

import type { CapabilityId } from '../capabilities'
import type { MarkerGrammarSpec } from './markerGrammar'

export const AGENT_BRANDS = [
  'claude',
  'cursor',
  'ollama',
  'openai',
  'openrouter',
  'vercel-gateway',
  'kimi',
  'antigravity',
  'kiro',
  'muse'
] as const

export type AgentBrand = (typeof AGENT_BRANDS)[number]

const AGENT_BRAND_SET: ReadonlySet<string> = new Set(AGENT_BRANDS)

export function isAgentBrand(value: unknown): value is AgentBrand {
  return typeof value === 'string' && AGENT_BRAND_SET.has(value)
}

/**
 * Parser dispatch key consumed by StreamParserService.attach().
 *
 * `'none'`: the brand has no text stream to parse. The HTTP-agentic brands
 * (ollama/openrouter/kimi/vercel-gateway) and Antigravity synthesize
 * StreamEvents directly (see `kra-runtime-design` Q6); `attach()` is never
 * called for them.
 */
export type ParserKind = 'claude' | 'codex' | 'cursor' | 'none'

/**
 * Chat permission modes. Mirrors the union used by the chat store
 * (`stores/chat.ts`) — lifted here so adapters can declare which modes the
 * selector should offer per brand.
 */
export type PermissionMode = 'default' | 'auto' | 'plan'

export interface AdapterCapabilities {
  /**
   * Brand ships its own interactive tools (AskUserQuestion / ExitPlanMode /
   * Task*) surfaced through its harness — skip registering Kleron parity
   * tools to avoid duplicate question mechanisms.
   */
  nativeInteractionTools: boolean
  /** MCP transport the brand's CLI can attach per-spawn. */
  mcp: 'streamable-http' | 'stdio' | 'none'
  /** 'native' = CLI-enforced plan mode (Claude); 'emulated' = prompt discipline + kleron_propose_plan. */
  planFlow: 'native' | 'emulated' | 'none'
  /**
   * Multi-turn strategy:
   * - 'stream-session'  — persistent bidirectional process (Claude NDJSON)
   * - 'resume-exec'     — re-spawn per turn with a resume id (Codex)
   * - 'prompt-replay'   — replay prior turns into a fresh prompt
   * - 'none'            — one-shot only
   */
  multiTurn: 'stream-session' | 'resume-exec' | 'prompt-replay' | 'none'
  /** Permission modes the selector should offer for this brand. Empty = hide selector. */
  permissionModes: PermissionMode[]
  /**
   * Where task-checklist updates come from:
   * - 'native-task-tools' — TaskCreate/TaskUpdate tool calls (Claude)
   * - 'todo-list'         — native plan/todo stream items mapped by the parser (Codex)
   * - 'mcp'               — kleron_task_* MCP tools
   * - 'none'
   */
  taskSource: 'native-task-tools' | 'todo-list' | 'mcp' | 'none'
  /** Text-marker fallback grammar for tool-less models. Spec'd in v1; implementation deferred. */
  usesMarkerFallback: boolean
  /**
   * The brand can start a new session from another session's history without
   * continuing it: Claude `--resume <id> --fork-session`, Kiro ACP `session/fork`.
   * Codex's `fork` is TUI-only and Cursor has none, so they leave this unset.
   */
  sessionFork?: boolean
  /**
   * A new process can continue a finished session by its id, so a reply to a
   * Familiar request resumes the supervisor's session: Claude `--resume <id>`,
   * Kiro ACP `session/load`, the HTTP loop's kept history (in memory, so not
   * across an app restart).
   */
  sessionResume?: boolean
  /**
   * A live session takes another user turn in the same process, including
   * right after an interrupt, so an owner instruction can steer a running
   * Familiar run (spec-familiar-summary §4.5). Unless the brand also has
   * `steerBetweenTools`, the instruction is the next turn, and `interrupt`
   * ends the live one first. Claude's stream-json session, Kiro's ACP session,
   * Cursor's resumed turns, the HTTP loop.
   */
  liveSteer?: boolean
  /**
   * The session takes an owner instruction into the turn in flight, before
   * its next model call: the in-process HTTP loop, between tool calls.
   */
  steerBetweenTools?: boolean
  /**
   * The selected model accepts image input, so tool-result images (screenshots)
   * can be fed back to it. Set per model by the http-agentic probe; absent on
   * the static brand descriptors.
   */
  visionInput?: boolean
  /**
   * How a live session compacts its context on request (spec-chat-compaction
   * CC4): `'slash'` sends `/compact [focus]` as a turn (Claude, Antigravity);
   * `'native'` is a transport request that takes no focus (Codex App Server
   * `thread/compact/start`); `'kleron'` is Kleron's own checkpoint compactor,
   * which takes a focus (the HTTP brands, CC5). Unset: no manual compaction
   * (Cursor, Kiro, Muse).
   */
  manualCompact?: 'slash' | 'native' | 'kleron'
  /**
   * The session exposes a native review turn (Codex App Server `review/start`),
   * surfaced in the composer's `/` menu as `/review`.
   */
  nativeReview?: boolean
  /**
   * The brand can resume an existing session id under a different model id
   * (e.g. Claude `--resume <id> --model <new>`). Verified per CLI before enabling.
   */
  resumeAcrossModels?: boolean
}

/** One Kleron-managed widget companion MCP endpoint attached to a session (WS55-7). */
export interface WidgetMcpEndpoint {
  widgetId: string
  /** Managed MCP server name (`widget-<id>`). */
  serverName: string
  /** Unambiguous attribution string (`widget:<id>`). */
  attribution: string
  /** Path-token streamable-HTTP URL (`http://127.0.0.1:<port>/mcp/<sessionToken>/widget/<id>`). */
  url: string
  /** Header-auth streamable-HTTP URL (`http://127.0.0.1:<port>/mcp/widget/<id>`). */
  headerAuthUrl: string
}

/** A live endpoint of the internal Kleron MCP server, scoped to one conversation. */
export interface KleronMcpEndpoint {
  /** Full streamable-HTTP URL, e.g. `http://127.0.0.1:<port>/mcp/<sessionToken>`. */
  url: string
  port: number
  /** Per-conversation token embedded in the URL path. */
  sessionToken: string
  /** Same token, honored as `Authorization: Bearer` (Codex `bearer_token_env_var` path). */
  bearerToken: string
  /**
   * Token-free URL, e.g. `http://127.0.0.1:<port>/mcp`. The bridge resolves the
   * session from `Authorization: Bearer <bearerToken>` alone, so a brand that
   * can send the header (Codex, via env) keeps the token off its argv (WS38-4).
   */
  headerAuthUrl: string
  /**
   * Path to a `--mcp-config` JSON file (mode 0600) under `<userData>/mcp`.
   * Always set for Claude, so the token never rides on its argv (WS38-4).
   */
  configFilePath?: string
  /** Active Kleron-managed widget companion MCP servers scoped to this session (WS55-7). */
  widgetServers?: WidgetMcpEndpoint[]
}

export interface McpInjectionRecipe {
  kind: 'claude-mcp-config' | 'codex-config-overrides' | 'cursor-mcp-plugin' | 'none'
  /** Extra argv appended at spawn. Pure — caller provides a live endpoint. */
  buildArgs(endpoint: KleronMcpEndpoint): string[]
  /** Env vars merged into the spawn env (e.g. KLERON_MCP_TOKEN for Codex). */
  buildEnv?(endpoint: KleronMcpEndpoint): Record<string, string>
}

/**
 * How a brand's shell commands reach Kleron's command gate before they run —
 * the shell-policy analogue of `McpInjectionRecipe`. Every wire reduces to the
 * same request (`command`, `cwd`) and the same allow/deny decision; only the
 * transport differs:
 * - 'in-process'        — Kleron runs or brokers the shell itself (the
 *                         HTTP-agentic `bash` tool, Antigravity's interaction
 *                         handler), so it gates in the same process.
 * - 'pretooluse-hook'   — Claude-compatible `PreToolUse` hook (Claude, Codex).
 * - 'before-shell-hook' — Cursor's `beforeShellExecution` hook.
 */
export type ShellGateWire = 'in-process' | 'pretooluse-hook' | 'before-shell-hook'

/**
 * Every hook dialect the gate script relays. A Familiar run's Cursor plugin
 * adds two to Cursor's shell hook (spec-familiar §14.1):
 * - 'cursor-pre-tool-hook' — Cursor's `preToolUse`, which sees every tool.
 * - 'before-mcp-hook'      — Cursor's `beforeMCPExecution`, which names the MCP server.
 * - 'agy-pretooluse-hook'  — agy's `PreToolUse` (`.agents/hooks.json`), which
 *                            sees every tool under `agy acp` (WS40-8).
 */
export type GateHookWire =
  | Exclude<ShellGateWire, 'in-process'>
  | 'cursor-pre-tool-hook'
  | 'before-mcp-hook'
  | 'agy-pretooluse-hook'

/**
 * What a hook covers: `shell` for a delegate (its command policy), `tools`
 * for a Familiar run, whose PolicyGate decides every tool call.
 */
export type GateHookScope = 'shell' | 'tools'

/** Seconds a CLI waits on the gate hook. Above the relay's own 10 s deadline, below every CLI default. */
export const GATE_HOOK_TIMEOUT_S = 30

/** The hook a CLI runs for one spawn: Kleron's gate script, ready to execute. */
export interface ShellHookInvocation {
  /** Command line that runs the gate script for one wire (paths already quoted). */
  command(wire: GateHookWire): string
  /** Kleron-owned directory the recipe's `buildFiles` are written into. */
  hookDir: string
  scope: GateHookScope
}

export interface ShellGateRecipe {
  wire: ShellGateWire
  /**
   * The hook a `tools`-scope run uses when it differs from `wire`: agy gates a
   * delegate's shell in-process, but a gated run needs its `PreToolUse` hook.
   */
  toolWire?: GateHookWire
  /** Extra argv that registers the hook for one spawn. Pure. */
  buildArgs?(hook: ShellHookInvocation): string[]
  /** Files to write under `hook.hookDir` before the spawn, keyed by relative path. Pure. */
  buildFiles?(hook: ShellHookInvocation): Record<string, string>
  /**
   * Files to write under the run's working directory, keyed by relative path,
   * for a CLI that only reads hooks from its workspace (agy). Each file's top
   * folder is added to `.git/info/exclude`, and the files are removed when the
   * hook closes. Pure.
   */
  buildWorkspaceFiles?(hook: ShellHookInvocation): Record<string, string>
}

/** Shared recipe for brands whose shell Kleron runs in-process. */
export const IN_PROCESS_SHELL_GATE: ShellGateRecipe = { wire: 'in-process' }

export interface KleronAgentAdapter {
  brand: AgentBrand
  /** Capability gating parity with BRAND_CAPABILITY; absent for ollama (model-gated). */
  capabilityId?: CapabilityId
  parser: ParserKind
  capabilities: AdapterCapabilities
  mcpInjection: McpInjectionRecipe
  /** How this brand's shell commands are put through Kleron's command gate. */
  shellGate: ShellGateRecipe
  /**
   * Prompt block prepended to the outgoing user turn when the conversation is
   * in plan mode and `capabilities.planFlow === 'emulated'`.
   */
  buildPlanPrompt?(ctx: { projectPath: string }): string
  /** Present iff `capabilities.usesMarkerFallback`. */
  markerGrammar?: MarkerGrammarSpec
}

/** Shared no-op injection recipe for brands without MCP attachment. */
export const NO_MCP_INJECTION: McpInjectionRecipe = {
  kind: 'none',
  buildArgs: () => []
}
