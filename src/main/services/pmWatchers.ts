// =============================================================================
// PM watchers — one set per live space's PM root (WS35-10, spec-hub H2)
// =============================================================================
// A hidden space keeps watching its board, workstreams, wiki and prose config,
// so each PM root a live space owns gets its own KanbanWatcher,
// WorkstreamWatcher, WikiWatcher, prose watcher and project model (WS3-15).
// Every event they send is tagged with the spaces whose PM root it is. `syncPmWatchers` reconciles the
// set to `getLivePmRoots()` like FileWatcherService.start does for folders:
// new roots start, dropped roots stop, the rest are left alone.
// =============================================================================

import { canonicalLocalPath } from '@shared/platform'
import { KanbanWatcher } from './KanbanWatcher'
import { WorkstreamWatcher } from './WorkstreamWatcher'
import { WikiWatcher } from './WikiWatcher'
import { WikiService, shareLinkCache, unshareLinkCache } from './WikiService'
import { ProseConfigService } from './ProseConfigService'
import { startProjectModel, stopProjectModel } from './projectModel/registry'
import { detectAndHealGitWipe, snapshotBoard } from './BoardBackupService'

interface PmWatchSet {
  root: string
  kanban: KanbanWatcher
  workstreams: WorkstreamWatcher
  wiki: WikiWatcher
  prose: ProseConfigService
}

const watched = new Map<string, PmWatchSet>()

function startRoot(root: string): PmWatchSet {
  const kanban = new KanbanWatcher()
  const set: PmWatchSet = {
    root,
    kanban,
    workstreams: new WorkstreamWatcher(),
    wiki: new WikiWatcher({
      service: new WikiService(() => root),
      subscribeKanbanChanged: (listener) => kanban.onChanged(listener)
    }),
    prose: new ProseConfigService(() => root)
  }
  kanban.start(root)
  set.workstreams.start(root)
  // Heal any git-wiped local board on space open, then ensure the git-immune mirror is seeded.
  void detectAndHealGitWipe(root)
    .then(() => snapshotBoard(root))
    .catch(() => {
      // Best-effort mirror seed/heal; normal reads also auto-heal.
    })
  // Share the link cache before the first index build, so the visible-space
  // singleton and bound tools read the index this watcher keeps fresh.
  shareLinkCache(root)
  set.wiki.start(root)
  try {
    set.prose.start()
  } catch (err) {
    console.warn(`[pmWatchers] prose watch failed for ${root}:`, err)
  }
  startProjectModel(root)
  return set
}

function stopRoot(root: string, set: PmWatchSet): void {
  set.kanban.stop()
  set.workstreams.stop()
  set.wiki.stop()
  unshareLinkCache(root)
  set.prose.stop()
  stopProjectModel(root)
}

/**
 * Watch exactly `pmRoots`. Returns the roots that started watching just now,
 * the ones whose board and vault the caller may auto-initialize.
 */
export function syncPmWatchers(pmRoots: string[]): string[] {
  const desired = new Map<string, string>()
  for (const root of pmRoots) {
    const key = canonicalLocalPath(root)
    if (!desired.has(key)) desired.set(key, root)
  }
  for (const [key, set] of watched) {
    if (!desired.has(key)) {
      stopRoot(set.root, set)
      watched.delete(key)
    }
  }
  const started: string[] = []
  for (const [key, root] of desired) {
    if (watched.has(key)) continue
    watched.set(key, startRoot(root))
    started.push(root)
  }
  return started
}

/** Stop every PM watcher (quit). */
export function stopPmWatchers(): void {
  syncPmWatchers([])
}
