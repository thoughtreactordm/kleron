/**
 * Kiro catalog discovery (WS28-9, spec `kiro-cli-acp-integration` § Models,
 * modes, effort, agents, and images).
 *
 * Kiro has no list command: models and modes arrive only as `configOptions`
 * on `session/new`. Discovery therefore runs one throwaway ACP session in a
 * neutral temp cwd with no MCP servers: spawn, `initialize`, `session/new`,
 * read the options (merging a late `config_option_update`), `session/delete`,
 * reap. The result is cached here and refreshed on demand or on capability
 * refresh, never on every app start. Live sessions stay authoritative: their
 * reported options are merged in through {@link KiroCatalogStore.applyLive}.
 *
 * Electron-free (vitest has no electron stub): `session.ts` wires the deps.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  client,
  PROTOCOL_VERSION,
  type SessionConfigOption,
  type SessionModeState
} from '@agentclientprotocol/sdk'
import {
  EMPTY_KIRO_CATALOG,
  type KiroCatalog,
  type KiroCatalogHealth,
  type KiroCatalogResult,
  type KiroModelInfo
} from '../../../shared/kiroCatalog'
import { kiroShell } from './clientTools'
import type { AcpProcess } from '../acp/acpProcess'
import { kiroMeta, type KiroAgentCapabilitiesMeta } from './types'

/** `_meta.kiro` on one value of the `model` option (WS28-1 probe). */
interface KiroModelMeta {
  rateMultiplier?: number
  rateUnit?: string
  hasEffort?: boolean
  effortLevels?: string[]
}

type SelectOption = Extract<SessionConfigOption, { type: 'select' }>
type SelectValue = { value: string; name: string; description?: string | null; _meta?: unknown }

/** How long to wait for a model list Kiro didn't put on the `session/new` response. */
const LATE_MODELS_WAIT_MS = 2000
/** The whole discovery, spawn to reap. */
const DISCOVERY_TIMEOUT_MS = 30_000
/** How long `session/delete` may take before the process is reaped anyway. */
const DELETE_WAIT_MS = 2000
/** How long to wait for the exit status of a failed discovery (spawn errors land late). */
const EXIT_STATUS_WAIT_MS = 1000

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const KIRO_TOO_OLD =
  'Kiro CLI is too old for ACP V3: run `kiro-cli update`, then refresh Kiro models.'

function findSelect(options: readonly SessionConfigOption[], id: string): SelectOption | undefined {
  return options.find(
    (o): o is SelectOption => o.type === 'select' && (o.id === id || o.category === id)
  )
}

function selectValues(option: SelectOption): SelectValue[] {
  return option.options.flatMap((o) => ('group' in o ? o.options : [o])) as SelectValue[]
}

/**
 * Map Kiro's advertised config onto a catalog. Effort comes from each model
 * value's `_meta.kiro.effortLevels`, plus a live `effortLevel` option for the
 * model it is advertised on; never from a fixed list. `base` carries what an
 * update leaves out (a live `config_option_update` may carry only some options).
 */
export function kiroCatalogFrom(
  options: readonly SessionConfigOption[],
  extra: { modes?: SessionModeState | null; image?: boolean; live?: boolean } = {},
  base: KiroCatalog = EMPTY_KIRO_CATALOG
): KiroCatalog {
  const catalog: KiroCatalog = { ...base, image: extra.image ?? base.image }
  // A live session's current values are its own selection, not Kiro's defaults.
  const fresh = !extra.live

  const model = findSelect(options, 'model')
  if (model) {
    catalog.models = selectValues(model).map((v): KiroModelInfo => {
      const meta = kiroMeta<KiroModelMeta>(v)
      const known = base.models.find((m) => m.id === v.value)
      return {
        id: v.value,
        name: v.name || v.value,
        ...(v.description ? { description: v.description } : {}),
        ...(typeof meta?.rateMultiplier === 'number'
          ? { rateMultiplier: meta.rateMultiplier }
          : {}),
        ...(meta?.rateUnit ? { rateUnit: meta.rateUnit } : {}),
        effortLevels:
          meta?.hasEffort === false
            ? []
            : Array.isArray(meta?.effortLevels)
              ? meta.effortLevels.filter((l): l is string => typeof l === 'string')
              : (known?.effortLevels ?? [])
      }
    })
    if (fresh) catalog.defaultModel ??= model.currentValue
  }

  const effort = findSelect(options, 'effortLevel')
  const effortModel = model?.currentValue
  if (effort && effortModel) {
    const levels = selectValues(effort).map((v) => v.value)
    catalog.models = catalog.models.map((m) =>
      m.id === effortModel ? { ...m, effortLevels: levels } : m
    )
  }

  const mode = findSelect(options, 'mode')
  if (mode) {
    catalog.modes = selectValues(mode).map((v) => ({ id: v.value, name: v.name || v.value }))
    if (fresh) catalog.defaultMode ??= mode.currentValue
  } else if (extra.modes?.availableModes?.length) {
    catalog.modes = extra.modes.availableModes.map((m) => ({ id: m.id, name: m.name || m.id }))
    if (fresh) catalog.defaultMode ??= extra.modes.currentModeId
  }
  return catalog
}

export interface KiroDiscoveryDeps {
  /** Spawn `kiro-cli acp` in `cwd` (the real one or a fake agent in tests). */
  spawn(cwd: string, onStderrLine: (line: string) => void): AcpProcess
  clientVersion(): string
  /** A neutral, empty working directory, removed after discovery. */
  makeTempDir?(): string
  removeTempDir?(dir: string): void
  lateModelsWaitMs?: number
  timeoutMs?: number
  log?(event: string, meta?: Record<string, unknown>): void
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

const degraded = (
  reason: NonNullable<KiroCatalogHealth['reason']>,
  detail: string,
  retryable = true
): KiroCatalogResult => ({
  catalog: EMPTY_KIRO_CATALOG,
  health: { state: 'degraded', reason, detail, retryable }
})

/** Run one throwaway session and read what Kiro advertises. Never throws. */
export async function discoverKiroCatalog(deps: KiroDiscoveryDeps): Promise<KiroCatalogResult> {
  const log = deps.log ?? (() => {})
  const cwd = deps.makeTempDir?.() ?? mkdtempSync(join(tmpdir(), 'kleron-kiro-catalog-'))
  const stderr: string[] = []
  const proc = deps.spawn(cwd, (line) => stderr.push(line))
  const lateUpdates: SessionConfigOption[][] = []
  let onLateUpdate: (() => void) | null = null
  const conn = client({ name: 'kleron' })
    .onNotification('session/update', ({ params }) => {
      if (params.update.sessionUpdate !== 'config_option_update') return
      lateUpdates.push(params.update.configOptions)
      onLateUpdate?.()
    })
    .connect(proc.stream)

  let sessionId: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const run = async (): Promise<KiroCatalogResult> => {
    const init = await conn.agent.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      // Nothing is vended: the throwaway session never runs a tool.
      clientCapabilities: {},
      clientInfo: { name: 'kleron', version: deps.clientVersion() }
    })
    if (kiroMeta<KiroAgentCapabilitiesMeta>(init.agentCapabilities)?.replayMarking !== true) {
      return degraded('too-old', KIRO_TOO_OLD, false)
    }
    const created = await conn.agent.request('session/new', {
      cwd,
      mcpServers: [],
      _meta: { kiro: { shellType: kiroShell().type } }
    })
    sessionId = created.sessionId
    let options: SessionConfigOption[] = created.configOptions ?? []
    // The model list can arrive late, in a `config_option_update` (WS28-1).
    if (!findSelect(options, 'model')) {
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(wait)
          onLateUpdate = null
          resolve()
        }
        const wait = setTimeout(done, deps.lateModelsWaitMs ?? LATE_MODELS_WAIT_MS)
        onLateUpdate = () => {
          if (lateUpdates.some((u) => findSelect(u, 'model'))) done()
        }
        onLateUpdate()
      })
    }
    for (const update of lateUpdates) {
      options = [...options.filter((o) => !update.some((u) => u.id === o.id)), ...update]
    }
    const catalog = kiroCatalogFrom(options, {
      modes: created.modes,
      image: init.agentCapabilities?.promptCapabilities?.image === true
    })
    if (!catalog.models.length) {
      return {
        catalog,
        health: {
          state: 'degraded',
          reason: 'no-models',
          detail: 'Kiro didn’t list any models. Refresh Kiro models to try again.',
          retryable: true
        }
      }
    }
    return { catalog, health: { state: 'ok' } }
  }

  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Kiro took too long to answer')),
          deps.timeoutMs ?? DISCOVERY_TIMEOUT_MS
        )
      })
    ])
  } catch (err) {
    const exit = await Promise.race([proc.exited, delay(EXIT_STATUS_WAIT_MS).then(() => null)])
    if (exit?.spawnError) {
      return degraded(
        'not-installed',
        `Couldn't launch \`kiro-cli\` (${exit.spawnError}). Install Kiro CLI and make sure it is on your PATH.`,
        false
      )
    }
    if (stderr.some((l) => /not logged in/i.test(l))) {
      return degraded(
        'signed-out',
        'Kiro CLI is signed out. Run `kiro-cli login`, then refresh Kiro models.'
      )
    }
    return degraded(
      'failed',
      `Couldn't list Kiro models (${errorText(err)}). Refresh Kiro models to try again, or run \`kiro-cli doctor\`.`
    )
  } finally {
    clearTimeout(timer)
    if (sessionId) {
      // Best-effort: a leftover session only clutters Kiro's own session list.
      await Promise.race([
        conn.agent.request('session/delete', { sessionId }).catch((err: unknown) => {
          log('catalog-delete-failed', { error: errorText(err) })
        }),
        delay(DELETE_WAIT_MS)
      ])
    }
    conn.close()
    const exit = await proc.terminate()
    log('catalog-reaped', { ...exit })
    try {
      ;(deps.removeTempDir ?? ((d) => rmSync(d, { recursive: true, force: true })))(cwd)
    } catch {
      // Best-effort: an empty dir under the OS temp root.
    }
  }
}

export interface KiroCatalogStoreDeps {
  discover(): Promise<KiroCatalogResult>
  /** Every change to the cached catalog (discovery or a live session's update). */
  onChange?(result: KiroCatalogResult): void
}

export interface KiroCatalogStore {
  /** The cached catalog, discovering on first use or when `force`d. */
  list(force?: boolean): Promise<KiroCatalogResult>
  /** Merge a live session's reported options; never adds what Kiro didn't advertise. */
  applyLive(options: readonly SessionConfigOption[] | null | undefined): void
  /** The cache as it stands, without discovering. */
  current(): KiroCatalogResult | null
}

export function createKiroCatalogStore(deps: KiroCatalogStoreDeps): KiroCatalogStore {
  let cached: KiroCatalogResult | null = null
  let inFlight: Promise<KiroCatalogResult> | null = null

  const set = (result: KiroCatalogResult): KiroCatalogResult => {
    cached = result
    deps.onChange?.(result)
    return result
  }

  return {
    list(force = false) {
      if (inFlight) return inFlight
      // A retryable failure (signed out, Kiro busy) is worth asking again.
      if (cached && !force && (cached.health.state === 'ok' || cached.health.retryable === false)) {
        return Promise.resolve(cached)
      }
      inFlight = deps
        .discover()
        .then((result) =>
          // A transient failure keeps the last good catalog; only health changes.
          set(
            result.health.state === 'degraded' && cached?.catalog.models.length
              ? { catalog: cached.catalog, health: result.health }
              : result
          )
        )
        .finally(() => {
          inFlight = null
        })
      return inFlight
    },
    applyLive(options) {
      if (!options?.length) return
      const base = cached?.catalog ?? EMPTY_KIRO_CATALOG
      const catalog = kiroCatalogFrom(options, { live: true }, base)
      if (JSON.stringify(catalog) === JSON.stringify(base)) return
      set({ catalog, health: { state: 'ok' } })
    },
    current: () => cached
  }
}
