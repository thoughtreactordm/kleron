// Each PM root a live space owns gets its own kanban, workstream, wiki and prose watchers and
// project model; events are tagged with the spaces whose PM root they are. `syncPmWatchers` starts
// new roots, stops dropped ones and leaves the rest alone.

import { canonicalLocalPath } from '@shared/platform'
import { KanbanWatcher } from './KanbanWatcher'
import { WorkstreamWatcher } from './WorkstreamWatcher'
import { WikiWatcher } from './WikiWatcher'
import { WikiService, shareLinkCache, unshareLinkCache } from './WikiService'
import { ProseConfigService } from './ProseConfigService'
import { startProjectModel, stopProjectModel } from './projectModel/registry'
import { createBoardGitProbe, detectAndHealGitWipe, snapshotBoard } from './BoardBackupService'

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

/** Heal a git-wiped local board, then seed the git-immune mirror. Run once per started root. */
export async function protectBoard(root: string): Promise<void> {
  const probe = createBoardGitProbe(root)
  try {
    await detectAndHealGitWipe(root, probe)
    await snapshotBoard(root, { probe })
  } catch {
    // Best-effort mirror seed/heal; normal reads also auto-heal.
  }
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
