// familiar/catalogRefresh/readCatalogs.ts — electron-bound: reads Kleron's model
// catalogs through the paths the app already uses (WS31-22), and lists where
// models are in use. No parallel fetchers: the HTTP gateways go through
// `resolveProvider(brand).listModels()` with their cache invalidated, Ollama
// through the same provider (its installed models), and Kiro through the
// `kiroCatalog` store behind the same CLI check as `kiro:listModels`. A brand
// with no key or no CLI is left out, not failed.

import { resolveProvider } from '../../adapters/http-agentic/providers/resolve'
import { kiroCatalog } from '../../adapters/kiro/session'
import { detectCapabilities } from '../../services/CapabilityService'
import { kanbanServiceFor } from '../../services/KanbanService'
import { settingsService } from '../../services/SettingsService'
import { TIERS, listRoutingProfiles } from '../../../shared/delegate/route'
import type { RunScope } from '../../../shared/familiar/types'
import { scopeProfile } from '../store'
import type { CatalogSnapshot, SnapshotModel, SourceSnapshot } from './diff'
import type { ModelUsage } from './refresh'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

async function httpSource(
  brand: 'openrouter' | 'vercel-gateway' | 'ollama'
): Promise<SourceSnapshot | null> {
  let provider: ReturnType<typeof resolveProvider>
  try {
    provider = resolveProvider(brand)
  } catch {
    // no key for this brand: not set up, so the source is left out rather than failed
    return null
  }
  try {
    provider.invalidateCatalog?.()
    const models: SnapshotModel[] = (await provider.listModels()).map((m) => ({
      id: m.id,
      label: m.label,
      ...(m.pricing && {
        promptPerM: m.pricing.promptPerM,
        completionPerM: m.pricing.completionPerM
      }),
      ...(m.contextLength !== undefined && { contextLength: m.contextLength })
    }))
    return { source: brand, ok: true, models }
  } catch (err) {
    // surfaced: returned as an ok:false source snapshot the refresh reports
    return { source: brand, ok: false, error: errorText(err) }
  }
}

async function kiroSource(): Promise<SourceSnapshot | null> {
  // The cached capability probe first, so a missing or outdated CLI never spawns.
  const cap = (await detectCapabilities(false))['cli.kiro']
  if (!cap?.available) return null
  try {
    const { catalog, health } = await kiroCatalog.list(true)
    if (health.state !== 'ok') {
      return { source: 'kiro', ok: false, error: health.detail ?? health.state }
    }
    return {
      source: 'kiro',
      ok: true,
      models: catalog.models.map((m) => ({ id: m.id, label: m.name }))
    }
  } catch (err) {
    // surfaced: returned as an ok:false source snapshot the refresh reports
    return { source: 'kiro', ok: false, error: errorText(err) }
  }
}

/** Every catalog, read fresh. */
export async function readCatalogs(now = Date.now()): Promise<CatalogSnapshot> {
  const sources = await Promise.all([
    httpSource('openrouter'),
    httpSource('vercel-gateway'),
    httpSource('ollama'),
    kiroSource()
  ])
  return { takenAt: now, sources: sources.filter((s): s is SourceSnapshot => s !== null) }
}

/**
 * Where models are in use: each routing profile's ladder, each project
 * directive's profile (the active one when neither it nor its access names
 * one), and the preferred agent of every card on those projects' boards. Ids
 * are `<brand>:<model>`.
 */
export function modelUsage(scopes: RunScope[]): ModelUsage[] {
  const raw = settingsService.get('agents.delegator.router.profiles')
  const activeId = settingsService.get('agents.delegator.router.activeProfile')
  const profiles = listRoutingProfiles(raw)
  const ladderIds = (id: string): string[] => {
    const p = profiles.find((x) => x.id === id) ?? profiles.find((x) => x.id === activeId)
    return p ? TIERS.flatMap((t) => p.profile.ladder[t] ?? []) : []
  }
  const usage: ModelUsage[] = []
  for (const { id, profile } of profiles) {
    for (const model of ladderIds(id)) {
      usage.push({ id: model, where: `routing profile "${profile.name}"` })
    }
  }
  const boards = new Set<string>()
  for (const scope of scopes) {
    const { access, directive } = scope
    if (access.kind !== 'project') continue
    for (const model of ladderIds(scopeProfile(scope) ?? activeId)) {
      usage.push({ id: model, where: `directive "${directive.name}"` })
    }
    if (!access.projectRoot || boards.has(access.projectRoot)) continue
    boards.add(access.projectRoot)
    try {
      for (const card of kanbanServiceFor(access.projectRoot).listCards()) {
        if (card.agent?.includes(':')) {
          usage.push({ id: card.agent, where: `card "${card.title}"` })
        }
      }
    } catch (err) {
      console.warn(`[familiar] couldn't read the board at ${access.projectRoot}:`, err)
    }
  }
  return usage
}
