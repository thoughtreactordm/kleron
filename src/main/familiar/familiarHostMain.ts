// familiar/familiarHostMain.ts — electron-bound: opens the Familiar store at
// userData/familiar/familiar.db (migrations under ./sql/, as routeLogDb.ts
// does) and switches the FamiliarHost with `familiar.enabled`.

import { app } from 'electron'
import { createRequire } from 'module'
import fs from 'fs'
import path from 'path'
import type Database from 'better-sqlite3'
import * as WorktreeService from '../git/WorktreeService'
import { applyMigrations } from '../services/migrations/MigrationRunner'
import { getExecutorRegistry } from '../services/executors/registryHost'
import { getProviderUsageService } from '../services/usage/providerUsageHost'
import { getSecretsService } from '../services/secretsHost'
import { settingsService } from '../services/SettingsService'
import { broadcast } from '../services/windowBroadcast'
import type { FamiliarStatus } from '../../shared/familiar/types'
import { FamiliarHost, FamiliarHostController, type FamiliarSettings } from './FamiliarHost'
import { FamiliarStore } from './store'

const nodeRequire = createRequire(__filename)

const familiarSqlModules = import.meta.glob('./sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

const familiarDir = (): string => path.join(app.getPath('userData'), 'familiar')

function openFamiliarStore(): { store: FamiliarStore; close(): void } {
  const file = path.join(familiarDir(), 'familiar.db')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const BetterSqlite3 = nodeRequire('better-sqlite3') as typeof import('better-sqlite3')
  const db: Database.Database = new BetterSqlite3(file)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    applyMigrations(db, familiarSqlModules)
  } catch (err) {
    db.close()
    throw err
  }
  return { store: new FamiliarStore(db), close: () => db.close() }
}

const readSettings = (): FamiliarSettings => ({
  'familiar.enabled': settingsService.get('familiar.enabled'),
  'familiar.name': settingsService.get('familiar.name'),
  'familiar.role': settingsService.get('familiar.role'),
  'familiar.maxConcurrentRuns': settingsService.get('familiar.maxConcurrentRuns'),
  'familiar.defaultDailyCapUsd': settingsService.get('familiar.defaultDailyCapUsd'),
  'familiar.runTimeoutMinutes': settingsService.get('familiar.runTimeoutMinutes')
})

const controller = new FamiliarHostController(
  () =>
    new FamiliarHost({
      executors: getExecutorRegistry(),
      usage: getProviderUsageService(),
      secrets: getSecretsService(),
      worktrees: WorktreeService,
      broadcast,
      openStore: openFamiliarStore,
      auditFile: path.join(familiarDir(), 'audit.jsonl'),
      settings: readSettings
    }),
  readSettings,
  broadcast
)

let unsubscribe: (() => void) | null = null

/** Follow `familiar.enabled` from now on (call once, after settings load). */
export function installFamiliarHost(): void {
  if (unsubscribe) return
  unsubscribe = settingsService.onChange(() => controller.apply())
  controller.apply()
}

/** The running host, or null while Familiar is off. */
export function getFamiliarHost(): FamiliarHost | null {
  return controller.host
}

export function familiarStatus(): FamiliarStatus {
  return controller.status()
}

/** Stop following settings and dispose the host (call on app quit). */
export function disposeFamiliarHost(): void {
  unsubscribe?.()
  unsubscribe = null
  controller.stop('quit')
}
