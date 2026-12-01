// How far back finished history is kept (`storage.historyRetentionDays`). The
// delegate route log and the squad's done jobs, closed asks, routes and briefs
// are pruned past it at startup (WS48-5). Chats are never pruned.

import { settingsService } from './SettingsService'

const DAY_MS = 24 * 60 * 60 * 1000

/** The epoch ms before which finished history goes. */
export function historyCutoff(now = Date.now()): number {
  return now - settingsService.get('storage.historyRetentionDays') * DAY_MS
}
