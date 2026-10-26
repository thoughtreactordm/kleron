// familiar/FamiliarHost.ts — owns Familiar's lifetime (spec-familiar D2, §5.1,
// §8). Everything it needs arrives as constructor arguments, and it never
// imports the renderer or electron, so P5 can build it in a process with no
// window. `familiarHostMain.ts` supplies the electron-bound pieces and flips it
// with `familiar.enabled`.

import type { ExecutorRegistry } from '../services/executors/ExecutorRegistry'
import type { ProviderUsageService } from '../services/usage/ProviderUsageService'
import type { SecretsService } from '../services/SecretsService'
import type { SettingsSchema } from '../../shared/settings/types'
import { ulid } from 'ulid'
import {
  FAMILIAR_IPC,
  type FamiliarNotice,
  type FamiliarStatus,
  type FamiliarTopic,
  type InboxItem,
  type Mandate,
  type MandateInput
} from '../../shared/familiar/types'
import { FamiliarAuditLog } from './audit'
import { approveMandate, pauseMandates, resumeMandates, saveMandate } from './mandates'
import { RunEngine, type RunEngineDeps } from './RunEngine'
import type { FamiliarStore } from './store'
import { clearFamiliarToolBridge, setFamiliarToolBridge } from './toolBridge'

/** How often queued runs are re-checked (a new day, a quota window reset). */
const PUMP_INTERVAL_MS = 60_000

/** An open store and how to close it. */
export interface FamiliarStoreHandle {
  store: FamiliarStore
  close(): void
}

/** The `familiar.*` settings the host reads. */
export type FamiliarSettings = Pick<
  SettingsSchema,
  | 'familiar.enabled'
  | 'familiar.name'
  | 'familiar.role'
  | 'familiar.maxConcurrentRuns'
  | 'familiar.defaultDailyCapUsd'
  | 'familiar.runTimeoutMinutes'
  | 'familiar.approvalExpiryHours'
  | 'familiar.desktopNotifications'
>

export interface FamiliarHostDeps {
  executors: ExecutorRegistry
  usage: ProviderUsageService
  secrets: SecretsService
  /** Git against the mandate's project (`worktree.ts`). */
  git: RunEngineDeps['git']
  /** The card↔worktree binding (TaskWorktreeService). */
  bindings: RunEngineDeps['bindings']
  readCard: RunEngineDeps['readCard']
  isClaimedByOther: RunEngineDeps['isClaimedByOther']
  /** The main-process broadcast tap a run's events are read from. */
  onBroadcast: RunEngineDeps['onBroadcast']
  /** Fan-out to every window (and any main-process tap). */
  broadcast: (channel: string, ...args: unknown[]) => void
  /** Open (and migrate) the store. Called once, by the constructor. */
  openStore: () => FamiliarStoreHandle
  auditFile: string
  /** `gh auth status` for the preflight (`github.ts`). */
  ghAuthStatus?: RunEngineDeps['ghAuthStatus']
  /** Toast, OS notification or tray badge, by window state (D21). */
  alert?: (notice: FamiliarNotice) => void
  settings: () => FamiliarSettings
  /** Local day for the inbox's brief, `YYYY-MM-DD`. */
  today?: () => string
}

/**
 * Why the host is going down. `disabled` and `pause-quit` (the quit prompt's
 * "Pause and quit", §5.9) park running runs; `quit` leaves them for startup
 * recovery (§8).
 */
export type FamiliarDisposeReason = 'disabled' | 'pause-quit' | 'quit'

const PARK_REASON: Partial<Record<FamiliarDisposeReason, string>> = {
  disabled: 'Familiar was turned off',
  'pause-quit': 'Paused when Kleron quit'
}

export function localDay(now = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export class FamiliarHost {
  readonly store: FamiliarStore
  readonly audit: FamiliarAuditLog
  readonly engine: RunEngine
  private readonly handle: FamiliarStoreHandle
  private disposed = false
  private pumpTimer: ReturnType<typeof setInterval> | null = null

  constructor(readonly deps: FamiliarHostDeps) {
    this.handle = deps.openStore()
    this.store = this.handle.store
    this.audit = new FamiliarAuditLog(deps.auditFile)
    this.engine = new RunEngine({
      store: this.store,
      executors: deps.executors,
      git: deps.git,
      bindings: deps.bindings,
      readCard: deps.readCard,
      isClaimedByOther: deps.isClaimedByOther,
      usage: deps.usage,
      onBroadcast: deps.onBroadcast,
      settings: deps.settings,
      identity: () => {
        const s = deps.settings()
        return { name: s['familiar.name'], role: s['familiar.role'] }
      },
      notify: (topic) => this.notify(topic),
      audit: this.audit,
      ...(deps.alert && { alert: deps.alert }),
      ...(deps.ghAuthStatus && { ghAuthStatus: deps.ghAuthStatus }),
      ...(deps.today && { today: deps.today })
    })
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  start(): void {
    this.syncIdentity()
    setFamiliarToolBridge(this.engine)
    // Recovery first, so a run cut off by the last quit is never picked up as queued work.
    this.engine
      .recover()
      .then(() => this.tick())
      .catch((err) => console.error('[familiar] startup recovery failed:', err))
    this.pumpTimer = setInterval(() => void this.tick(), PUMP_INTERVAL_MS)
    this.pumpTimer.unref?.()
    this.notify('status')
  }

  /** The minute tick: expire stale approvals, then re-check queued runs. */
  private tick(): Promise<void> {
    try {
      this.engine.expireApprovals()
    } catch (err) {
      console.error('[familiar] approval expiry failed:', err)
    }
    return this.engine.pump()
  }

  /** Mirror the settings' name and role into the store. */
  syncIdentity(): void {
    const s = this.deps.settings()
    const current = this.store.getIdentity()
    if (current?.name === s['familiar.name'] && current?.role === s['familiar.role']) return
    this.store.saveIdentity(s['familiar.name'], s['familiar.role'])
  }

  status(): FamiliarStatus {
    const s = this.deps.settings()
    return {
      enabled: s['familiar.enabled'],
      running: !this.disposed,
      name: s['familiar.name'],
      role: s['familiar.role'],
      activeRuns: this.store.countRuns('running'),
      pendingApprovals: this.store.listApprovals({ status: 'pending' }).length,
      error: null
    }
  }

  inbox(): InboxItem[] {
    return this.store.listInbox((this.deps.today ?? localDay)())
  }

  // ── Mandates (§7) ──────────────────────────────────────────────────────────

  saveMandate(input: MandateInput): Mandate {
    return this.mandatesChanged(saveMandate(this.store, input, { now: Date.now(), mintId: ulid }))
  }

  approveMandate(id: string): Mandate {
    return this.mandatesChanged(approveMandate(this.store, id, Date.now()))
  }

  pauseMandates(ids?: string[]): Mandate[] {
    return this.mandatesChanged(pauseMandates(this.store, ids, Date.now()))
  }

  resumeMandates(ids?: string[]): Mandate[] {
    return this.mandatesChanged(resumeMandates(this.store, ids, Date.now()))
  }

  /** Tell the renderer, and re-check queued runs: an active mandate may admit them. */
  private mandatesChanged<T extends Mandate | Mandate[]>(result: T): T {
    this.notify('mandates')
    void this.engine.pump()
    return result
  }

  /** Tell the renderer a read is stale. */
  notify(topic: FamiliarTopic): void {
    this.deps.broadcast(FAMILIAR_IPC.changed, { topic })
  }

  /** Stop, keeping the store on disk (§8). Idempotent. */
  dispose(reason: FamiliarDisposeReason): void {
    if (this.disposed) return
    this.disposed = true
    this.engine.stop()
    if (this.pumpTimer) clearInterval(this.pumpTimer)
    clearFamiliarToolBridge(this.engine)
    const parkReason = PARK_REASON[reason]
    const parked = parkReason ? this.store.parkRunning(parkReason) : 0
    this.handle.close()
    this.notify('status')
    if (parked) {
      this.notify('runs')
      this.notify('inbox')
    }
  }
}

/**
 * Starts the host when `familiar.enabled` turns on and disposes it when it
 * turns off. Feed it every settings change; it ignores the ones that don't
 * matter. Nothing is constructed while the flag is off.
 */
export class FamiliarHostController {
  private current: FamiliarHost | null = null
  private lastError: string | null = null

  constructor(
    private readonly createHost: () => FamiliarHost,
    private readonly settings: () => FamiliarSettings,
    private readonly broadcast: (channel: string, ...args: unknown[]) => void
  ) {}

  get host(): FamiliarHost | null {
    return this.current
  }

  apply(): void {
    const s = this.settings()
    if (!s['familiar.enabled']) {
      this.lastError = null
      this.stop('disabled')
      return
    }
    if (this.current) {
      this.current.syncIdentity()
      return
    }
    // A failed start is reported once; turning the flag off and on retries it.
    if (this.lastError) return
    try {
      this.current = this.createHost()
      this.current.start()
      this.lastError = null
    } catch (err) {
      this.current = null
      this.lastError = err instanceof Error ? err.message : String(err)
      console.error('[familiar] host failed to start:', err)
      this.broadcast(FAMILIAR_IPC.changed, { topic: 'status' })
    }
  }

  /** Dispose the host for good (app quit). */
  stop(reason: FamiliarDisposeReason): void {
    const host = this.current
    this.current = null
    host?.dispose(reason)
  }

  status(): FamiliarStatus {
    if (this.current) return this.current.status()
    const s = this.settings()
    return {
      enabled: s['familiar.enabled'],
      running: false,
      name: s['familiar.name'],
      role: s['familiar.role'],
      activeRuns: 0,
      pendingApprovals: 0,
      error: this.lastError
    }
  }
}
