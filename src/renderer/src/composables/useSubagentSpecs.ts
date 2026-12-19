/**
 * Pure parsing helpers for subagent-spawning tool calls (subagent visibility,
 * see docs/plans/subagent-visibility-all-brands.md). Given a tool-use's name +
 * input, `subagentSpecsFromToolUse` recognizes the three known shapes — Claude
 * native `Agent`/`Task`, `kleron_delegate`, and Antigravity `invoke_subagent` —
 * and normalizes each to a brand-neutral spec. Returns `[]` for every other
 * tool, so callers can use `.length` alone to decide whether a tool card needs
 * subagent rendering at all.
 *
 * No Vue reactivity here on purpose — these are plain functions over already-
 * resolved tool-use data, kept alongside the composables that DO use Vue state
 * only because this is where the chat components look for tool-part helpers
 * (see `useMessageSegments.ts`, `toolPartUi.ts`).
 */

import { cleanSubagentTitle } from './useSubagentStatus'
import type { SubagentStep } from '@shared/streamEvents'

/** One subagent a tool call spawned, as parsed from its (persisted) tool input. */
export interface SubagentSpec {
  /** Which subagent mechanism spawned this child. */
  source?: 'kleron-delegate' | 'codex-native' | 'claude-native' | 'antigravity-native'
  /** The exact prompt the parent gave this subagent. */
  prompt?: string
  /** Subagent type / role, e.g. `general-purpose` or an Antigravity role name. */
  role?: string
  model?: string
  /** A short human label for the spawn, when the tool input carries one (e.g. Claude's `description`). */
  label?: string
}

const KLERON_DELEGATE_NAME = /(?:^|__)kleron_delegate$/
const INVOKE_SUBAGENT_NAME = /(?:^|_)invoke_subagent$/

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** First defined string among several possibly-cased keys (Antigravity payloads observed in both). */
function pickStr(obj: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const v = str(obj[key])
    if (v !== undefined) return v
  }
  return undefined
}

/** Parse Antigravity's `Subagents` arg — observed as a JSON string, but tolerate a real array too. */
function parseAntigravitySubagents(raw: unknown): SubagentSpec[] {
  let list: unknown = raw
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(list)) return []

  const specs: SubagentSpec[] = []
  for (const item of list) {
    const o = asRecord(item)
    const spec: SubagentSpec = {
      source: 'antigravity-native',
      prompt: pickStr(o, 'Prompt', 'prompt', 'InitialPrompt', 'initialPrompt'),
      role: pickStr(o, 'Role', 'role', 'TypeName', 'typeName'),
      model: pickStr(o, 'Model', 'model'),
      label: pickStr(o, 'Label', 'label', 'Name', 'name')
    }
    if (spec.prompt || spec.role || spec.model || spec.label) specs.push(spec)
  }
  return specs
}

/**
 * Normalize a tool-use into the subagent(s) it spawned, or `[]` when the tool
 * doesn't spawn agents. Defensive about casing/shape since only one real
 * capture (`{"Subagents":"[{\"Model\":\"inherit\",\"Prompt\":\"...\"}]"}`) has
 * been observed live for Antigravity.
 */
export function subagentSpecsFromToolUse(
  toolName: string | undefined,
  toolInput: unknown
): SubagentSpec[] {
  if (!toolName) return []
  const input = asRecord(toolInput)

  if (toolName === 'codex_spawn_agent' || toolName === 'Agent' || toolName === 'Task') {
    const spec: SubagentSpec = {
      source: toolName === 'codex_spawn_agent' ? 'codex-native' : 'claude-native',
      prompt: str(input.prompt),
      role: str(input.subagent_type),
      model: str(input.model),
      label: str(input.description)
    }
    return spec.prompt || spec.role || spec.model || spec.label ? [spec] : []
  }

  if (isDelegateToolName(toolName)) {
    const prompt = str(input.prompt)
    const spec: SubagentSpec = {
      source: 'kleron-delegate',
      prompt,
      model: str(input.model),
      label: str(input.label) ?? cleanSubagentTitle(prompt)
    }
    return spec.prompt || spec.model || spec.label ? [spec] : []
  }

  if (INVOKE_SUBAGENT_NAME.test(toolName)) {
    return parseAntigravitySubagents(input.Subagents ?? input.subagents)
  }

  return []
}

/** True when `toolName` is (some namespacing of) `kleron_delegate` — not `_await`/`_status`. */
export function isDelegateToolName(toolName: string | undefined): boolean {
  return !!toolName && KLERON_DELEGATE_NAME.test(toolName)
}

/** Extract the `jobId` a `kleron_delegate` call's tool-result JSON carries, or `undefined`. */
export function delegateJobIdFromToolResult(content: string | undefined): string | undefined {
  if (!content) return undefined
  try {
    const parsed = JSON.parse(content) as { jobId?: unknown }
    return typeof parsed?.jobId === 'string' ? parsed.jobId : undefined
  } catch {
    return undefined
  }
}

export interface SubagentProgress {
  /** The newest tool call, with the file it names when it names one. */
  lastTool?: { name: string; target?: string }
  /** Files the job has written, in first-write order, without repeats. */
  writtenFiles: string[]
}

const WRITE_TOOL_PATTERN = /write|edit|file_change|replace/i

/**
 * Summarize a running subagent's progress from its recorded steps.
 */
export function subagentProgress(steps: readonly SubagentStep[] = []): SubagentProgress {
  if (!steps || steps.length === 0) {
    return { writtenFiles: [] }
  }

  const failedCallIds = new Set<string>()
  for (const step of steps) {
    if (step.kind === 'tool-result' && step.callId && step.isError) {
      failedCallIds.add(step.callId)
    }
  }

  let lastTool: { name: string; target?: string } | undefined
  const writtenFiles: string[] = []
  const seenFiles = new Set<string>()

  for (const step of steps) {
    if (step.kind === 'tool-use' && typeof step.toolName === 'string' && step.toolName.length > 0) {
      const target = pickStr(
        asRecord(step.toolInput),
        'file_path',
        'path',
        'notebook_path',
        'TargetFile',
        'AbsolutePath'
      )
      lastTool = { name: step.toolName, ...(target ? { target } : {}) }

      if (
        target &&
        WRITE_TOOL_PATTERN.test(step.toolName) &&
        (!step.callId || !failedCallIds.has(step.callId))
      ) {
        if (!seenFiles.has(target)) {
          seenFiles.add(target)
          writtenFiles.push(target)
        }
      }
    }
  }

  return {
    ...(lastTool ? { lastTool } : {}),
    writtenFiles
  }
}
