/**
 * Kleron's behavioral contract for the Antigravity Cascade transport.
 *
 * [LIVE] Attach at `cascadeConfig.plannerConfig.promptSectionCustomizationConfig`
 * (field 41) on `SendUserCascadeMessage`. Do NOT attach under `customAgentSpec`:
 * that placement is rejected outright with HTTP 500 ("CustomAgentSpec is only
 * allowed to specify builtin_agent unless specified by or forwarded to an SDK
 * executable") and the turn never reaches the model. The field-41 placement is
 * accepted and demonstrably read — a canary token injected this way came back
 * in the model's reply.
 *
 * There is a second, on-disk `GEMINI.md`-file injection route (Cascade's
 * directory-based rules walk) that was researched but never confirmed live —
 * deliberately not ported here. This is the one proven route, which is also
 * why project rules (AGENTS.md) are still injected as a prompt section below
 * rather than assumed to reach the model on their own.
 *
 * `buildAntigravitySystemPrompt` is a pure request-shape builder: no fs, no
 * RPC, does not depend on the client. Loading AGENTS.md is real file I/O and
 * lives in `loadProjectRules` instead, so callers can do it once per session
 * (see `AntigravitySession.start()`) and hand this function an already-read
 * string — the turn path (`AntigravitySession.buildSystemPrompt`) never touches
 * the filesystem.
 */

import { promises as fs } from 'fs'
import * as path from 'path'
import {
  delegatorGuidance,
  type DelegatorAssertiveness
} from '../../services/delegate/delegatorGuidance'
import type { RoutingProfileSummary } from '../../../shared/delegate/route'

export interface CascadePromptSection {
  title: string
  content: string
}

export interface AppendPromptSectionsConfig {
  appendPromptSections: CascadePromptSection[]
}

/**
 * Read the project's AGENTS.md, off the turn path. Best-effort: a missing
 * file or any read error (permissions, a directory instead of a file, ...)
 * resolves to `undefined` rather than rejecting — the caller treats "no
 * project rules" as a normal, unremarkable state, not a failure to handle.
 */
export async function loadProjectRules(cwd: string): Promise<string | undefined> {
  // No workspace — a relative join would read whatever AGENTS.md sits in the
  // main process's own working directory.
  if (!cwd) return undefined
  try {
    return await fs.readFile(path.join(cwd, 'AGENTS.md'), 'utf8')
  } catch {
    return undefined
  }
}

export interface AntigravitySystemPromptOptions {
  /** Cached `loadProjectRules()` result — undefined if absent or not loaded yet. */
  projectRules: string | undefined
  delegatorEnabled: boolean
  delegatorAssertiveness: DelegatorAssertiveness
  /** `agents.delegator.router.enabled` — adds the omit-`model` steer. Absent = off. */
  delegatorRouterEnabled?: boolean
  /** The routing profiles the omit-`model` steer lists when there is more than one. */
  delegatorRoutingProfiles?: RoutingProfileSummary[]
  /**
   * Kleron's per-conversation MCP bridge server name, as issued by
   * `AntigravitySession.start()` — undefined when the bridge never attached
   * (agents.mcp.enabled off, or `issueSession` failed). Kleron's own tools,
   * including kleron_delegate, only reach a Cascade turn through that bridge,
   * so every tool mention and the delegator guidance gate on this — mentioning
   * them without it would reference tools that don't exist for this turn.
   * Project rules are not MCP-dependent and are NOT gated on this.
   */
  mcpServerName: string | undefined
  kleronToolNames?: string[]
  /** The experience-mode steer (WS24-4); MCP-gated like the tool explainer. */
  modeSteer?: string | null
}

/**
 * Behavioural steering drawn from the session 47f00c38 trace (WS21-11): an
 * agent that woke silently, ran an npx that blocked on stdin, and polled
 * tasks that were about to wake it anyway. Best-effort only -- the host-side
 * env (WS21-10, `headlessCommandEnv`) backs the npx rule, but only for a
 * language server Kleron spawned itself, not an attached IDE-owned one.
 */
const CASCADE_WORKING_RULES =
  '--- Working Rules ---\n' +
  '- When you resume after a background task, subagent or timer completes, and you told the user you would report back, write a short status message to the user BEFORE making any further tool calls.\n' +
  '- Never run a command that can stop and wait for input on stdin. Pass `--yes` to `npx`/`npm exec` only when you intend to install and run that exact package; without it an unknown package is refused, not installed. Never add `--yes`, `-y` or `--force` to get past a destructive confirmation (data loss, resets, deletes) -- ask the user instead.\n' +
  '- Background tasks and subagents wake you automatically when they finish; their result is posted back to you. Do not poll them with repeated status checks, and do not set a `schedule` timer just to check on them. Use `schedule` only for a genuinely delayed action.'

/**
 * Compose the additive context appended to Cascade's own built-in agent
 * prompt. Returns `undefined` when there is nothing worth sending (no MCP
 * bridge and no project rules) — mirrors the pre-existing contract of
 * `AntigravitySession.buildSystemPrompt`, which only calls `runTurn()`'s
 * `systemPrompt` param when this returns a value.
 */
export function buildAntigravitySystemPrompt(
  opts: AntigravitySystemPromptOptions
): string | undefined {
  const sections: string[] = []

  if (opts.mcpServerName) {
    const toolsSentence =
      opts.kleronToolNames && opts.kleronToolNames.length > 0
        ? `Available Kleron MCP tools: ${opts.kleronToolNames.map((name) => `\`${name}\``).join(', ')}.`
        : 'Available MCP tools include `kleron_ask_user`, `kleron_delegate`, `kleron_wiki_*`, and `kleron_kanban_*`.'

    sections.push(
      toolsSentence +
        '\n' +
        `The MCP tool group named "${opts.mcpServerName}" is Kleron's own bridge - use those tools ` +
        `when the user's request calls for managing this project's kanban board, wiki, or other ` +
        `Kleron-specific project state.` +
        '\n' +
        'If a Kleron tool you need does not appear in your tool list, say so plainly and ask the user to resend their message. Never substitute a different tool for it: do not use invoke_subagent, grep or shell commands in place of kleron_delegate or another Kleron tool, and never claim a substitute does the same thing.'
    )

    if (opts.modeSteer) sections.push(opts.modeSteer)

    if (opts.delegatorEnabled && opts.delegatorAssertiveness !== 'suggest') {
      sections.push(
        delegatorGuidance(opts.delegatorAssertiveness, {
          // Antigravity has no kill switch for its native `invoke_subagent`
          // tool (unlike Claude's `--disallowedTools Task` at 'force') — it
          // stays available, so the guidance must never claim it is disabled.
          disabledNativeSubagentTool: undefined,
          routerEnabled: opts.delegatorRouterEnabled,
          routingProfiles: opts.delegatorRoutingProfiles
        })
      )
    }
  }

  sections.push(CASCADE_WORKING_RULES)

  if (opts.projectRules) {
    sections.push('--- Project Rules (AGENTS.md) ---\n' + opts.projectRules)
  }

  if (sections.length === 0) return undefined
  return (
    'You are working inside Kleron, a local-first agentic workspace.\n' +
    'When referencing files in messages, always use workspace-relative paths (e.g. `src/file.ts` or `[file.ts](src/file.ts)`). Never use `file:///` URIs, absolute local filesystem paths, or URL-encoded paths.\n\n' +
    sections.join('\n\n')
  )
}

export function buildAppendPromptSectionsConfig(promptText: string): AppendPromptSectionsConfig {
  return { appendPromptSections: [{ title: 'Kleron', content: promptText }] }
}
