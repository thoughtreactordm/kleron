// ---------------------------------------------------------------------------
// Claude slash-command filtering, normalization, and local-command output
// ---------------------------------------------------------------------------
// Pure helpers used by ClaudeStreamParser to turn `system/init` and
// `system/commands_changed` into per-conversation `agent:commands` lists, and
// to extract `<local-command-stdout>` / `<local-command-stderr>` payloads from
// replayed user frames.

import type { AgentCommand } from '../../../shared/streamEvents'
import { stripAnsi } from '../../../shared/stripAnsi'

/**
 * Claude built-ins that are either terminal-only (meaningless or broken inside
 * Kleron's chat composer) or clash with controls Kleron owns itself (so CLI
 * state and Kleron's composer never disagree).
 *
 * Clashing commands Kleron handles directly (`/model`, `/effort`, `/rename`,
 * `/clear`, `/compact`) are exposed via Kleron's own `builtinCommands` in the
 * composer; hiding the clashing ones here ensures Claude's raw built-in never
 * leaks when a Kleron control is conditionally unavailable (e.g. `/effort` on
 * a model without effort, or `/rename` on an unsaved welcome draft).
 */
export const HIDDEN_CLAUDE_COMMANDS: ReadonlySet<string> = new Set([
  // Terminal / TUI-only
  'doctor',
  'heapdump',
  'reload-plugins',
  'reload-skills',
  'color',
  'focus',
  'send-to-project',
  'keybindings-help',
  'import',
  'auto-mode-setup',
  'design-consent',
  'design-revoke',
  'team-onboarding',
  'usage-credits',
  'extra-usage',
  'plugin-authoring',
  'workflow-launch-exec',
  // Clashing with Kleron's own composer / settings controls
  'model',
  'effort',
  'fast',
  'rename',
  'name',
  'mcp',
  'config',
  'settings',
  'output-style',
  'autocompact'
])

/**
 * Fallback descriptions used when Claude has only sent `system/init` (names
 * only, before `system/commands_changed` arrives or on older CLI versions).
 */
export const FALLBACK_CLAUDE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  init: 'Initialize a CLAUDE.md file with codebase documentation',
  review: 'Review the current diff, branch, or PR',
  'code-review': 'Review the current diff, branch, or PR',
  'security-review': 'Security review of pending changes on this branch',
  simplify: 'Review changed code for reuse, quality, and simplification',
  context: 'Show current context usage',
  usage: 'Show session cost and plan usage',
  cost: 'Show session cost and plan usage',
  recap: 'Generate a brief session recap',
  insights: 'Generate a report analyzing your Claude Code sessions',
  goal: 'Set a goal and keep working until it is met',
  agents: 'Manage subagents',
  'list-agents': 'List subagents and active sessions',
  loop: 'Run a prompt or command on a recurring interval',
  schedule: 'Create, list, or run scheduled tasks',
  debug: 'Diagnose issues in this session',
  verify: 'Verify a code change end-to-end',
  batch: 'Plan and run a large-scale change in parallel',
  'skill-doctor': 'Show unused loaded skills and context cost',
  ultrareview: 'Run a cloud review agent on this branch',
  'deep-research': 'Run multi-source deep research',
  'claude-api': 'Reference for the Claude API and Anthropic SDK',
  'workflow-authoring': 'Reference for writing workflow scripts',
  dataviz: 'Create charts, graphs, and dashboards',
  design: 'Connect or manage Claude Design projects',
  'design-sync': 'Sync a design system to Claude Design',
  run: 'Launch and drive this project app to verify changes',
  'run-skill-generator': 'Author or improve a project run skill',
  advisor: 'Consult a stronger model at key moments',
  'fewer-permission-prompts': 'Suggest allowlist rules from your transcripts',
  'claude-approvals': 'Configure Claude Approvals policy',
  'update-config': 'Configure Claude Code harness settings'
}

export interface ClaudeRichCommand {
  name: string
  description: string
  hint?: string
  builtin?: boolean
  aliases?: string[]
}

/** Whether a Claude slash-command name should be suppressed from the composer menu. */
export function isHiddenClaudeCommand(
  name: string,
  terminalCommands?: ReadonlySet<string>
): boolean {
  const trimmed = name.trim()
  if (!trimmed) return true
  // Internal server-launched commands (`__remote-workflow`) and TUI display
  // labels containing spaces (`notion:foo (MCP)`).
  if (trimmed.startsWith('__') || /\s/.test(trimmed)) return true
  const lower = trimmed.toLowerCase()
  if (HIDDEN_CLAUDE_COMMANDS.has(lower)) return true
  if (terminalCommands?.has(lower)) return true
  return false
}

/** Collapse multi-line descriptions to a single trimmed line for menu display. */
function cleanDescription(desc: string): string {
  return desc.replace(/\s+/g, ' ').trim()
}

/** Parse the `commands` array from a `system/commands_changed` frame. */
export function parseClaudeCommandsChanged(raw: unknown): ClaudeRichCommand[] {
  if (!Array.isArray(raw)) return []
  const out: ClaudeRichCommand[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec.name !== 'string') continue
    const name = rec.name.trim()
    if (!name) continue
    const description = typeof rec.description === 'string' ? cleanDescription(rec.description) : ''
    const rawHint = typeof rec.argumentHint === 'string' ? rec.argumentHint.trim() : ''
    const aliases = Array.isArray(rec.aliases)
      ? rec.aliases.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
      : undefined
    out.push({
      name,
      description,
      ...(rawHint ? { hint: rawHint } : {}),
      ...(typeof rec.builtin === 'boolean' ? { builtin: rec.builtin } : {}),
      ...(aliases?.length ? { aliases } : {})
    })
  }
  return out
}

/**
 * Build the filtered `AgentCommand[]` to emit on `agent:commands`.
 *
 * When `richCommands` (from `system/commands_changed`) is available, its
 * structured entries lead — giving plugin skills and built-ins their real
 * descriptions and argument hints — and any extra names from `initNames` not
 * already covered (by name or alias) are appended with fallback descriptions.
 * Before `commands_changed` arrives, `initNames` populates the menu immediately.
 */
export function buildClaudeAgentCommands(opts: {
  initNames: readonly string[]
  richCommands: readonly ClaudeRichCommand[]
  skillNames: ReadonlySet<string>
  terminalCommands: ReadonlySet<string>
}): AgentCommand[] {
  const { initNames, richCommands, skillNames, terminalCommands } = opts
  const out: AgentCommand[] = []
  const covered = new Set<string>()

  const isSkill = (name: string, aliases?: string[], builtin?: boolean): boolean => {
    if (skillNames.has(name.toLowerCase())) return true
    if (aliases?.some((a) => skillNames.has(a.toLowerCase()))) return true
    return builtin === false
  }

  for (const cmd of richCommands) {
    if (isHiddenClaudeCommand(cmd.name, terminalCommands)) {
      covered.add(cmd.name.toLowerCase())
      for (const a of cmd.aliases ?? []) covered.add(a.toLowerCase())
      continue
    }
    const lower = cmd.name.toLowerCase()
    if (covered.has(lower)) continue
    covered.add(lower)
    for (const a of cmd.aliases ?? []) covered.add(a.toLowerCase())

    const skill = isSkill(cmd.name, cmd.aliases, cmd.builtin)
    const description =
      cmd.description ||
      FALLBACK_CLAUDE_DESCRIPTIONS[lower] ||
      (skill ? 'Claude skill' : 'Claude command')
    out.push({
      name: cmd.name,
      description,
      ...(cmd.hint ? { hint: cmd.hint } : {}),
      kind: skill ? 'skill' : cmd.builtin ? 'builtin' : 'command'
    })
  }

  for (const rawName of initNames) {
    const name = rawName.trim()
    if (!name) continue
    const lower = name.toLowerCase()
    if (covered.has(lower)) continue
    covered.add(lower)
    if (isHiddenClaudeCommand(name, terminalCommands)) continue

    const skill = skillNames.has(lower)
    const description =
      FALLBACK_CLAUDE_DESCRIPTIONS[lower] || (skill ? 'Claude skill' : 'Claude command')
    out.push({
      name,
      description,
      kind: skill ? 'skill' : 'command'
    })
  }

  return out
}

export interface LocalCommandOutput {
  stdout?: string
  stderr?: string
}

const LOCAL_STDOUT_RE = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/g
const LOCAL_STDERR_RE = /<local-command-stderr>([\s\S]*?)<\/local-command-stderr>/g

/**
 * Extract `<local-command-stdout>` and `<local-command-stderr>` blocks from a
 * Claude replayed user message string. Strips ANSI escapes and trims whitespace.
 * Returns null when neither tag carries non-empty text.
 */
export function extractLocalCommandOutput(raw: string): LocalCommandOutput | null {
  const collect = (re: RegExp): string => {
    re.lastIndex = 0
    const parts: string[] = []
    let match: RegExpExecArray | null
    while ((match = re.exec(raw)) !== null) {
      const cleaned = stripAnsi(match[1]).trim()
      if (cleaned) parts.push(cleaned)
    }
    return parts.join('\n\n')
  }

  const stdout = collect(LOCAL_STDOUT_RE)
  const stderr = collect(LOCAL_STDERR_RE)
  if (!stdout && !stderr) return null
  return {
    ...(stdout ? { stdout } : {}),
    ...(stderr ? { stderr } : {})
  }
}
