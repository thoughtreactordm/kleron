// familiar/events/eventSources.ts — event sources (spec-familiar-p3 P6–P8,
// §4.4), which replace the old Watchers design (spec-familiar §5.5). Each
// source a project access switches on is polled on the host pump, backing off
// while idle; a source that can `watch` (the board) is polled only when it
// says something changed. An event it sees opens a request through `RunEngine.openRequest`
// with `source: 'event'`: a host-written headline, the event's own words fenced
// as untrusted (D19), filed with the untrusted cap (P7), its turn in Ask (P8).
//
// Volume: a per-source daily cap, past which the rest fold into one "N more"
// request per source per day. Quiet periods (the access's default directive's)
// keep polling, but hold events and fold them into one request once they end.
// Electron-free, so vitest reaches it.

import {
  requestCardId,
  type EventSourceId,
  type FamiliarCardUpdate,
  type FamiliarEvent,
  type FamiliarNotice,
  type ProjectAccess,
  type RequestEventOrigin
} from '../../../shared/familiar/types'
import { inWallWindow, localDay, wallMinute } from '../../../shared/familiar/wallClock'
import type { GhAuthResult } from '../github'
import type { RunEngine } from '../RunEngine'
import type { EventSeen, FamiliarStore } from '../store'
import { oneLine } from '../supervisor'

/** How often a source polls while events come in; idle polls back off from here. */
export const EVENT_POLL_INTERVAL_MS = 10 * 60_000

/** Idle backoff stops at this many intervals. */
export const EVENT_BACKOFF_MAX_FACTOR = 6

/** A parked source re-checks gh this often. */
export const EVENT_PARK_RECHECK_MS = 60 * 60_000

/** How much of an event's payload its request keeps for Details; the turn gets the same. */
export const EVENT_PAYLOAD_MAX_CHARS = 6_000

/** What a source reads back from its last poll. */
export interface EventPollState {
  /** The source's own cursor; null on its first poll. */
  cursor: unknown
  etag: string | null
  /** Whether an event key was seen already, so a source skips costly reads for it. */
  seen(key: string): boolean
}

export interface EventPoll {
  events: FamiliarEvent[]
  cursor: unknown
  /** The response's ETag for the next poll; undefined keeps the last one. */
  etag?: string | null
}

/** One source polling one project (§4.4). */
export interface EventSource {
  id: EventSourceId
  projectRoot: string
  intervalMs: number
  /** More new events than this in one poll open one folded request, not one each. */
  foldOver?: number
  poll(state: EventPollState): Promise<EventPoll>
}

/** A kind of source, as the registry knows it: how to make one for a project and word its asks. */
export interface EventSourceKind {
  id: EventSourceId
  /** Its name in headlines and notices: "CI". */
  label: string
  /** Needs `gh auth status` to pass (the WS31-11 preflight); parked with a notice while it fails. */
  github: boolean
  create(access: ProjectAccess & { projectRoot: string }): EventSource
  /** The first turn's ask for one event's request, in the host's words. */
  ask(event: FamiliarEvent): string
  /**
   * Push instead of poll: call `changed` when the project's data moves, and
   * the source polls then (and once on subscribing), never on the pump.
   * Returns the unsubscribe.
   */
  watch?(access: ProjectAccess & { projectRoot: string }, changed: () => void): () => void
}

export interface EventSourcesDeps {
  store: Pick<
    FamiliarStore,
    | 'listAccesses'
    | 'defaultDirective'
    | 'getEventState'
    | 'saveEventState'
    | 'getEventSeen'
    | 'markEventSeen'
    | 'setEventRequest'
    | 'listHeldEvents'
    | 'listUnsettledEvents'
    | 'markEventSettled'
    | 'countEventRequests'
    | 'countEventsIn'
  >
  engine: Pick<RunEngine, 'openRequest' | 'withdrawRequest'>
  kinds: EventSourceKind[]
  settings: () => { dailyCap: number }
  ghAuthStatus?: (projectRoot: string) => Promise<GhAuthResult>
  alert?: (notice: FamiliarNotice) => void
  /** The display name for notices. */
  name?: () => string
  now?: () => number
}

type Polled = ProjectAccess & { projectRoot: string }

/** The "N more" request a source folds into once its daily cap is spent. */
export function eventOverflowId(accessId: string, source: EventSourceId, day: string): string {
  return requestCardId(`events-${source}-${accessId}-${day}`)
}

/** `text` cut to its last `max` characters, on a line break when one is near. */
export function clipTail(text: string, max = EVENT_PAYLOAD_MAX_CHARS): string {
  const trimmed = text.trimEnd()
  if (trimmed.length <= max) return trimmed
  const cut = trimmed.slice(-max)
  const nl = cut.indexOf('\n')
  return `…\n${nl >= 0 && nl < 200 ? cut.slice(nl + 1) : cut}`
}

const markdownLink = (title: string, url?: string): string =>
  url ? `[${title.replace(/[[\]]/g, '')}](${url})` : title

/** A watched source's key: one subscription per kind and access. */
const watchKey = (kind: EventSourceId, accessId: string): string => `${kind}:${accessId}`

export class EventSources {
  private polling: Promise<void> | null = null
  private disposed = false
  /** Live subscriptions of watched sources, by `watchKey`. */
  private readonly watches = new Map<string, { root: string; off: () => void }>()
  /** Watched sources that said something changed since their last poll. */
  private readonly dirty = new Set<string>()

  constructor(private readonly deps: EventSourcesDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /**
   * Poll every source that's due, then open what quiet periods held once they
   * end. A tick while one is still polling joins it.
   */
  tick(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    this.polling ??= this.pollAll().finally(() => {
      this.polling = null
      // A change that came in mid-poll is read now, not on the next pump.
      if (this.dirty.size && !this.disposed) void this.tick()
    })
    return this.polling
  }

  dispose(): void {
    this.disposed = true
    for (const w of this.watches.values()) w.off()
    this.watches.clear()
  }

  /** Subscribe watched sources the accesses switched on, and drop the rest. True for a polled source. */
  private syncWatch(access: Polled, kind: EventSourceKind, live: Set<string>): boolean {
    if (!kind.watch) return true
    const key = watchKey(kind.id, access.id)
    live.add(key)
    const had = this.watches.get(key)
    if (had?.root === access.projectRoot) return this.dirty.delete(key)
    had?.off()
    const changed = (): void => {
      if (this.disposed) return
      this.dirty.add(key)
      void this.tick()
    }
    this.watches.set(key, { root: access.projectRoot, off: kind.watch(access, changed) })
    // A first read catches what changed while it wasn't watching.
    this.dirty.delete(key)
    return true
  }

  private async pollAll(): Promise<void> {
    const kinds = new Map(this.deps.kinds.map((k) => [k.id, k]))
    const auth = new Map<string, Promise<GhAuthResult>>()
    const live = new Set<string>()
    for (const access of this.deps.store.listAccesses({ kind: 'project', status: 'active' })) {
      const root = access.projectRoot
      if (!root || !access.eventSources?.length) continue
      const polled: Polled = { ...access, projectRoot: root }
      for (const id of access.eventSources) {
        const kind = kinds.get(id)
        if (!kind || this.disposed) continue
        if (!this.syncWatch(polled, kind, live)) continue
        try {
          await this.pollOne(polled, kind, auth)
          this.flushHeld(polled, kind)
        } catch (err) {
          console.warn(`[familiar] the ${kind.label} event source failed:`, err)
        }
      }
    }
    if (this.disposed) return
    for (const [key, w] of this.watches) {
      if (live.has(key)) continue
      w.off()
      this.watches.delete(key)
      this.dirty.delete(key)
    }
  }

  private async pollOne(
    access: Polled,
    kind: EventSourceKind,
    auth: Map<string, Promise<GhAuthResult>>
  ): Promise<void> {
    const { store } = this.deps
    const root = access.projectRoot
    const state = store.getEventState(kind.id, root)
    const now = this.now()
    if (!kind.watch && state?.backoffUntil != null && now < state.backoffUntil) return
    if (kind.github && this.deps.ghAuthStatus) {
      let check = auth.get(root)
      if (!check) auth.set(root, (check = this.deps.ghAuthStatus(root)))
      const result = await check
      if (!result.ok) {
        if (!state?.parked) this.notifyParked(access, kind, result.error)
        store.saveEventState(kind.id, root, {
          parked: result.error,
          backoffUntil: now + EVENT_PARK_RECHECK_MS
        })
        return
      }
    }
    const source = kind.create(access)
    let poll: EventPoll
    try {
      poll = await source.poll({
        cursor: state?.cursor ?? null,
        etag: state?.etag ?? null,
        seen: (key) => store.getEventSeen(kind.id, root, key) !== null
      })
    } catch (err) {
      // A failed poll is transient (offline, rate limited): back off quietly.
      console.warn(`[familiar] ${kind.label} poll failed for ${access.name}:`, err)
      store.saveEventState(kind.id, root, {
        parked: null,
        lastPolledAt: now,
        backoffUntil: now + this.idleDelay(source, state)
      })
      return
    }
    if (this.disposed) return
    const quiet = this.quiet(access)
    let opened = 0
    let events = poll.events
    if (!quiet && source.foldOver !== undefined) {
      const fresh = events.filter(
        (e) => e.settles === undefined && !store.getEventSeen(kind.id, root, e.key)
      )
      if (fresh.length > source.foldOver) {
        if (this.open(access, kind, fresh, 'poll')) opened++
        events = events.filter((e) => !fresh.includes(e))
      }
    }
    for (const event of events) {
      if (this.disposed) return
      if (this.receive(access, kind, event, quiet)) opened++
    }
    store.saveEventState(kind.id, root, {
      cursor: poll.cursor,
      ...(poll.etag !== undefined && { etag: poll.etag }),
      parked: null,
      lastPolledAt: now,
      backoffUntil: now + (opened ? source.intervalMs : this.idleDelay(source, state))
    })
  }

  /** The next poll's delay after an idle one: double the last, up to the cap. */
  private idleDelay(
    source: EventSource,
    state: { lastPolledAt: number | null; backoffUntil: number | null } | null
  ): number {
    const last =
      state?.lastPolledAt != null && state.backoffUntil != null
        ? state.backoffUntil - state.lastPolledAt
        : 0
    const max = source.intervalMs * EVENT_BACKOFF_MAX_FACTOR
    return Math.min(max, Math.max(source.intervalMs, last * 2))
  }

  /** Whether the access's default directive is in one of its quiet periods now. */
  private quiet(access: ProjectAccess): boolean {
    const schedule = this.deps.store.defaultDirective(access.id)?.schedule
    if (!schedule?.quietPeriods.length) return false
    const minute = wallMinute(this.now(), schedule.timezone)
    return schedule.quietPeriods.some((q) => inWallWindow(minute, q))
  }

  /** Take one event: settle earlier ones, skip a repeat, hold it, or open its request. True when it opened one. */
  private receive(
    access: Polled,
    kind: EventSourceKind,
    event: FamiliarEvent,
    quiet: boolean
  ): boolean {
    const { store } = this.deps
    const root = access.projectRoot
    if (store.getEventSeen(kind.id, root, event.key)) return false
    if (event.settles !== undefined) {
      this.settle(access, kind, event)
      return false
    }
    if (quiet) {
      store.markEventSeen({
        source: kind.id,
        projectRoot: root,
        key: event.key,
        at: this.now(),
        event
      })
      return false
    }
    return this.open(access, kind, [event])
  }

  /** A later event settled earlier ones (a re-run passed): each request they opened says so. */
  private settle(access: Polled, kind: EventSourceKind, event: FamiliarEvent): void {
    const { store } = this.deps
    const root = access.projectRoot
    const settled = store.listUnsettledEvents(kind.id, root, event.settles!)
    if (!settled.length) return
    const at = this.now()
    const requests = new Set<string>()
    for (const seen of settled) {
      store.markEventSettled(kind.id, root, seen.key, at)
      if (seen.requestId) requests.add(seen.requestId)
    }
    for (const requestId of requests) {
      if (event.withdraws) {
        this.withdrawOrWarn(requestId, event.title)
        continue
      }
      this.openOrWarn({
        id: requestId,
        source: 'event',
        accessId: access.id,
        text: event.title,
        origin: { event: this.origin(event) },
        update: {
          headline: event.title,
          ...(event.url && { body: markdownLink('Run', event.url) })
        }
      })
    }
    store.markEventSeen({
      source: kind.id,
      projectRoot: root,
      key: event.key,
      at,
      requestId: [...requests][0] ?? null
    })
  }

  /** Open quiet-period events once the quiet ends, folded into one request per source. */
  private flushHeld(access: Polled, kind: EventSourceKind): void {
    const held = this.deps.store.listHeldEvents(kind.id, access.projectRoot)
    if (!held.length || this.quiet(access)) return
    this.open(
      access,
      kind,
      held.flatMap((h: EventSeen) => (h.event ? [h.event] : [])),
      'held'
    )
  }

  /**
   * Open a request for `events`: one for a single event, one folded for
   * several (a quiet period's, or a poll's past the source's `foldOver`), or
   * past the daily cap the day's "N more" request. Events already held are
   * pointed at it. True when it opened.
   */
  private open(
    access: Polled,
    kind: EventSourceKind,
    events: FamiliarEvent[],
    fold?: 'held' | 'poll'
  ): boolean {
    if (!events.length) return false
    const { store } = this.deps
    const root = access.projectRoot
    const now = this.now()
    const day = localDay(new Date(now))
    const overflowId = eventOverflowId(access.id, kind.id, day)
    const startOfDay = new Date(now).setHours(0, 0, 0, 0)
    const cap = Math.max(1, Math.floor(this.deps.settings().dailyCap))
    const spent = store.countEventRequests(kind.id, root, startOfDay, overflowId) >= cap
    const requestId = spent
      ? this.overflow(access, kind, events, overflowId)
      : this.openOrWarn(
          events.length === 1
            ? this.single(access, kind, events[0])
            : this.folded(access, kind, events, fold ?? 'held')
        )
    if (!requestId) return false
    const keys = events.map((e) => e.key)
    if (fold === 'held') store.setEventRequest(kind.id, root, keys, requestId)
    else {
      for (const key of keys) {
        store.markEventSeen({ source: kind.id, projectRoot: root, key, at: now, requestId })
      }
    }
    return true
  }

  private origin(event: FamiliarEvent, count?: number): RequestEventOrigin {
    return {
      source: event.source,
      kind: event.kind,
      key: event.key,
      ...(event.url && { url: event.url }),
      ...(event.payload.trim() && { payload: clipTail(event.payload) }),
      ...(count && count > 1 && { count })
    }
  }

  private single(
    access: Polled,
    kind: EventSourceKind,
    event: FamiliarEvent
  ): Parameters<RunEngine['openRequest']>[0] {
    return {
      source: 'event',
      accessId: access.id,
      ...(event.directiveId && { directiveId: event.directiveId }),
      ...(event.board && { board: event.board }),
      ...(event.context?.length && { context: event.context }),
      text: kind.ask(event),
      mode: 'ask',
      turn: true,
      payload: clipTail(event.payload),
      origin: { event: this.origin(event) },
      update: {
        headline: oneLine(event.title, 120),
        ...(event.url && { body: markdownLink('Open it on GitHub', event.url) })
      }
    }
  }

  /** Several events a quiet period held, or one poll brought, as one request with one turn. */
  private folded(
    access: Polled,
    kind: EventSourceKind,
    events: FamiliarEvent[],
    fold: 'held' | 'poll'
  ): Parameters<RunEngine['openRequest']>[0] {
    const n = events.length
    const when = fold === 'held' ? 'during a quiet period' : 'at once'
    const each = Math.floor(EVENT_PAYLOAD_MAX_CHARS / n)
    const payload = events
      .map((e, i) => `### Event ${i + 1}: ${e.title}\n${clipTail(e.payload, each)}`)
      .join('\n\n')
    return {
      source: 'event',
      accessId: access.id,
      text:
        `${n} ${kind.label} events came in ${when}. Take each in turn:\n\n` +
        events.map((e, i) => `${i + 1}. ${kind.ask(e)}`).join('\n'),
      mode: 'ask',
      turn: true,
      payload,
      origin: { event: { ...this.origin(events[0], n), payload: clipTail(payload) } },
      update: {
        headline:
          fold === 'held'
            ? `${n} ${kind.label} events while it was quiet`
            : `${n} new ${kind.label} events`,
        body: events.map((e) => `- ${markdownLink(oneLine(e.title, 120), e.url)}`).join('\n')
      }
    }
  }

  /** Past the daily cap: the day's "N more" request gains these, with no turn. */
  private overflow(
    access: Polled,
    kind: EventSourceKind,
    events: FamiliarEvent[],
    overflowId: string
  ): string | null {
    const n = this.deps.store.countEventsIn(kind.id, access.projectRoot, overflowId) + events.length
    const update: Omit<FamiliarCardUpdate, 'at' | 'author'> = {
      headline: `${n} more ${kind.label} ${n === 1 ? 'event' : 'events'} today`,
      body: events.map((e) => `- ${markdownLink(oneLine(e.title, 120), e.url)}`).join('\n'),
      next: `Past today's cap of ${this.deps.settings().dailyCap} requests. Reply to look into them.`
    }
    return this.openOrWarn({
      id: overflowId,
      source: 'event',
      accessId: access.id,
      text: `Look into the ${kind.label} events past today's cap.`,
      origin: { event: { ...this.origin(events[0], n), kind: 'folded' } },
      update
    })
  }

  private openOrWarn(input: Parameters<RunEngine['openRequest']>[0]): string | null {
    try {
      return this.deps.engine.openRequest(input).requestId
    } catch (err) {
      console.warn('[familiar] an event opened no request:', err)
      return null
    }
  }

  private withdrawOrWarn(requestId: string, headline: string): void {
    try {
      this.deps.engine.withdrawRequest(requestId, headline)
    } catch (err) {
      console.warn('[familiar] an event could not withdraw its request:', err)
    }
  }

  private notifyParked(access: ProjectAccess, kind: EventSourceKind, error: string): void {
    const name = this.deps.name?.() ?? 'Familiar'
    this.deps.alert?.({
      kind: 'blocked',
      title: `${name}: ${kind.label} events paused for ${access.name}`,
      body:
        `GitHub sign-in failed (${error}). Run \`gh auth login\`, and the source picks up ` +
        'again within the hour.'
    })
  }
}
