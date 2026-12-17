// shared/familiar/squadAskBatch.ts — grouping keys, target labels, and summary
// copy for batched "Needs you" asks (spec-squad-hardening §4, SH8). Shared by
// main (Discord, thread coalescing) and renderer (HubNeedsYou, FamiliarPeek) so
// every surface groups and labels asks the same way. Browser-safe (no node:*).

import type { JobState, SquadAsk } from './squad'

export type DeleteTargetKind = 'branch' | 'card' | 'doc' | 'file' | 'item'

/** Browser-safe read of a delete ask's target kind and compact display label. */
export function deleteTargetInfo(target: string): { kind: DeleteTargetKind; display: string } {
  const trimmed = target.trim()
  const m = /^(branch|card|doc|file)\s+(.+)$/i.exec(trimmed)
  if (!m) return { kind: 'item', display: trimmed }
  const kind = m[1].toLowerCase() as Exclude<DeleteTargetKind, 'item'>
  const ref = m[2].trim()
  if (kind === 'branch') {
    return { kind, display: ref.replace(/^refs\/heads\//, '').replace(/^origin\//, '') }
  }
  if (kind === 'doc') return { kind, display: ref.replace(/\.md$/i, '') }
  return { kind, display: ref }
}

/**
 * The secondary grouping discriminator within an ask kind (SH8):
 * - `delete`: target kind (`branch` | `card` | `doc` | `file`)
 * - `doc-edit`: target (`playbook` | `you`)
 * - `memory` (legacy): memory op (`add` | `update` | `retire`)
 * - otherwise: `ask.kind`
 */
export function askSubKind(ask: SquadAsk): string {
  if (ask.kind === 'delete') return deleteTargetInfo(ask.target).kind
  if (ask.kind === 'doc-edit') return ask.target
  if (ask.kind === 'memory') return ask.op
  return ask.kind
}

/** Whether an ask supports bulk `do` / `dismiss` batching (`actOnAsks`). */
export function isBatchableAsk(ask: SquadAsk, jobState?: JobState | null): boolean {
  if (ask.kind === 'route' || ask.kind === 'domain') return false
  // A stuck job's ask carries job-level actions (hint/retry, take over, to-do).
  if (ask.kind === 'stuck' && jobState === 'stuck') return false
  return true
}

/** Stable grouping key sharing `(familiar, jobId, kind, subKind)` (SH8). */
export function askGroupKey(familiar: string | null, ask: SquadAsk): string {
  const jobId = 'jobId' in ask ? ask.jobId : ''
  return `${familiar ?? ''}\0${jobId}\0${ask.kind}\0${askSubKind(ask)}`
}

export type GroupedAskEntry<T> =
  | { kind: 'single'; item: T }
  | {
      kind: 'batch'
      key: string
      askKind: SquadAsk['kind']
      subKind: string
      items: T[]
    }

/**
 * Partition asks in order: any `>= 2` batchable asks sharing
 * `(familiar, jobId, kind, subKind)` become a single batch at the position of
 * their first ask; everything else stays a single item.
 */
export function groupAsks<T>(
  items: readonly T[],
  read: (item: T) => { familiar: string | null; ask: SquadAsk; jobState?: JobState | null }
): GroupedAskEntry<T>[] {
  const buckets = new Map<string, { askKind: SquadAsk['kind']; subKind: string; items: T[] }>()
  const order: ({ kind: 'single'; item: T } | { kind: 'bucket'; key: string })[] = []
  for (const item of items) {
    const { familiar, ask, jobState } = read(item)
    if (!isBatchableAsk(ask, jobState)) {
      order.push({ kind: 'single', item })
      continue
    }
    const key = askGroupKey(familiar, ask)
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = { askKind: ask.kind, subKind: askSubKind(ask), items: [] }
      buckets.set(key, bucket)
      order.push({ kind: 'bucket', key })
    }
    bucket.items.push(item)
  }
  const out: GroupedAskEntry<T>[] = []
  for (const entry of order) {
    if (entry.kind === 'single') {
      out.push(entry)
      continue
    }
    const bucket = buckets.get(entry.key)!
    if (bucket.items.length >= 2) {
      out.push({
        kind: 'batch',
        key: entry.key,
        askKind: bucket.askKind,
        subKind: bucket.subKind,
        items: bucket.items
      })
    } else {
      out.push({ kind: 'single', item: bucket.items[0] })
    }
  }
  return out
}

/** Plural noun for a delete sub-kind (e.g. `remote branches`, `wiki docs`). */
export function deleteNoun(subKind: string, count: number): string {
  const plural = count !== 1
  switch (subKind) {
    case 'branch':
      return plural ? 'remote branches' : 'remote branch'
    case 'card':
      return plural ? 'cards' : 'card'
    case 'doc':
      return plural ? 'wiki docs' : 'wiki doc'
    case 'file':
      return plural ? 'files' : 'file'
    default:
      return plural ? 'items' : 'item'
  }
}

/** Compact summary header for Kleron UI (`HubSquadAskBatch`, `FamiliarPeek`). */
export function batchSummary(askKind: SquadAsk['kind'], subKind: string, count: number): string {
  const s = count !== 1 ? 's' : ''
  switch (askKind) {
    case 'delete':
      return `Delete ${count} ${deleteNoun(subKind, count)}`
    case 'handoff':
      return `File ${count} card${s} for other Familiars`
    case 'doc-edit':
      return subKind === 'you'
        ? `Update About you (${count} edit${s})`
        : `Update playbook (${count} edit${s})`
    case 'memory':
      if (subKind === 'retire') return `Forget ${count} note${s} about you`
      if (subKind === 'update') return `Update ${count} note${s} about you`
      return `Remember ${count} note${s} about you`
    case 'post':
      return `Send ${count} draft${s}`
    case 'spend':
      return `Allow ${count} spend request${s}`
    case 'stuck':
      return `${count} note${s} from a job`
    default:
      return `${count} item${s} need you`
  }
}

/** Discord message title & thread coalesced job line for a batch of asks. */
export function batchTitle(askKind: SquadAsk['kind'], subKind: string, count: number): string {
  const s = count !== 1 ? 's' : ''
  switch (askKind) {
    case 'delete':
      return `Wants to delete ${count} ${deleteNoun(subKind, count)}`
    case 'handoff':
      return `Wants to file ${count} card${s} for other Familiars`
    case 'doc-edit':
      return subKind === 'you'
        ? `Wants to update About you (${count} edit${s})`
        : `Wants to update its playbook (${count} edit${s})`
    case 'memory':
      if (subKind === 'retire') return `Wants to forget ${count} note${s} about you`
      if (subKind === 'update') return `Wants to update ${count} note${s} about you`
      return `Wants to remember ${count} note${s} about you`
    case 'post':
      return `Wants to post ${count} draft${s}`
    case 'spend':
      return `Wants to spend (${count} request${s})`
    default:
      return `${count} item${s} need you`
  }
}

export interface BatchActionCopy {
  doAll: (count: number) => string
  doSelected: (count: number) => string
  dismissAll: string
  dismissUnselected: string
  doColor: 'error' | 'primary' | 'neutral'
  doIcon: string
  doneVerb: string
  dismissVerb: string
}

/** Button labels, colors, and settlement verbs for a batched ask group. */
export function batchActionCopy(askKind: SquadAsk['kind'], subKind: string): BatchActionCopy {
  switch (askKind) {
    case 'delete':
      return {
        doAll: (n) => `Delete all (${n})`,
        doSelected: (n) => `Delete selected (${n})`,
        dismissAll: 'Keep all',
        dismissUnselected: 'Keep unselected',
        doColor: 'error',
        doIcon: 'i-lucide-trash-2',
        doneVerb: 'Deleted',
        dismissVerb: 'Kept'
      }
    case 'handoff':
      return {
        doAll: (n) => `File all (${n})`,
        doSelected: (n) => `File selected (${n})`,
        dismissAll: 'Dismiss all',
        dismissUnselected: 'Dismiss unselected',
        doColor: 'primary',
        doIcon: 'i-lucide-file-plus',
        doneVerb: 'Filed',
        dismissVerb: 'Dismissed'
      }
    case 'doc-edit':
      return {
        doAll: (n) => `Apply all (${n})`,
        doSelected: (n) => `Apply selected (${n})`,
        dismissAll: 'Dismiss all',
        dismissUnselected: 'Dismiss unselected',
        doColor: 'primary',
        doIcon: 'i-lucide-check',
        doneVerb: 'Applied',
        dismissVerb: 'Dismissed'
      }
    case 'memory':
      if (subKind === 'retire') {
        return {
          doAll: (n) => `Forget all (${n})`,
          doSelected: (n) => `Forget selected (${n})`,
          dismissAll: 'Dismiss all',
          dismissUnselected: 'Dismiss unselected',
          doColor: 'primary',
          doIcon: 'i-lucide-eraser',
          doneVerb: 'Forgotten',
          dismissVerb: 'Dismissed'
        }
      }
      return {
        doAll: (n) => `Keep all (${n})`,
        doSelected: (n) => `Keep selected (${n})`,
        dismissAll: 'Dismiss all',
        dismissUnselected: 'Dismiss unselected',
        doColor: 'primary',
        doIcon: 'i-lucide-check',
        doneVerb: 'Kept',
        dismissVerb: 'Dismissed'
      }
    case 'post':
      return {
        doAll: (n) => `Send all (${n})`,
        doSelected: (n) => `Send selected (${n})`,
        dismissAll: 'Dismiss all',
        dismissUnselected: 'Dismiss unselected',
        doColor: 'primary',
        doIcon: 'i-lucide-send',
        doneVerb: 'Sent',
        dismissVerb: 'Dismissed'
      }
    case 'spend':
      return {
        doAll: (n) => `Allow all (${n})`,
        doSelected: (n) => `Allow selected (${n})`,
        dismissAll: 'Wait all',
        dismissUnselected: 'Wait unselected',
        doColor: 'primary',
        doIcon: 'i-lucide-check',
        doneVerb: 'Allowed',
        dismissVerb: 'Waiting'
      }
    default:
      return {
        doAll: (n) => `Got it (${n})`,
        doSelected: (n) => `Got it (${n})`,
        dismissAll: 'Dismiss all',
        dismissUnselected: 'Dismiss unselected',
        doColor: 'neutral',
        doIcon: 'i-lucide-check',
        doneVerb: 'Answered',
        dismissVerb: 'Dismissed'
      }
  }
}

/** Compact per-item display label inside an expanded batch or Discord list. */
export function askItemTargetLabel(ask: SquadAsk): string {
  switch (ask.kind) {
    case 'delete':
      return deleteTargetInfo(ask.target).display
    case 'handoff':
      return ask.title
    case 'doc-edit':
      return ask.summary
    case 'memory':
      return ask.entry.summary
    case 'post':
      return ask.target
    case 'spend':
      return ask.why
    case 'stuck':
      return ask.note
    case 'route':
      return ask.title
    case 'domain':
      return ask.draft.name
  }
}
