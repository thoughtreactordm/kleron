// familiar/FamiliarHost.ts — owns Familiar's lifetime (spec-familiar D2, §5.1,
// §8). Everything it needs arrives as constructor arguments, and it never
// imports the renderer or electron, so P5 can build it in a process with no
// window. `familiarHostMain.ts` supplies the electron-bound pieces and flips it
// with `familiar.enabled`.

import type * as WorktreeService from '../git/WorktreeService'
import type { ExecutorRegistry } from '../services/executors/ExecutorRegistry'
import type { ProviderUsageService } from '../services/usage/ProviderUsageService'
import type { SecretsService } from '../services/SecretsService'
import type { SettingsSchema } from '../../shared/settings/types'
import {
  FAMILIAR_IPC,
  type FamiliarStatus,
  type FamiliarTopic,
  type InboxItem
} from '../../shared/familiar/types'
import { FamiliarAuditLog } from './audit'
import type { FamiliarStore } from './store'

/** The git worktree operations a run needs (a module of functions, not a class). */
export type FamiliarWorktrees = Pick<
  typeof WorktreeService,
  'createWorktree' | 'listWorktrees' | 'removeWorktree' | 'getWorktreeChanges'
>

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
>

export interface FamiliarHostDeps {
  executors: ExecutorRegistry
  usage: ProviderUsageService
  secrets: SecretsService
  worktrees: FamiliarWorktrees
  /** Fan-out to every window (and any main-process tap). */
  broadcast: (channel: string, ...args: unknown[]) => void
  /** Open (and migrate) the store. Called once, by the constructor. */
  openStore: () => FamiliarStoreHandle
  auditFile: string
  settings: () => FamiliarSettings
  /** Local day for the inbox's brief, `YYYY-MM-DD`. */
  today?: () => string
}

/** Why the host is going down. Only `disabled` parks runs; `quit` leaves them for startup recovery (§8). */
export type FamiliarDisposeReason = 'disabled' | 'quit'

export function localDay(now = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export class FamiliarHost {
  readonly store: FamiliarStore
  readonly audit: FamiliarAuditLog
  private readonly handle: FamiliarStoreHandle
  private disposed = false

  constructor(readonly deps: FamiliarHostDeps) {
    this.handle = deps.openStore()
    this.store = this.handle.store
    this.audit = new FamiliarAuditLog(deps.auditFile)
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  start(): void {
    this.syncIdentity()
    this.notify('status')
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

  /** Tell the renderer a read is stale. */
  notify(topic: FamiliarTopic): void {
    this.deps.broadcast(FAMILIAR_IPC.changed, { topic })
  }

  /** Stop, keeping the store on disk (§8). Idempotent. */
  dispose(reason: FamiliarDisposeReason): void {
    if (this.disposed) return
    this.disposed = true
    let parked = 0
    if (reason === 'disabled') parked = this.store.parkRunning('Familiar was turned off')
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
