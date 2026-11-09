// resolveDelegate.ts — which delegate runs a `kleron_delegate` call (WS23-8).
// Pipeline step 1 of the jev-decision-model-integration spec, plus the
// fallbacks around the router:
//
//   explicit id          → that id, untouched              (source 'explicit')
//   router off           → agents.delegator.defaultDelegate (source 'default')
//   router on            → routeDelegate(...)              (source 'router')
//   router finds nothing → defaultDelegate, else null (the caller's "not configured" error)
//
// Electron-free: settings, eligibility and the preload manifest are injected
// by `delegate/index.ts`, so every branch is unit-testable.

import type { RouteDecision, RouteHints, Tier } from '../../../../shared/delegate/route'
import { belowFloor, ladderTierOf } from '../../../../shared/delegate/route'
import { DelegateIdError, pickDelegateId } from '../delegateId'
import { unavailableError, type DelegateIdAvailability } from '../modelIds'
import { routeDelegate, RouteError } from './route'
import type { PreloadManifest, RouteDeps, RouterConfig } from './types'

/** The next model a failed routed job reruns on. */
export interface DelegateEscalation {
  model: string
  tier: Tier
}

export interface DelegateResolution {
  /** Brand-qualified delegate id. */
  id: string
  source: 'explicit' | 'default' | 'router'
  /** Router picks only. */
  route?: RouteDecision
  /** Router picks only, when escalation is on and a higher model exists. */
  escalation?: DelegateEscalation
}

export interface ResolveDelegateRequest {
  /** Per-call model; wins over everything. */
  explicit?: string
  prompt: string
  /** Ignored when `explicit` is set. */
  hints?: RouteHints
  /** Calling agent's `brand:model`, for the peer cap. */
  orchestrator?: string
  /** Set when a session/daily budget is spent: why routing clamps to ≤ cheap. */
  overBudget?: string
  signal?: AbortSignal
}

export interface ResolveDelegateEnv {
  defaultDelegate: string
  /** null = router off. */
  router: (RouterConfig & { escalateOnFailure: boolean }) | null
  /** Built only when the router actually runs: it stats files and loads catalogs. */
  prepare: () => Promise<{ preload: PreloadManifest; deps: RouteDeps }>
  /** Routing yielded nothing; `reasons` is the router's trail. */
  onRouteFailed?: (reasons: string[]) => void
  /**
   * Pre-flight for an explicit or default id against the brand's live list
   * (installed Ollama models, a loaded catalog, Antigravity's model list).
   * A miss turns into `DelegateIdError('unavailable')` naming what the brand
   * can run, so the caller retries with a real id instead of starting a job
   * that runs on something else or dies at start. Router picks skip this:
   * the ladder is already roster-checked.
   */
  available?: (id: string) => Promise<DelegateIdAvailability>
}

function tierOf(id: string, config: RouterConfig): Tier | undefined {
  return ladderTierOf(config.ladder, id)
}

/**
 * The router found nothing, and the profile's floor (SK8) rules out the
 * default delegate: one off the ladder, or on it below the floor.
 */
export class DelegateFloorError extends Error {
  constructor(profile: string | undefined, floor: Tier) {
    super(
      `The ${profile ? `"${profile}" ` : ''}routing profile has a ${floor} floor, and no model ` +
        `at or above it could take this call. Add a runnable ${floor} or stronger model to its ` +
        'ladder, or retry later.'
    )
    this.name = 'DelegateFloorError'
  }
}

async function checked(id: string, env: ResolveDelegateEnv): Promise<string> {
  if (!env.available) return id
  const check = await env.available(id)
  if (!check.ok) throw unavailableError(id, check)
  return id
}

/**
 * Resolve the delegate for one call. Throws `DelegateIdError` for a malformed
 * explicit or default id, or one the brand cannot run right now (when the
 * env supplies `available`), and rethrows when `signal` aborts mid-route; any
 * other routing failure falls back to the default delegate.
 */
export async function resolveDelegate(
  req: ResolveDelegateRequest,
  env: ResolveDelegateEnv
): Promise<DelegateResolution | null> {
  const explicit = req.explicit?.trim()
  if (explicit) return { id: await checked(pickDelegateId(explicit)!, env), source: 'explicit' }

  if (env.router) {
    try {
      const { preload, deps } = await env.prepare()
      const route = await routeDelegate(
        {
          prompt: req.prompt,
          preload,
          hints: req.hints,
          orchestrator: req.orchestrator,
          overBudget: req.overBudget,
          config: env.router,
          signal: req.signal
        },
        deps
      )
      const next = env.router.escalateOnFailure ? route.escalationPath[0] : undefined
      const nextTier = next ? tierOf(next, env.router) : undefined
      return {
        id: route.model,
        source: 'router',
        route,
        ...(next && nextTier && { escalation: { model: next, tier: nextTier } })
      }
    } catch (err) {
      if (req.signal?.aborted) throw err
      env.onRouteFailed?.(
        err instanceof RouteError ? err.reasons : [err instanceof Error ? err.message : String(err)]
      )
    }
  }

  const id = pickDelegateId(undefined, env.defaultDelegate)
  const floor = env.router?.minTier ?? 'local'
  if (id && env.router && floor !== 'local') {
    const tier = tierOf(id, env.router)
    if (!tier || belowFloor(tier, floor)) throw new DelegateFloorError(env.router.profile, floor)
  }
  return id ? { id: await checked(id, env), source: 'default' } : null
}

/**
 * What `kleron_delegate` without `model` would pick (WS23-12). Runs the exact
 * `resolveDelegate` path — including the real Jev call — but starts no job, so
 * nothing reaches the route log or the budgets (both are job-finish hooks).
 */
export type RoutePreview =
  | ({ routed: true; confidence?: number } & RouteDecision)
  | {
      routed: false
      /** Why the router picked nothing. */
      reasons: string[]
      /** The default delegate the call would fall back to; null → "not configured". */
      fallback: string | null
    }

export async function previewRoute(
  req: Omit<ResolveDelegateRequest, 'explicit'>,
  env: ResolveDelegateEnv
): Promise<RoutePreview> {
  let failed: string[] = []
  let res: DelegateResolution | null
  try {
    res = await resolveDelegate(req, {
      ...env,
      onRouteFailed: (reasons) => {
        failed = reasons
      }
    })
  } catch (err) {
    // A preview reports a default the call could not use (below the floor,
    // malformed, or one the brand cannot run) instead of failing the preview.
    if (!(err instanceof DelegateFloorError) && !(err instanceof DelegateIdError)) throw err
    return { routed: false, reasons: [...failed, err.message], fallback: null }
  }
  if (res?.route) {
    return { routed: true, confidence: res.route.profile?.confidence, ...res.route }
  }
  return {
    routed: false,
    reasons: env.router ? failed : ['smart routing is off'],
    fallback: res?.id ?? null
  }
}
