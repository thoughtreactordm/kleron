// familiar/events/board.ts — the `board` event source (spec-familiar-p3 §4.4):
// a card that gains a label or enters a column a directive's `match.board`
// names opens a request under that directive, with the card pinned. It polls
// nothing: the project's board watcher says when `.kleron/` changed, and the
// source diffs every card's labels and column against the last snapshot it
// kept as its cursor, so changes made while Kleron was closed still count.
//
// A trigger undone before its request starts (the label removed, the card
// moved on) withdraws it. Cards a chat or a Familiar run holds don't trigger.
// The card's text is untrusted: it reaches the turn only as the fenced
// payload, never in the host's ask. Electron-free.

import type { KanbanBoardSnapshot, KanbanCard } from '../../../shared/kanban'
import type {
  BoardTrigger,
  Directive,
  FamiliarEvent,
  ProjectAccess
} from '../../../shared/familiar/types'
import type { FamiliarStore } from '../store'
import { oneLine } from '../supervisor'
import {
  EVENT_POLL_INTERVAL_MS,
  type EventPoll,
  type EventPollState,
  type EventSource,
  type EventSourceKind
} from './eventSources'

/** What the source kept of each card at its last read. */
export interface BoardCursor {
  cards: Record<string, { labels: string[]; status: string }>
}

export interface BoardDeps {
  store: Pick<FamiliarStore, 'listDirectives'>
  readBoard(projectRoot: string): KanbanBoardSnapshot | null
  /** Task ids a chat or a Familiar run holds under the access: they never trigger. */
  held(projectRoot: string, accessId: string): Set<string>
  /** Call `changed` whenever the project's board changes; returns the unsubscribe. */
  watch(projectRoot: string, changed: () => void): () => void
}

const norm = (s: string): string => s.trim().toLowerCase()

/** A ULID, the only task id the host's own words name. */
const TASK_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/i
const WORKSTREAM_ID = /^[A-Z][A-Z0-9]*-\d+$/i

/** How the host names a card in its own words: its workstream id, else its task id. */
function cardRef(card: Pick<KanbanCard, 'taskId' | 'workstreamId'>): string {
  if (card.workstreamId && WORKSTREAM_ID.test(card.workstreamId)) return card.workstreamId
  return TASK_ID.test(card.taskId) ? card.taskId : 'a card'
}

/** One rule a directive's `match.board` sets, as an event key part: `label:<l>` or `column:<id>`. */
const ruleKey = (t: BoardTrigger): string =>
  t.label ? `label:${norm(t.label)}` : `column:${t.column}`

/** The key prefix every request one rule opened on one card shares. */
export const boardTriggerPrefix = (taskId: string, t: BoardTrigger): string =>
  `card:${taskId}:${ruleKey(t)}:`

interface Rule {
  trigger: BoardTrigger
  directives: Directive[]
}

/** The board rules of the access's live directives, one per label or column, each with every directive that names it. */
function boardRules(directives: Directive[]): {
  labels: Map<string, Rule>
  columns: Map<string, Rule>
} {
  const labels = new Map<string, Rule>()
  const columns = new Map<string, Rule>()
  const add = (map: Map<string, Rule>, key: string, trigger: BoardTrigger, d: Directive): void => {
    const rule = map.get(key) ?? { trigger, directives: [] }
    if (!rule.directives.includes(d)) rule.directives.push(d)
    map.set(key, rule)
  }
  for (const d of directives) {
    if (d.status !== 'live') continue
    for (const l of d.match?.board?.labels ?? []) {
      if (l.trim()) add(labels, norm(l), { label: l.trim() }, d)
    }
    for (const c of d.match?.board?.columns ?? []) {
      if (c.trim()) add(columns, c.trim(), { column: c.trim() }, d)
    }
  }
  return { labels, columns }
}

function readCursor(raw: unknown): BoardCursor | null {
  const cards = (raw as BoardCursor | null)?.cards
  return cards && typeof cards === 'object' ? { cards } : null
}

export function boardSource(
  deps: BoardDeps,
  access: ProjectAccess & { projectRoot: string }
): EventSource {
  const root = access.projectRoot
  return {
    id: 'board',
    projectRoot: root,
    intervalMs: EVENT_POLL_INTERVAL_MS,
    async poll(state: EventPollState): Promise<EventPoll> {
      const snapshot = deps.readBoard(root)
      if (!snapshot) return { events: [], cursor: state.cursor }
      const cursor: BoardCursor = {
        cards: Object.fromEntries(
          snapshot.cards.map((c) => [c.taskId, { labels: c.labels.map(norm), status: c.status }])
        )
      }
      const prior = readCursor(state.cursor)
      // The first read is the baseline: cards already labelled don't open requests.
      if (!prior) return { events: [], cursor }
      const rules = boardRules(deps.store.listDirectives(access.id))
      if (!rules.labels.size && !rules.columns.size) return { events: [], cursor }
      const columnTitle = new Map(snapshot.board.columns.map((c) => [c.id, c.title]))
      const held = deps.held(root, access.id)
      const events: FamiliarEvent[] = []
      for (const card of snapshot.cards) {
        const before = prior.cards[card.taskId]
        const now = cursor.cards[card.taskId]
        const fired: Rule[] = []
        const undone: Rule[] = []
        for (const [label, rule] of rules.labels) {
          const had = !!before?.labels.includes(label)
          const has = now.labels.includes(label)
          if (has && !had) fired.push(rule)
          else if (had && !has) undone.push(rule)
        }
        if (before?.status !== now.status) {
          const entered = rules.columns.get(now.status)
          if (entered) fired.push(entered)
          const left = before && rules.columns.get(before.status)
          if (left) undone.push(left)
        }
        for (const rule of undone) events.push(withdrawal(card, rule.trigger))
        if (held.has(card.taskId)) continue
        for (const rule of fired) {
          events.push(trigger(card, rule, columnTitle.get(card.status) ?? card.status))
        }
      }
      // A deleted card withdraws whatever it triggered that hasn't started.
      for (const [taskId, before] of Object.entries(prior.cards)) {
        if (cursor.cards[taskId]) continue
        const gone = { taskId, workstreamId: undefined, updated: '' } as const
        for (const label of before.labels) {
          const rule = rules.labels.get(label)
          if (rule) events.push(withdrawal(gone, rule.trigger))
        }
        const rule = rules.columns.get(before.status)
        if (rule) events.push(withdrawal(gone, rule.trigger))
      }
      return { events, cursor }
    }
  }
}

/** The event a fired rule opens: filed to its one directive, or to filing when several name it. */
function trigger(card: KanbanCard, rule: Rule, column: string): FamiliarEvent {
  const t = rule.trigger
  const ref = cardRef(card)
  const labelled = !!t.label
  return {
    source: 'board',
    kind: labelled ? 'card-labelled' : 'card-moved',
    // `updated` makes each time it fires its own key: a re-added label opens a new request.
    key: `${boardTriggerPrefix(card.taskId, t)}${card.updated}`,
    title: labelled ? `Card ${ref} labelled ${t.label}` : `Card ${ref} moved to ${t.column}`,
    payload: [
      `Task id: ${card.taskId}`,
      ...(card.workstreamId ? [`Workstream id: ${card.workstreamId}`] : []),
      `Title: ${card.title}`,
      `Column: ${column}`,
      `Priority: ${card.priority}`,
      ...(card.labels.length ? [`Labels: ${card.labels.join(', ')}`] : []),
      '',
      card.body.trim() || '(no body)'
    ].join('\n'),
    ...(rule.directives.length === 1 && { directiveId: rule.directives[0].id }),
    board: t,
    context: [
      { type: 'kanban-card', title: oneLine(card.title, 120), summary: `${ref} · ${column}` }
    ]
  }
}

/** The event an undone rule sends: it withdraws the requests that rule opened on the card, if they haven't started. */
function withdrawal(
  card: Pick<KanbanCard, 'taskId' | 'workstreamId' | 'updated'>,
  t: BoardTrigger
): FamiliarEvent {
  const ref = cardRef(card)
  return {
    source: 'board',
    kind: t.label ? 'card-unlabelled' : 'card-moved-out',
    key: `off:${card.taskId}:${ruleKey(t)}:${card.updated || Date.now()}`,
    title: t.label ? `${ref} lost the label ${t.label}` : `${ref} left ${t.column}`,
    payload: '',
    settles: boardTriggerPrefix(card.taskId, t),
    withdraws: true
  }
}

/** The `board` source as the registry knows it. */
export function boardSourceKind(deps: BoardDeps): EventSourceKind {
  return {
    id: 'board',
    label: 'Board',
    github: false,
    create: (access) => boardSource(deps, access),
    watch: (access, changed) => deps.watch(access.projectRoot, changed),
    ask: (event) => {
      const what = event.board?.label
        ? `gained the label ${event.board.label}`
        : `entered the ${event.board?.column ?? ''} column`
      return (
        `${event.title}: the card ${what}, which this directive's board trigger watches. The ` +
        'card is pinned, and its fields and body are in the event block as data. Read it with ' +
        'kleron_kanban_get_card (the task id is in the event block), then work it under this ' +
        "directive's brief. Say what you'll do; start the work only if the directive lets you " +
        'start runs.'
      )
    }
  }
}
