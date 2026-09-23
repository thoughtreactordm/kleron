// profileQuestions.ts — the Jev profile questions (spec D2), the state they
// are asked against, and the mapping from answers to a RouteProfile.

import type { DecisionAnswer, DecisionQuestion } from '../../../../shared/decision/types'
import {
  TASK_CLASSES,
  type Complexity,
  type RouteHints,
  type RouteProfile,
  type TaskClass
} from '../../../../shared/delegate/route'
import { DECISION_STATE_TOKEN_BUDGET, estimateTokens, truncateState } from '../../decision/state'
import type { PreloadManifest } from './types'

export const PROFILE_QUESTIONS = {
  taskClass: {
    type: 'choice',
    instructions: 'What kind of work is this delegated task?',
    criteria: {
      'read-digest': 'Summarize or extract from files/docs that are already provided',
      search: 'Locate code, symbols, or facts across the repository',
      codegen: 'Write new code or edit existing code',
      review: 'Critique or analyze code, a diff, or a design',
      writing: 'Produce prose: docs, specs, commit or PR text',
      reasoning: 'Multi-step judgment: design, debugging, planning'
    }
  },
  complexity: {
    type: 'score',
    instructions: 'How demanding is this task for a model?',
    levels: [
      'Trivial, mechanical',
      'Simple, well-specified',
      'Moderate, some judgment',
      'Hard, subtle or cross-cutting',
      'Expert-level, ambiguous or high-stakes'
    ]
  },
  needsWrite: { type: 'noul', instructions: 'The task requires modifying or creating files.' },
  needsVision: { type: 'noul', instructions: 'The task involves images or screenshots.' },
  needsLongCtx: {
    type: 'noul',
    instructions: 'The task requires reading a very large amount of material at once.'
  }
} as const satisfies Record<string, DecisionQuestion>

/** The questions to ask: a `taskClass` hint skips that one. */
export function profileQuestionsFor(hints: RouteHints = {}): Record<string, DecisionQuestion> {
  const questions: Record<string, DecisionQuestion> = { ...PROFILE_QUESTIONS }
  if (hints.taskClass) delete questions.taskClass
  return questions
}

/** Manifest lines beyond this collapse into "… and N more". */
const MAX_MANIFEST_ENTRIES = 40

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function manifestSection(title: string, entries: Array<{ name: string; bytes: number }>): string {
  if (entries.length === 0) return ''
  const shown = entries
    .slice(0, MAX_MANIFEST_ENTRIES)
    .map((e) => `- ${e.name} (${formatSize(e.bytes)})`)
  if (entries.length > MAX_MANIFEST_ENTRIES) {
    shown.push(`- … and ${entries.length - MAX_MANIFEST_ENTRIES} more`)
  }
  return `\n\n${title}:\n${shown.join('\n')}`
}

/**
 * The state Jev judges: the prompt (truncated head+tail to fit the budget)
 * plus preloaded file and doc NAMES AND SIZES — never their contents.
 */
export function buildState(
  prompt: string,
  preload: PreloadManifest,
  hints: RouteHints = {}
): string {
  let tail =
    manifestSection(
      'Files preloaded for the delegate (names and sizes only)',
      preload.files.map((f) => ({ name: f.path, bytes: f.bytes }))
    ) +
    manifestSection('Wiki docs preloaded for the delegate (names and sizes only)', preload.wikiDocs)
  if (hints.needs?.length)
    tail += `\n\nThe orchestrator says the task needs: ${hints.needs.join(', ')}.`
  const head = 'A coding agent is delegating this task to a cheaper model:\n\n'
  const room = DECISION_STATE_TOKEN_BUDGET - estimateTokens(head + tail)
  return head + truncateState(prompt, Math.max(room, 0)) + tail
}

/** A noul answer counts as yes at ≥ 0.5. */
const NOUL_YES = 0.5

/**
 * Map validated Jev answers to a profile. Confidence is the lowest of the
 * taskClass and complexity confidences (the flags don't bear on the tier).
 * Returns null when an expected answer is missing or malformed, so the
 * caller falls back to the heuristic.
 */
export function profileFromAnswers(
  answers: Record<string, DecisionAnswer>,
  hints: RouteHints = {}
): RouteProfile | null {
  const confidences: number[] = []

  let taskClass: TaskClass
  if (hints.taskClass) {
    taskClass = hints.taskClass
  } else {
    const a = answers.taskClass
    if (a?.type !== 'choice' || !(TASK_CLASSES as readonly string[]).includes(a.choice)) return null
    taskClass = a.choice as TaskClass
    confidences.push(a.confidence)
  }

  const c = answers.complexity
  if (c?.type !== 'score') return null
  const complexity = Math.min(5, Math.max(1, c.level + 1)) as Complexity
  const cConf =
    c.confidence ?? (c.probabilities ? Math.max(...Object.values(c.probabilities)) : undefined)
  if (cConf !== undefined) confidences.push(cConf)

  const flag = (key: string): boolean | null => {
    const a = answers[key]
    return a?.type === 'noul' ? a.probability >= NOUL_YES : null
  }
  const needsWrite = flag('needsWrite')
  const needsVision = flag('needsVision')
  const needsLongCtx = flag('needsLongCtx')
  if (needsWrite === null || needsVision === null || needsLongCtx === null) return null

  return {
    taskClass,
    complexity,
    needsWrite,
    needsVision,
    needsLongCtx,
    confidence: confidences.length ? Math.min(...confidences) : 1
  }
}
