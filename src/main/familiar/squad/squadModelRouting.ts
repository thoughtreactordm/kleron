// Smart Routing for Squad jobs: turns a job and its Familiar into route hints, and the winning
// delegate id into a runnable chat agent.
import { recordDiagnostic } from '../../diagnostics/record'
import { delegateIdToAgentId, type AgentCatalogEntry } from '../../../shared/delegate/agentId'
import type { RouteHints, TaskClass, Tier } from '../../../shared/delegate/route'
import { isHubJob, type Familiar, type Job } from '../../../shared/familiar/squad'
import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import type { DelegateResolution } from '../../services/delegate/router/resolveDelegate'
import type { SquadRoutedModel } from './squadHostTypes'

const ROUTE_EXCERPT_MAX = 1_500

export function effortForTier(tier: Tier): ReasoningEffort {
  if (tier === 'local' || tier === 'cheap') return 'low'
  if (tier === 'standard') return 'medium'
  return 'high'
}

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

// The headings jobBrief and withSection can put after the task. A card or message has its own
// `## ` headings, so those can't end the section.
const NEXT_BRIEF_HEADING =
  /\n## (?:Where this card came from|About you|Your Library|What the squad saw|How this job runs)\b/

function extractBriefSection(brief: string, heading: RegExp): string | null {
  const m = heading.exec(brief)
  if (!m) return null
  const start = m.index + m[0].length
  const rest = brief.slice(start)
  const next = rest.search(NEXT_BRIEF_HEADING)
  const section = (next === -1 ? rest : rest.slice(0, next)).trim()
  return section || null
}

function excerpt(text: string, max = ROUTE_EXCERPT_MAX): string {
  const trimmed = text.trim()
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed
}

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
  enabled(): boolean
  resolveDelegate(opts: {
    prompt: string
    hints: RouteHints
    cwd?: string
    projectRoot?: string
  }): Promise<DelegateResolution | null>

  spaceRoot?(spaceId: string): string | undefined

  availableAgents?: readonly AgentCatalogEntry[]
}

/**
 * Null falls through to the Familiar's default, then the Squad's. The router's own fallback
 * counts as null, because Squad never borrows `agents.delegator.defaultDelegate`.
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
    recordDiagnostic({
      level: 'warn',
      tag: 'squad',
      msg: 'smart routing picked unmappable delegate; falling back to defaults',
      data: { delegateId: resolution.id, tier: resolution.route.tier }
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
