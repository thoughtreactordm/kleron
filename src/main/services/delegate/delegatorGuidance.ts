// delegatorGuidance.ts — canonical delegator steering text, shared by every
// brand session that can attach Kleron's kleron_delegate/kleron_delegate_await
// MCP tools, so the wording and the `agents.delegator.assertiveness` gating
// stay in one place instead of each brand hardcoding its own (Golden Rule 1).
// Electron-import-free, like `delegateId.ts` next to it, so both brands' unit
// tests stay vitest-safe.
//
// A model weights a system-prompt instruction far more than a lone MCP tool
// description, and left to its own priors reads large content itself or
// spawns a native subagent instead of the (cheaper) Kleron delegator — hence
// this steer exists at all. It scales with `agents.delegator.assertiveness`:
// `suggest` injects nothing (tool descriptions only, never call this for that
// level), `encourage`/`insist` are brand-agnostic (they only cite the delegate
// tools by name). `force` is NOT brand-agnostic: Claude's `force` rung also
// disables its native `Task` tool at spawn (`--disallowedTools Task`, see
// ClaudeStreamSessionService.start()), so Claude's wording can truthfully
// claim that tool is unavailable. Antigravity has no equivalent kill switch
// for its native `invoke_subagent` tool, so Antigravity's `force` steers away
// from it by instruction only, without the (false) "disabled" claim.

import fs from 'fs'
import path from 'path'
import type { DelegatorAssertiveness } from '../../../shared/settings/types'
import type { RoutingProfileSummary } from '../../../shared/delegate/route'

export type { DelegatorAssertiveness }

export interface DelegatorGuidanceOptions {
  /**
   * Name of a native subagent-spawning tool this session ALSO disables
   * alongside the guidance text (Claude passes `'Task'`; Antigravity passes
   * nothing since `invoke_subagent` is never disabled). Only read at the
   * `force` level.
   */
  disabledNativeSubagentTool?: string
  /**
   * `agents.delegator.router.enabled`: append the steer to omit `model` and
   * let the router pick (WS23-8). Off → the text is byte-identical to before.
   */
  routerEnabled?: boolean
  /**
   * The routing profiles, when the router is on. With more than one, the steer
   * lists them so the agent can pass `profile`; one (or none) adds nothing.
   */
  routingProfiles?: RoutingProfileSummary[]
  /** Optional wiki doc name (verified to exist on disk when wiki is enabled). */
  playbookWikiDoc?: string
}

/** Normalize a configured wiki doc name (trim, POSIX slashes, strip `.md`), returning null if empty or unsafe. */
export function normalizePlaybookWikiDoc(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim().replace(/\\/g, '/').replace(/\.md$/i, '')
  if (
    !trimmed ||
    trimmed.includes('\0') ||
    trimmed.startsWith('/') ||
    /^[A-Za-z]:/.test(trimmed) ||
    path.isAbsolute(trimmed)
  ) {
    return null
  }
  const segments = trimmed.split('/')
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) return null
  return segments.join('/')
}

export function delegationPlaybookGuidance(docName: string): string {
  return (
    `This project has a delegation playbook in the wiki ("${docName}"). ` +
    `Before dispatching kleron_delegate jobs, read it with kleron_wiki_read({ name: "${docName}" }) ` +
    'and follow its rules.'
  )
}

/**
 * True when `.kleron/wiki/<docName>.md` exists under any of the candidate
 * project roots (also checking the parent repo of a `.claude/worktrees/<name>`
 * isolation worktree). Synchronous so `sessionSteer` stays sync.
 */
export function delegationPlaybookExists(
  rawDocName: string | undefined,
  roots: readonly (string | undefined)[]
): boolean {
  const docName = normalizePlaybookWikiDoc(rawDocName)
  if (!docName) return false
  const segments = docName.split('/')
  const relFile = [...segments.slice(0, -1), `${segments[segments.length - 1]}.md`]
  const candidates = new Set<string>()
  for (const root of roots) {
    if (!root) continue
    const clean = root.replace(/[\\/]+$/, '') || root
    candidates.add(clean)
    const wt = clean.match(/^(.*)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+$/)
    if (wt?.[1]) candidates.add(wt[1])
  }
  for (const root of candidates) {
    try {
      if (fs.existsSync(path.join(root, '.kleron', 'wiki', ...relFile))) return true
    } catch {
      // unreadable root — try next
    }
  }
  return false
}

const ENCOURAGE_GUIDANCE =
  'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await). ' +
  'For read-and-digest work — reading, summarizing, extracting from, or searching large files, ' +
  'docs, logs, or directories — prefer calling kleron_delegate to run it on a cheaper model and ' +
  'await the result, INSTEAD OF reading that content yourself or spawning a subagent. It keeps ' +
  'the raw content out of your context and costs a fraction of doing it yourself. Preload the ' +
  'relevant files/wikiDocs on the call. Reserve your own reading and subagents for work that ' +
  'genuinely needs your full capability (reasoning, writing code, multi-step judgment).'

const INSIST_GUIDANCE =
  'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await). You MUST ' +
  'route read-and-digest work — reading, summarizing, extracting from, or searching large files, ' +
  'docs, logs, or directories — through kleron_delegate: preload the relevant files/wikiDocs, ' +
  'call it to run on a cheaper model, then await the result. Do NOT read that content yourself ' +
  'and do NOT spawn a subagent for it — that wastes your context and costs far more. Reserve ' +
  'your own reading and subagents ONLY for work that genuinely needs your full capability ' +
  '(reasoning, writing code, multi-step judgment).'

/** `force` wording when a native subagent tool is disabled alongside it (Claude, byte-identical to the pre-move text). */
function forceGuidanceDisabled(toolName: string): string {
  return (
    'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await), and your ' +
    `native subagent (${toolName}) tool is DISABLED — kleron_delegate is your only way to offload work. ` +
    'You MUST route all read-and-digest work — reading, summarizing, extracting from, or searching ' +
    'large files, docs, logs, or directories — through kleron_delegate: preload the relevant ' +
    'files/wikiDocs, call it to run on a cheaper model, then await the result. Do NOT read that ' +
    'content yourself — it wastes your context and costs far more. Reserve your own reading ONLY ' +
    'for work that genuinely needs your full capability (reasoning, writing code, multi-step judgment).'
  )
}

/** `force` wording when the native subagent tool stays available (Antigravity's `invoke_subagent`). */
const FORCE_GUIDANCE_AVAILABLE =
  'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await). You MUST route ' +
  'all read-and-digest work — reading, summarizing, extracting from, or searching large files, docs, ' +
  'logs, or directories — through kleron_delegate: preload the relevant files/wikiDocs, call it to run ' +
  'on a cheaper model, then await the result, INSTEAD OF your native subagent tool or reading that ' +
  'content yourself. Do NOT read that content yourself — it wastes your context and costs far more. ' +
  'Reserve your own reading and your native subagent tool ONLY for work that genuinely needs your ' +
  'full capability (reasoning, writing code, multi-step judgment).'

/**
 * Appended when smart routing is on. An orchestrator left to its priors names
 * a model on every call, which bypasses the router entirely.
 */
const ROUTER_GUIDANCE =
  'Smart routing is ON: call kleron_delegate WITHOUT `model` and Kleron picks a model sized to ' +
  'the task (and retries once on a stronger one if it fails). Steer it with optional hints ' +
  'instead: `taskClass` (read-digest | search | codegen | review | writing | reasoning), ' +
  '`minTier`/`maxTier` (local | cheap | standard | strong) and `needs` (write | vision | ' +
  'long-context). Pass `model` only when the user asked for a specific one.'

const WRITE_OPT_IN =
  "Pass needs: ['write'] when the delegate should author files; without it the delegate is read-only."

/**
 * The steering engine's one sentence: declare the job kind (or omit it and let
 * Kleron infer); Kleron enforces tool surface, runtime and clauses.
 */
const STEERING_GUIDANCE =
  'Pass `jobKind` (digest | patch | sweep | greenfield | rework | review) on kleron_delegate ' +
  'when you know the shape — or omit it and Kleron infers the kind; call kleron_delegate_plan ' +
  'when unsure. Kleron enforces the rest (toolless digests, shell off unless needs includes ' +
  "'shell', runtime defaults, prompt clauses, post-write gates)."

/** Lists the routing profiles an agent can pick from with `profile`. */
function routingProfilesGuidance(profiles: RoutingProfileSummary[]): string {
  const lines = profiles.map((p) => {
    const tag = p.isDefault ? ' (the default)' : ''
    return `"${p.name}"${tag}${p.description.trim() ? `: ${p.description.trim()}` : ''}`
  })
  return (
    'Routing profiles: pass `profile` to route through one other than the default when it fits ' +
    `the task better, and omit it otherwise. ${lines.join('; ')}.`
  )
}

/**
 * The steer text for one assertiveness level. Never call this for `suggest`
 * — that level injects nothing, by design, at every call site.
 */
export function delegatorGuidance(
  level: Exclude<DelegatorAssertiveness, 'suggest'>,
  opts: DelegatorGuidanceOptions = {}
): string {
  const base =
    level === 'encourage'
      ? ENCOURAGE_GUIDANCE
      : level === 'insist'
        ? INSIST_GUIDANCE
        : opts.disabledNativeSubagentTool
          ? forceGuidanceDisabled(opts.disabledNativeSubagentTool)
          : FORCE_GUIDANCE_AVAILABLE
  const playbookDoc = normalizePlaybookWikiDoc(opts.playbookWikiDoc)
  const playbookSuffix = playbookDoc ? ` ${delegationPlaybookGuidance(playbookDoc)}` : ''
  if (!opts.routerEnabled) return `${base} ${WRITE_OPT_IN} ${STEERING_GUIDANCE}${playbookSuffix}`
  const profiles = opts.routingProfiles ?? []
  const steered =
    profiles.length > 1
      ? `${base} ${ROUTER_GUIDANCE} ${routingProfilesGuidance(profiles)}`
      : `${base} ${ROUTER_GUIDANCE}`
  return `${steered} ${WRITE_OPT_IN} ${STEERING_GUIDANCE}${playbookSuffix}`
}
