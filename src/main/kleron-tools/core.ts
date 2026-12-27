// core.ts — the Kleron tool contract: the per-consumer context, the tool shape,
// `defineTool`, and the result/decision helpers every domain file shares.
//
// The registry (./index) is the single source of truth for the Kleron MCP tool
// family. Consumed by BOTH:
//   • KleronMcpService.buildServerFor — registers each gated tool on the MCP
//     server CLI brands (Claude/Codex/Cursor/Antigravity) attach to per spawn; and
//   • the in-process http-agentic dispatcher/catalog — exposes the same tools to
//     the Ollama/OpenRouter/Kimi tool loop, with no CLI in the path.
//
// Each tool's handler is brand-agnostic: it touches only the services
// (kanban/wiki/workstream/preview) plus a small `KleronToolContext` the consumer
// supplies (emit a StreamEvent, request a blocking decision via the interaction
// broker, identify the conversation). Tool invocations therefore emit the EXACT
// same StreamEvent shapes regardless of consumer, so every rich-UI card (plan /
// question / task / diff / permission) lights up unchanged. See
// [[kra-runtime-design]] Q5/Q6.

import { z } from 'zod'
import { INTERACTION_DETACHED_MESSAGE, type StreamEvent } from '../../shared/streamEvents'
import type { AgentBrand } from '../../shared/adapters/types'
import type { PermissionDecision } from '../services/ClaudeStreamSession'
import type { ToolResult } from './toolResult'
import type { KleronToolGateInput } from './gate'
import { getPmRoot } from '../services/projectState'
import { chatDbRouter } from '../services/chatDbRouting'
import { resolveHubSpace } from './spaces'
import { kanbanServiceFor, type KanbanService } from '../services/KanbanService'
import { WikiService, wikiService } from '../services/WikiService'
import { WorkstreamService, workstreamService } from '../services/WorkstreamService'
import {
  ArtifactStoreService,
  artifactStoreService
} from '../services/artifacts/ArtifactStoreService'

export function slog(event: string, meta?: Record<string, unknown>): void {
  console.log(`[KleronTools] ${JSON.stringify({ event, ts: Date.now(), ...meta })}`)
}

// ── Per-consumer context ───────────────────────────────────────────────────

/**
 * Everything a tool handler needs that differs between the MCP server (CLI
 * brands) and the in-process http loop. The services themselves are imported
 * directly — only emission, the blocking-decision dance, and the conversation
 * identity vary per consumer.
 */
export interface KleronToolContext {
  conversationId: string
  brand: AgentBrand
  /**
   * The PM root (owner of `.kleron/` and `chat.db`) this session's tools act on.
   * Unset → the window's open project, which is every interactive chat. Resolve
   * it through `toolRoot` and the `*For(ctx)` service helpers below.
   */
  projectRoot?: string
  /**
   * A chat's own space's PM root, pinned when its session started (WS35-9).
   * Its tools act on it only while it isn't the visible space; on screen, the
   * chat is unbound like before. Unset for a Hub chat. Read it through
   * `boundRoot` and `toolRoot`, never directly.
   */
  spaceRoot?: string
  /**
   * A Hub-scope chat (spec-hub H30), which has no space of its own. Its
   * space-scoped tools take a `space` argument, resolved into `spaceRoot` for
   * the call, and nothing falls back to the visible space. Never set for a
   * bound run. Set it with `chatToolScope`.
   */
  hub?: boolean
  /** The session's working directory (its worktree when bound). */
  cwd?: string
  /**
   * Aborted if the caller drops or cancels the tool request before the response
   * is handed over (e.g. MCP HTTP disconnect or protocol cancellation).
   */
  signal?: AbortSignal
  /** Emit a synthetic StreamEvent (buffered for one-shot MCP, broadcast for http). */
  emit(partial: Omit<StreamEvent, 'agentId' | 'timestamp'>): void
  /**
   * Surface a blocking permission/interaction card and resolve to the user's
   * decision. Throws InteractionBusyError when another interaction is already
   * pending (no card is shown). Throws on timeout/cancellation after
   * broadcasting the cancel so the renderer drops the now-dead card. Both
   * consumers wire this to `kleronMcpInteractionBroker`; they differ only in
   * how the card is emitted and which sessionToken scopes cancellation.
   */
  requestDecision(req: {
    toolName: string
    toolInput: Record<string, unknown>
    message: string
  }): Promise<PermissionDecision>
}

// ── Project binding (WS31-5) ─────────────────────────────────────────────────

type BindingCtx = Pick<KleronToolContext, 'projectRoot' | 'spaceRoot' | 'hub'>

/**
 * How a chat session's tools are scoped, decided when it starts: a run's
 * `projectRoot` binds it outright; otherwise a space chat pins its own space
 * (WS35-9) and a Hub chat gets `hub` (H30).
 */
export function chatToolScope(opts: { conversationId: string; projectRoot?: string }): {
  spaceRoot?: string
  hub: boolean
} {
  if (opts.projectRoot) return { hub: false }
  const hub = chatDbRouter.isHubChat(opts.conversationId)
  return hub ? { hub } : { spaceRoot: chatDbRouter.spaceRootOf(opts.conversationId), hub }
}

/**
 * The root a call is bound to away from the visible space, or undefined when it
 * acts on the visible space with its window-side effects (broadcasts, opening
 * an artifact, the preview nudge). A run's `projectRoot` always binds. A chat's
 * `spaceRoot` binds only while its space is hidden (WS35-9), so a chat on
 * screen behaves exactly as an unbound one. A Hub chat's named space always
 * binds: the Hub has no window-side effects to keep.
 */
export function boundRoot(ctx: BindingCtx): string | undefined {
  if (ctx.projectRoot) return ctx.projectRoot
  const space = ctx.spaceRoot
  if (ctx.hub) return space
  return space && space !== getPmRoot() ? space : undefined
}

/**
 * The PM root a tool call resolves against: the bound root, else the visible
 * space's. A Hub chat that hasn't named a space gets null, never the visible
 * space's (H30).
 */
export function toolRoot(ctx: BindingCtx): string | null {
  if (ctx.hub) return ctx.spaceRoot ?? null
  return boundRoot(ctx) ?? getPmRoot()
}

/** The refusal for a Hub chat reaching a project service without naming a space. */
export const HUB_NEEDS_SPACE =
  "This is a Hub chat, so it has no space of its own and this tool can't act here. " +
  'Use a board or wiki tool with "space", or open the space and ask there.'

/** The services' root: `boundRoot`, except that a Hub chat must have named a space. */
function serviceRoot(ctx: BindingCtx): string | undefined {
  if (ctx.hub && !ctx.spaceRoot) throw new Error(HUB_NEEDS_SPACE)
  return boundRoot(ctx)
}

// Bound sessions get a fresh instance per call, never a re-pointed singleton.
// A fresh WikiService on a live space's PM root still reads that root's shared
// link cache, which the space's own watcher keeps fresh (WS35-10); any other
// root, an inactive space's included (H33), builds its index per instance.

export function workstreamsFor(ctx: BindingCtx): WorkstreamService {
  const root = serviceRoot(ctx)
  return root ? workstreamService.forRoot(root) : workstreamService
}

export function kanbanFor(ctx: BindingCtx): KanbanService {
  return kanbanServiceFor(serviceRoot(ctx))
}

export function wikiFor(ctx: BindingCtx): WikiService {
  const root = serviceRoot(ctx)
  return root ? new WikiService(() => root) : wikiService
}

export function artifactsFor(ctx: BindingCtx): ArtifactStoreService {
  const root = serviceRoot(ctx)
  return root ? new ArtifactStoreService(() => root) : artifactStoreService
}

// ── Result + error helpers (mirror the former module helpers) ────────────────

export function textResult(text: string, isError = false): ToolResult {
  return { content: text, isError }
}

export function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Standard "user declined a gated tool" result, optionally carrying feedback. */
export function declined(action: string, message?: string): ToolResult {
  return textResult(
    `The user declined to ${action}.${message ? ` Feedback: ${message}` : ''}`,
    true
  )
}

/**
 * Wrap `ctx.requestDecision` so tool handlers stay flat: returns the decision, or
 * an `{ error }` result when the broker times out / is cancelled.
 */
export async function gateOr(
  ctx: KleronToolContext,
  toolName: string,
  toolInput: Record<string, unknown>,
  message: string
): Promise<{ allowed: boolean; message?: string } | { error: ToolResult }> {
  try {
    const decision = await ctx.requestDecision({ toolName, toolInput, message })
    return { allowed: decision.behavior === 'allow', message: decision.message }
  } catch (err) {
    // A detach is not a failure — the approval card is still on screen. Hand
    // back the wait-and-stop instruction as a normal result so the model
    // reports back instead of retrying into an INTERACTION_BUSY refusal.
    if (isDetached(err)) return { error: textResult(INTERACTION_DETACHED_MESSAGE) }
    return { error: textResult(errMessage(err), true) }
  }
}

/** True for the broker's "tool call released, card still live" rejection. */
export function isDetached(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'INTERACTION_DETACHED'
}

// ── Tool definition ──────────────────────────────────────────────────────────

export interface KleronTool {
  name: string
  description: string
  /**
   * Description built at advertise time (each MCP server build, each
   * HTTP-agentic turn) instead of the static `description`: for tools whose
   * guidance depends on live state, e.g. the delegate ids Kleron can run now.
   * Must be synchronous and cheap — read caches, never the network.
   */
  describe?(): string
  /** zod raw shape — the MCP `inputSchema` AND the source the catalog renders to JSON Schema. */
  inputSchema: z.ZodRawShape
  /** Append the bound-card lifecycle nudge to a successful result (reads/progress). */
  appendNudge?: boolean
  /** How the tool behaves in a Hub chat (spec-hub H30–H32); unset leaves it unchanged. */
  hubScope?: HubScope
  /** Whether to expose this tool given the effective capabilities + settings. */
  gate(g: KleronToolGateInput): boolean
  handler(args: Record<string, unknown>, ctx: KleronToolContext): Promise<ToolResult>
}

/**
 * A space-scoped tool in a Hub chat. `read` and `write` add the `space`
 * argument a Hub chat must pass (H30); `write` also needs the space live
 * (H33). `refuse` keeps the tool to space chats: deletes (H32), and tools that
 * reveal something in a space's window or work the chat's own card.
 */
export type HubScope = 'read' | 'write' | 'refuse'

const SPACE_ARG = z
  .string()
  .optional()
  .describe(
    'Hub chats only, where it is required: the id or name of the space to act on. ' +
      "A space's own chat ignores it."
  )

/**
 * Wrap a space-scoped handler for Hub chats. A space chat runs it as before,
 * minus any `space` it was passed. A Hub chat runs it on the named space, or
 * gets the refusal listing the spaces.
 */
function hubScoped(tool: KleronTool, scope: HubScope): KleronTool {
  const run = tool.handler
  return {
    ...tool,
    inputSchema: scope === 'refuse' ? tool.inputSchema : { ...tool.inputSchema, space: SPACE_ARG },
    async handler(args, ctx) {
      const { space, ...rest } = args
      if (!ctx.hub) return run(rest, ctx)
      if (scope === 'refuse') {
        return textResult(
          `${tool.name} isn't available in a Hub chat. Open the space and ask in its own chat.`,
          true
        )
      }
      const resolved = resolveHubSpace(typeof space === 'string' ? space : undefined, scope)
      if ('error' in resolved) return textResult(resolved.error, true)
      return run(rest, { ...ctx, spaceRoot: resolved.root })
    }
  }
}

/**
 * The description to advertise: the live one when the tool builds it. A
 * failing `describe` degrades to the static text rather than taking down the
 * whole tool list (every MCP server build and HTTP-agentic turn calls this).
 */
export function toolDescription(tool: KleronTool): string {
  if (!tool.describe) return tool.description
  try {
    return tool.describe() || tool.description
  } catch (err) {
    console.warn(`[kleron-tools] ${tool.name}.describe() failed: ${errMessage(err)}`)
    return tool.description
  }
}

/** Typed authoring helper — preserves per-tool arg typing while erasing to KleronTool. */
export function defineTool<S extends z.ZodRawShape>(spec: {
  name: string
  description: string
  describe?(): string
  inputSchema: S
  appendNudge?: boolean
  hubScope?: HubScope
  gate(g: KleronToolGateInput): boolean
  handler(args: z.infer<z.ZodObject<S>>, ctx: KleronToolContext): Promise<ToolResult>
}): KleronTool {
  const tool = spec as unknown as KleronTool
  return spec.hubScope ? hubScoped(tool, spec.hubScope) : tool
}
