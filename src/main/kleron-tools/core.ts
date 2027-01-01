// Kleron tool contract: the per-consumer context, the tool shape, `defineTool`, and the result and
// decision helpers. Handlers are brand-agnostic and emit the same StreamEvent shapes for both
// consumers: the MCP server (`KleronMcpService.buildServerFor`) and the http-agentic dispatcher.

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
import { hubVaultService } from '../services/HubVaultService'

export function slog(event: string, meta?: Record<string, unknown>): void {
  console.log(`[KleronTools] ${JSON.stringify({ event, ts: Date.now(), ...meta })}`)
}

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
   * A chat's own space's PM root, pinned when its session started. Its tools act on it only while
   * it isn't the visible space; on screen, the chat is unbound like before. Unset for a Hub chat.
   * Read it through `boundRoot` and `toolRoot`, never directly.
   */
  spaceRoot?: string
  /**
   * A Hub-scope chat, which has no space of its own. Its space-scoped tools take a `space`
   * argument, resolved into `spaceRoot` for the call, and nothing falls back to the visible space.
   * Never set for a bound run. Set it with `chatToolScope`.
   */
  hub?: boolean
  /** The session's working directory (its worktree when bound). */
  cwd?: string
  /**
   * Aborted if the caller drops or cancels the tool request before the response
   * is handed over (e.g. MCP HTTP disconnect or protocol cancellation).
   */
  signal?: AbortSignal
  /** The user started this call, so no agent reads the reply: news for the agent must wait. */
  startedByUser?: true
  /** Emit a synthetic StreamEvent (buffered for one-shot MCP, broadcast for http). */
  emit(partial: Omit<StreamEvent, 'agentId' | 'timestamp'>): void
  /**
   * Surfaces a blocking permission or interaction card and resolves to the user's decision. Throws
   * InteractionBusyError, with no card shown, only when another interaction is pending. Timeout and
   * cancel throw another error, after telling the renderer to drop the card.
   */
  requestDecision(req: {
    toolName: string
    toolInput: Record<string, unknown>
    message: string
  }): Promise<PermissionDecision>
}

type BindingCtx = Pick<KleronToolContext, 'projectRoot' | 'spaceRoot' | 'hub'>

/**
 * Decided when the session starts: a run's `projectRoot` binds it outright; otherwise a space chat
 * pins its own space and a Hub chat gets `hub`.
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
 * Undefined when a call acts on the visible space with its window-side effects (broadcasts,
 * opening an artifact, the preview nudge). A run's `projectRoot` always binds; a chat's
 * `spaceRoot` binds only while its space is hidden. A Hub chat's named space always binds.
 */
export function boundRoot(ctx: BindingCtx): string | undefined {
  if (ctx.projectRoot) return ctx.projectRoot
  const space = ctx.spaceRoot
  if (ctx.hub) return space
  return space && space !== getPmRoot() ? space : undefined
}

/**
 * The PM root a tool call resolves against: the bound root, else the visible space's. A Hub chat
 * that hasn't named a space gets null, never the visible space's.
 */
export function toolRoot(ctx: BindingCtx): string | null {
  if (ctx.hub) return ctx.spaceRoot ?? null
  return boundRoot(ctx) ?? getPmRoot()
}

export const HUB_NEEDS_SPACE =
  "This is a Hub chat, so it has no space of its own and this tool can't act here. " +
  'Use a board or wiki tool with "space", or open the space and ask there.'

/** The services' root: `boundRoot`, except that a Hub chat must have named a space. */
function serviceRoot(ctx: BindingCtx): string | undefined {
  if (ctx.hub && !ctx.spaceRoot) throw new Error(HUB_NEEDS_SPACE)
  return boundRoot(ctx)
}

// Bound sessions get a fresh instance per call, never a re-pointed singleton. A fresh WikiService
// on a live space's PM root still reads that root's shared link cache, which the space's watcher
// keeps fresh; any other root, an inactive space's included, builds its index per instance.

export function workstreamsFor(ctx: BindingCtx): WorkstreamService {
  const root = serviceRoot(ctx)
  return root ? workstreamService.forRoot(root) : workstreamService
}

export function kanbanFor(ctx: BindingCtx): KanbanService {
  return kanbanServiceFor(serviceRoot(ctx))
}

/** True when a Hub chat call targets the global Hub vault (no specific Space named). */
export function isHubVaultCtx(ctx: BindingCtx): boolean {
  return Boolean(ctx.hub && !ctx.spaceRoot)
}

export function wikiFor(ctx: BindingCtx): WikiService {
  if (isHubVaultCtx(ctx)) return hubVaultService.wiki
  const root = serviceRoot(ctx)
  return root ? new WikiService(() => root) : wikiService
}

export function artifactsFor(ctx: BindingCtx): ArtifactStoreService {
  if (isHubVaultCtx(ctx)) return hubVaultService.artifacts
  const root = serviceRoot(ctx)
  return root ? new ArtifactStoreService(() => root) : artifactStoreService
}

export function textResult(text: string, isError = false): ToolResult {
  return { content: text, isError }
}

export function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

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
  appendNudge?: boolean
  /** How the tool behaves in a Hub chat; unset leaves it unchanged. */
  hubScope?: HubScope
  gate(g: KleronToolGateInput): boolean
  handler(args: Record<string, unknown>, ctx: KleronToolContext): Promise<ToolResult>
}

/**
 * A space-scoped tool in a Hub chat.
 * - `read` / `write`: add a required `space` argument in Hub chats (`write` also needs the space live).
 * - `read-or-hub` / `write-or-hub`: add an optional `space` argument in Hub chats; omitting it (or
 *   passing `"hub"`) targets the global Hub vault (`~/.kleron/hub/`).
 * - `refuse`: keeps the tool to space chats (deletes, window-reveal tools, chat-bound card tools).
 */
export type HubScope = 'read' | 'write' | 'read-or-hub' | 'write-or-hub' | 'refuse'

const SPACE_ARG = z
  .string()
  .optional()
  .describe(
    'Hub chats only, where it is required: the id or name of the space to act on. ' +
      "A space's own chat ignores it."
  )

const SPACE_OR_HUB_ARG = z
  .string()
  .optional()
  .describe(
    'Hub chats only: optional id or name of a space to act on. Omit (or pass "hub") to use ' +
      "the global Hub vault (~/.kleron/hub/). A space's own chat ignores it."
  )

/**
 * Wrap a space-scoped handler for Hub chats. A space chat runs it as before,
 * minus any `space` it was passed. A Hub chat runs it on the named space, on
 * the Hub vault (for `*-or-hub`), or gets the refusal listing the spaces.
 */
function hubScoped(tool: KleronTool, scope: HubScope): KleronTool {
  const run = tool.handler
  const allowsHubVault = scope === 'read-or-hub' || scope === 'write-or-hub'
  const spaceArg = allowsHubVault ? SPACE_OR_HUB_ARG : SPACE_ARG
  const resolveMode: 'read' | 'write' =
    scope === 'write' || scope === 'write-or-hub' ? 'write' : 'read'
  return {
    ...tool,
    inputSchema: scope === 'refuse' ? tool.inputSchema : { ...tool.inputSchema, space: spaceArg },
    async handler(args, ctx) {
      const { space, ...rest } = args
      if (!ctx.hub) return run(rest, ctx)
      if (scope === 'refuse') {
        return textResult(
          `${tool.name} isn't available in a Hub chat. Open the space and ask in its own chat.`,
          true
        )
      }
      const spaceName = typeof space === 'string' ? space.trim() : ''
      if (allowsHubVault && (!spaceName || spaceName.toLowerCase() === 'hub')) {
        return run(rest, { ...ctx, spaceRoot: undefined })
      }
      const resolved = resolveHubSpace(spaceName || undefined, resolveMode)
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
