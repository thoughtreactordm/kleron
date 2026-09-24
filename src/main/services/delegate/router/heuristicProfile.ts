// heuristicProfile.ts — the deterministic fallback profiler, used when no
// decision transport answers. It returns the same RouteProfile shape, built from
// prompt length, preload size and count, verb families, and hints.
//
// Its confidence sits just above the threshold, so a heuristic profile never
// triggers the low-confidence +1 tier bump on its own.

import type {
  Complexity,
  RouteHints,
  RouteProfile,
  TaskClass
} from '../../../../shared/delegate/route'
import type { PreloadManifest } from './types'

/** How far above the confidence threshold the heuristic reports itself. */
export const HEURISTIC_CONFIDENCE_MARGIN = 0.01

const VERBS = {
  review: /\b(review|critique|audit|assess|analy[sz]e|evaluate|double-check)\b/i,
  write:
    /\b(write|create|add|implement|edit|modify|change|refactor|fix|update|rename|generate|scaffold|replace|delete|remove|port|migrate)\b/i,
  prose:
    /\b(docs?|documentation|readme|changelog|spec|commit message|pr description|release notes|prose|blog|email)\b/i,
  search:
    /\b(find|search|locate|grep|where (is|are|does)|which files?|list (all|every)|look up)\b/i,
  summary: /\b(summari[sz]e|summary|extract|digest|explain|describe|tl;?dr|outline|what does)\b/i,
  reasoning: /\b(debug|diagnose|root cause|plan|design|architect|investigate|figure out|why)\b/i
}

const HARDER =
  /\b(architecture|cross-cutting|subtle|race condition|concurren\w*|security|migration|performance|tricky)\b/i
const EASIER = /\b(trivial|simple|quick(ly)?|just|small|tiny|only)\b/i

function classify(prompt: string, hasPreload: boolean): TaskClass {
  if (VERBS.review.test(prompt)) return 'review'
  if (VERBS.write.test(prompt)) return VERBS.prose.test(prompt) ? 'writing' : 'codegen'
  if (VERBS.reasoning.test(prompt)) return 'reasoning'
  if (VERBS.search.test(prompt)) return 'search'
  if (VERBS.summary.test(prompt) || hasPreload) return 'read-digest'
  return 'reasoning'
}

export function heuristicProfile(
  prompt: string,
  preload: PreloadManifest,
  hints: RouteHints,
  confidenceThreshold: number
): RouteProfile {
  const count = preload.files.length + preload.wikiDocs.length
  const bytes =
    preload.files.reduce((s, f) => s + f.bytes, 0) +
    preload.wikiDocs.reduce((s, d) => s + d.bytes, 0)
  const taskClass = hints.taskClass ?? classify(prompt, count > 0)

  let complexity = 2
  if (prompt.length > 2_000) complexity++
  if (prompt.length > 6_000) complexity++
  if (bytes > 200_000 || count > 10) complexity++
  if (HARDER.test(prompt)) complexity++
  if (EASIER.test(prompt)) complexity--

  return {
    taskClass,
    complexity: Math.min(5, Math.max(1, complexity)) as Complexity,
    needsWrite: taskClass === 'codegen' || (taskClass === 'writing' && VERBS.write.test(prompt)),
    needsVision: false,
    needsLongCtx: false,
    confidence: Math.min(1, confidenceThreshold + HEURISTIC_CONFIDENCE_MARGIN)
  }
}
