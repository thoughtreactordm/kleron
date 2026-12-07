// familiar/squad/squadModelRouting.ts — task- and schedule-aware Smart Model
// Routing for Squad jobs (WS52-4, spec-squad-hardening §3.1, §3.3, SH5).
//
// Translates a Squad job + Familiar into `RouteHints` (`taskClass`, `maxTier`)
// and a concise prompt excerpt, calls Smart Routing (`resolveDelegateModel`),
// maps the winning delegate id into a runnable full-chat `AgentConfig.id`, and
// maps the routed tier to a default reasoning effort. Electron-free: settings
// and `resolveDelegateModel` come in through `SquadModelRouterDeps`.

import { delegateIdToAgentId, type AgentCatalogEntry } from '../../../shared/delegate/agentId'
import type { RouteHints, TaskClass, Tier } from '../../../shared/delegate/route'
import { isHubJob, type Familiar, type Job } from '../../../shared/familiar/squad'
import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import type { DelegateResolution } from '../../services/delegate/router/resolveDelegate'
import type { SquadRoutedModel } from './squadHostTypes'

/** Cap prompt excerpts sent to the router so profiling stays fast and focused. */
const ROUTE_EXCERPT_MAX = 1_500

/**
 * Map a Smart Routing tier to the default reasoning effort when the card did
 * not specify one (WS52-4, spec-squad-hardening §3.1):
 *   local / cheap → low
 *   standard      → medium
 *   strong        → high
 * Callers (`resolveJobModel`) clamp this to the winning agent's brand.
 */
export function effortForTier(tier: Tier): ReasoningEffort {
  if (tier === 'local' || tier === 'cheap') return 'low'
  if (tier === 'standard') return 'medium'
  return 'high'
}

/** Derive the routing `TaskClass` for a Familiar's card/message work. */
export function taskClassForFamiliar(
  familiar: Pick<Familiar, 'id' | 'outcome' | 'code'>
): TaskClass {
  const id = familiar.id.toLowerCase()
  const outcome = familiar.outcome || ''
  if (id === 'nora' || /\b(qa|design|review|audit)\b/i.test(outcome)) return 'review'
  if (
    id === 'orin' ||
    id === 'maren' ||
    id === 'sage' ||
    familiar.code === false ||
    /\b(docs?|documentation|release|board|spec|project management)\b/i.test(outcome)
  ) {
    return 'writing'
  }
  return 'codegen'
}

/** Extract the body of one `## …` section from a job brief, excluding sibling sections. */
function extractBriefSection(brief: string, heading: RegExp): string | null {
  const m = heading.exec(brief)
  if (!m) return null
  const start = m.index + m[0].length
  const rest = brief.slice(start)
  const next = rest.search(/\n## /)
  const section = (next === -1 ? rest : rest.slice(0, next)).trim()
  return section || null
}

function excerpt(text: string, max = ROUTE_EXCERPT_MAX): string {
  const trimmed = text.trim()
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed
}

/**
 * Build the `prompt` excerpt and `RouteHints` passed into `resolveDelegateModel`
 * for a Squad job:
 * - Scheduled passes & Hub briefs cap at `maxTier: 'standard'` with a routine
 *   `taskClass` (`'review'` for Design pass, `'writing'` for Docs/Professor
 *   passes, `'read-digest'` for Morning pass / Monday hygiene / others).
 * - Card jobs pass card title + body excerpt with domain-derived `taskClass`
 *   and no `maxTier` cap so complexity profiling picks `cheap` / `standard` / `strong`.
 * - Thread messages derive `taskClass` from the Familiar domain and route normally.
 */
export function squadRouteInputs(
  job: Pick<Job, 'title' | 'brief' | 'trigger' | 'spaceId' | 'cardId'>,
  familiar: Pick<Familiar, 'id' | 'outcome' | 'code'>
): { prompt: string; hints: RouteHints } {
  const isScheduled = typeof job.trigger === 'object' || isHubJob(job)
  if (isScheduled) {
    const sectionName =
      typeof job.trigger === 'object' ? (job.trigger.section ?? job.title) : job.title
    const id = familiar.id.toLowerCase()
    let taskClass: TaskClass = 'read-digest'
    if (id === 'nora' || /\b(design|qa)\b/i.test(sectionName)) {
      taskClass = 'review'
    } else if (
      id === 'maren' ||
      id === 'sage' ||
      /\b(docs?|digest|question|quiz)\b/i.test(sectionName)
    ) {
      taskClass = 'writing'
    }
    const sectionBody = extractBriefSection(job.brief, /^## Scheduled:[^\n]*\n/m)
    const prompt = excerpt(
      [`Scheduled pass: ${sectionName}`, sectionBody ?? familiar.outcome]
        .filter(Boolean)
        .join('\n\n')
    )
    return { prompt, hints: { taskClass, maxTier: 'standard' } }
  }

  const taskClass = taskClassForFamiliar(familiar)

  if (job.cardId || job.trigger === 'agent-todo') {
    const cardBody = extractBriefSection(job.brief, /^## The card[^\n]*\n/m)
    const prompt = excerpt([job.title, cardBody].filter(Boolean).join('\n\n'))
    return { prompt, hints: { taskClass } }
  }

  const messageBody = extractBriefSection(job.brief, /^## The message\s*\n/m)
  return {
    prompt: excerpt(messageBody ?? job.title),
    hints: { taskClass }
  }
}

export interface SquadModelRouterDeps {
  /** True only when both `familiar.squad.smartRouting` and `agents.delegator.router.enabled` are on. */
  enabled(): boolean
  resolveDelegate(opts: {
    prompt: string
    hints: RouteHints
    cwd?: string
    projectRoot?: string
  }): Promise<DelegateResolution | null>
  /** Optional space root for sizing preloads / project context. */
  spaceRoot?(spaceId: string): string | undefined
  /** Optional explicit agent catalog for tests or filtered environments. */
  availableAgents?: readonly AgentCatalogEntry[]
}

/**
 * Route a Squad job through Smart Routing (Level 2 of the SH5 4-tier hierarchy).
 *
 * Returns `null` (causing `resolveJobModel` to fall through to Level 3 Familiar
 * Default → Level 4 Squad Default) whenever:
 * - Smart Routing for Squad is disabled (or the delegator router is off),
 * - `resolveDelegateModel` throws, returns `null`, or falls back to
 *   `source !== 'router'` (Squad never borrows `agents.delegator.defaultDelegate`),
 * - the routed delegate id has no runnable full-chat `AgentConfig.id`.
 */
export async function routeSquadJobModel(
  job: Pick<Job, 'title' | 'brief' | 'trigger' | 'spaceId' | 'cardId'>,
  familiar: Pick<Familiar, 'id' | 'outcome' | 'code'>,
  deps: SquadModelRouterDeps
): Promise<SquadRoutedModel | null> {
  if (!deps.enabled()) return null
  const { prompt, hints } = squadRouteInputs(job, familiar)
  const root = job.spaceId ? deps.spaceRoot?.(job.spaceId) : undefined
  const resolution = await deps.resolveDelegate({
    prompt,
    hints,
    ...(root ? { cwd: root, projectRoot: root } : {})
  })
  // Only honor an actual Smart Routing pick — never hijack Squad with `defaultDelegate`.
  if (!resolution || resolution.source !== 'router' || !resolution.route) return null

  const agentId = delegateIdToAgentId(resolution.id, deps.availableAgents)
  if (!agentId) {
    console.warn('[squad] smart routing picked unmappable delegate; falling back to defaults:', {
      delegateId: resolution.id,
      tier: resolution.route.tier
    })
    return null
  }

  const tier = resolution.route.tier
  return {
    agent: agentId,
    effort: effortForTier(tier),
    reason: `Smart Routing (${tier})`
  }
}
