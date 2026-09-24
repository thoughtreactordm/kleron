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
}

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
    sections.push(
      'Available MCP tools include `kleron_ask_user`, `kleron_delegate`, `kleron_wiki_*`, and ' +
        '`kleron_kanban_*`.\n' +
        `The MCP tool group named "${opts.mcpServerName}" is Kleron's own bridge - use those tools ` +
        `when the user's request calls for managing this project's kanban board, wiki, or other ` +
        `Kleron-specific project state.`
    )

    if (opts.delegatorEnabled && opts.delegatorAssertiveness !== 'suggest') {
      sections.push(
        delegatorGuidance(opts.delegatorAssertiveness, {
          // Antigravity has no kill switch for its native `invoke_subagent`
          // tool (unlike Claude's `--disallowedTools Task` at 'force') — it
          // stays available, so the guidance must never claim it is disabled.
          disabledNativeSubagentTool: undefined,
          routerEnabled: opts.delegatorRouterEnabled
        })
      )
    }
  }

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
