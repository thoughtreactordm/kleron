/**
 * Model catalog for the `antigravity` brand.
 *
 * The language server DOES enumerate models -- `GetAvailableModels` returns the
 * full catalog and `GetUserStatus.cascadeModelConfigData.clientModelConfigs`
 * returns the subset the signed-in account may actually use. Discovery is the
 * primary source; the seed list below is only a fallback for before the
 * language server has been reached once.
 *
 * Discovery starts the language server if it is not already up, at the cost of
 * a ~120MB process on opening a picker.
 *
 * Callers MUST apply the server config first (`configure()` does not
 * re-version a running server, so whoever spawns first decides it).
 *
 * The catalog spans several vendors (besides Gemini, Antigravity fronts
 * Anthropic and OpenAI-served models such as `claude-opus-5-5-high`,
 * `claude-sonnet-5-5-medium`, and `gpt-oss-120b-medium`). Starting 2026-11-09,
 * every entitled, labelled model in the catalog is surfaced here with a
 * derived `vendor` tag — the same Cascade agent loop runs all of them, and
 * `kleron_delegate` already advertises the full set, so the chat picker now
 * offers them too (sorted with Google first so Gemini remains the default).
 */

import type { AntigravityModelInfo } from './AntigravityServerManager'
import type {
  AntigravityCatalogModel,
  AntigravityModelVendor
} from '../../../shared/antigravityCatalog'
import {
  AntigravityServerManager,
  AntigravityVersionGateError,
  DEFAULT_ANTIGRAVITY_MODEL_KEY
} from './AntigravityServerManager'

/** `apiProvider` value the language server reports for Google-served models. */
const GOOGLE_API_PROVIDER = 'API_PROVIDER_GOOGLE_GEMINI'

export type { AntigravityCatalogModel, AntigravityModelVendor }

const VENDOR_ORDER: Record<AntigravityModelVendor, number> = {
  Google: 0,
  Anthropic: 1,
  OpenAI: 2,
  Other: 3
}

/**
 * Map a raw `apiProvider` string from `GetAvailableModels` to a vendor bucket.
 */
export function vendorFromApiProvider(apiProvider: string | undefined): AntigravityModelVendor {
  if (apiProvider === GOOGLE_API_PROVIDER) return 'Google'
  if (apiProvider?.includes('ANTHROPIC')) return 'Anthropic'
  if (apiProvider?.includes('OPENAI')) return 'OpenAI'
  return 'Other'
}

/**
 * Catalog-health shape, local to this brand (no cross-provider registry in
 * Kleron the way Nimbalyst has one -- this is just the reporting shape).
 */
export interface ProviderCatalogHealth {
  state: 'ok' | 'degraded'
  reason?:
    | 'disabled'
    | 'version-gated'
    | 'not-installed'
    | 'not-signed-in'
    | 'not-running'
    | 'seed-fallback'
  detail?: string
  retryable?: boolean
}

/**
 * Fallback catalog, used only until the language server has been reached once.
 *
 * Keys are the server's catalog identifiers, not its display labels, and only
 * keys seen working against a live server belong here. `gemini-3-flash-agent`
 * (labelled "Gemini 3.5 Flash (High)") still resolves but is server-deprecated:
 * a turn against it only returns "Gemini 3.5 Flash is no longer available"
 * (PROTOCOL.md, "Interaction modes", 2026-09-16). Both keys below were live in
 * a direct catalog probe on 2026-09-22 (`GetAvailableModels` off the
 * self-updated 2.15.1 language server); `gemini-3.8-flash-high` additionally
 * ran a full Kleron session (cascade-ready -> turn-end) successfully on
 * 2026-09-17, so it is the proven default. The live catalog replaces this
 * list as soon as the server is reached, so persisted selections of older
 * keys still resolve there.
 */
export const SEED_GEMINI_MODELS: ReadonlyArray<AntigravityCatalogModel> = Object.freeze([
  { key: 'gemini-3.8-flash-high', displayName: 'Gemini 3.8 Flash (High)', vendor: 'Google' },
  { key: 'gemini-3.7-flash-high', displayName: 'Gemini 3.7 Flash (High)', vendor: 'Google' }
])

/** Default model key for a new Antigravity session. */
export const DEFAULT_GEMINI_MODEL_KEY = DEFAULT_ANTIGRAVITY_MODEL_KEY

/**
 * Strip a namespace prefix off a stored model id, if the host namespaces
 * persisted model ids per brand (mirrors Nimbalyst's `antigravity-gemini-agent:`
 * convention). Adjust or drop this if Kleron persists model ids for the
 * `antigravity` brand un-namespaced.
 */
export function bareGeminiModelKey(raw: string | undefined | null): string {
  if (!raw) return DEFAULT_GEMINI_MODEL_KEY
  return raw.includes(':') ? raw.split(':').slice(1).join(':') : raw
}

/**
 * Entitled, labelled Cascade-capable models the signed-in account may use,
 * across all vendors Antigravity fronts (kept under the `selectGeminiModels`
 * name for caller stability). Sorted by vendor (`Google`, `Anthropic`,
 * `OpenAI`, `Other`) and then alphabetically by `displayName` inside each
 * vendor group, so Gemini stays at the top.
 *
 * `entitledEnums` is the set of model enums from `clientModelConfigs`. It is
 * the account's entitlement, not the build's catalog: a model present in
 * `GetAvailableModels` but absent here will fail at request time, so offering
 * it would only produce a confusing error after the user picked it. When the
 * entitlement set is empty (an older server that does not report it) the
 * catalog is used unfiltered rather than showing nothing.
 */
export function selectGeminiModels(
  catalog: Map<string, AntigravityModelInfo>,
  entitledEnums: ReadonlySet<string>
): AntigravityCatalogModel[] {
  const out: AntigravityCatalogModel[] = []
  for (const info of catalog.values()) {
    if (entitledEnums.size > 0 && !entitledEnums.has(info.enum)) continue
    // An unlabelled entry is an internal/experimental slot (the server returns
    // several with no displayName). Nothing useful to show the user.
    if (!info.displayName) continue
    out.push({
      key: info.key,
      displayName: info.displayName,
      vendor: vendorFromApiProvider(info.apiProvider)
    })
  }
  return out.sort(
    (a, b) =>
      VENDOR_ORDER[a.vendor] - VENDOR_ORDER[b.vendor] || a.displayName.localeCompare(b.displayName)
  )
}

/** Read the account's entitled model enums out of a raw GetUserStatus payload. */
export function entitledModelEnums(userStatus: unknown): Set<string> {
  const enums = new Set<string>()
  const configs = (
    userStatus as
      | {
          cascadeModelConfigData?: {
            clientModelConfigs?: Array<{ modelOrAlias?: { model?: unknown } }>
          }
        }
      | null
      | undefined
  )?.cascadeModelConfigData?.clientModelConfigs
  if (!Array.isArray(configs)) return enums
  for (const config of configs) {
    const name = config?.modelOrAlias?.model
    if (typeof name === 'string' && name) enums.add(name)
  }
  return enums
}

export interface GeminiCatalogResult {
  models: AntigravityCatalogModel[]
  health: ProviderCatalogHealth
}

/** Classify a discovery failure into something the UI can explain. */
function classifyDiscoveryFailure(err: unknown): ProviderCatalogHealth {
  const message = err instanceof Error ? err.message : String(err)

  if (err instanceof AntigravityVersionGateError || /version gate/i.test(message)) {
    return {
      state: 'degraded',
      reason: 'version-gated',
      detail:
        'Antigravity rejected this build as out of date, so the model list is ' +
        'incomplete. Update Antigravity, or set overrideIdeVersion for the ' +
        'Antigravity provider in settings.',
      retryable: false
    }
  }
  if (!AntigravityServerManager.isInstalled()) {
    return {
      state: 'degraded',
      reason: 'not-installed',
      detail:
        'Antigravity is not installed, so no models could be discovered. ' +
        'Install it from https://antigravity.google and sign in once.',
      retryable: false
    }
  }
  if (/HTTP 401|HTTP 403|sign|auth/i.test(message)) {
    return {
      state: 'degraded',
      reason: 'not-signed-in',
      detail:
        'Antigravity is installed but not signed in, so the model list is ' +
        'unavailable. Open Antigravity and sign in to your Google account.',
      retryable: true
    }
  }
  return {
    state: 'degraded',
    reason: 'not-running',
    detail: `Could not reach the Antigravity language server: ${message}`,
    retryable: true
  }
}

/**
 * A short catalog is still a well-formed one, so nothing inside a response
 * reveals it. The claim does: a server we spawned below the installed version
 * is under-reporting entitlements. Only ours -- Antigravity's is authoritative.
 */
async function versionSkewHealth(server: AntigravityServerManager): Promise<ProviderCatalogHealth> {
  const running = server.runningOwnedIdeVersion()
  if (!running) return { state: 'ok' }
  const installed = await server.installedIdeVersion()
  if (!installed || installed === running) return { state: 'ok' }
  return {
    state: 'degraded',
    reason: 'version-gated',
    detail:
      `This list may be incomplete. Kleron is identifying as Antigravity ` +
      `${running} while the installed version is ${installed}, and the backend ` +
      `reports fewer models for older versions. Clear overrideIdeVersion for ` +
      `the Antigravity provider in settings to use the installed version.`,
    retryable: false
  }
}

/** Discover the model list plus whether that list can be trusted. */
export async function discoverGeminiCatalog(
  server: AntigravityServerManager
): Promise<GeminiCatalogResult> {
  try {
    const endpoint = await server.ensureRunning()
    const [catalog, userStatus] = await Promise.all([
      server.getAvailableModels(endpoint),
      server.getUserStatus(endpoint).catch(() => null)
    ])
    const models = selectGeminiModels(catalog, entitledModelEnums(userStatus))
    if (models.length > 0) {
      return { models, health: await versionSkewHealth(server) }
    }
    // The server answered; nothing survived the entitlement filter. Not
    // retryable -- the same query returns the same result. (A failed
    // GetUserStatus does not land here: it yields an empty entitlement set,
    // which leaves the catalog unfiltered rather than empty.)
    return {
      models: [...SEED_GEMINI_MODELS],
      health: {
        state: 'degraded',
        reason: 'seed-fallback',
        detail:
          'Antigravity returned no Gemini models this account can use, so a ' +
          'default list is shown and these may not be selectable. Check that ' +
          'you are signed in to Antigravity with the right Google account.',
        retryable: false
      }
    }
  } catch (err) {
    const health = classifyDiscoveryFailure(err)
    const message = err instanceof Error ? err.message : String(err)
    console.warn(`[Antigravity] model discovery failed (${health.reason ?? 'unknown'}): ${message}`)
    return { models: [...SEED_GEMINI_MODELS], health }
  }
}
