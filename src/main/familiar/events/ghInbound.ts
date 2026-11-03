// familiar/events/ghInbound.ts — the `gh-inbound` event source
// (spec-familiar-p3 §4.4): new issues and PRs on the project's GitHub repo.
// One conditional `gh api` read per poll lists the repo's newest issues and PRs;
// an unchanged list costs nothing. Items by the signed-in gh user are skipped:
// your own issues, and Familiar's PRs, which it opens with your gh auth.
//
// Each new item opens a triage request: its title, author, labels and body go
// in the payload, fenced as untrusted. More than `GH_INBOUND_FOLD_OVER` in one
// poll fold into one request. Electron-free.

import type { FamiliarEvent, ProjectAccess } from '../../../shared/familiar/types'
import type { InboundItem, InboundItemsResult } from '../github'
import {
  EVENT_POLL_INTERVAL_MS,
  clipTail,
  type EventSource,
  type EventSourceKind
} from './eventSources'

/** On the first poll, items this recent still open a request; older ones are the baseline. */
export const GH_INBOUND_FIRST_POLL_LOOKBACK_MS = 24 * 60 * 60_000

/** More new items than this in one poll fold into one request. */
export const GH_INBOUND_FOLD_OVER = 3

/** How much of an item's body its request keeps. */
const BODY_CHARS = 3_000

/** The `gh-inbound` source's cursor: items created before `since` were read already. */
export interface GhInboundCursor {
  since: number
}

export interface GhInboundDeps {
  listItems(projectRoot: string, etag: string | null): Promise<InboundItemsResult>
  /** The signed-in gh user's login; throws when gh can't say. */
  viewer(projectRoot: string): Promise<string>
  now?: () => number
}

/** An item's dedupe key: `owner/repo#12`. */
export const inboundKey = (item: Pick<InboundItem, 'repo' | 'number'>): string =>
  `${item.repo}#${item.number}`

const noun = (item: InboundItem): string => (item.kind === 'pr' ? 'PR' : 'issue')

function toEvent(item: InboundItem): FamiliarEvent {
  const key = inboundKey(item)
  return {
    source: 'gh-inbound',
    kind: item.kind === 'pr' ? 'pr-opened' : 'issue-opened',
    key,
    // The host's words only: the title is the author's, so it stays in the payload.
    title: `New ${noun(item)} ${key} from @${item.author}`,
    url: item.url,
    payload: [
      `${item.kind === 'pr' ? 'Pull request' : 'Issue'}: ${key}`,
      `Title: ${item.title}`,
      `Author: @${item.author} (${item.association.toLowerCase()})`,
      `Labels: ${item.labels.length ? item.labels.join(', ') : '(none)'}`,
      '',
      'Body:',
      clipTail(item.body, BODY_CHARS) || '(empty)'
    ].join('\n')
  }
}

export function ghInboundSource(
  deps: GhInboundDeps,
  access: ProjectAccess & { projectRoot: string },
  viewers: Map<string, string>
): EventSource {
  const root = access.projectRoot
  const now = (): number => deps.now?.() ?? Date.now()
  return {
    id: 'gh-inbound',
    projectRoot: root,
    intervalMs: EVENT_POLL_INTERVAL_MS,
    foldOver: GH_INBOUND_FOLD_OVER,
    async poll(state) {
      const cursor: GhInboundCursor =
        state.cursor && typeof (state.cursor as GhInboundCursor).since === 'number'
          ? (state.cursor as GhInboundCursor)
          : { since: now() - GH_INBOUND_FIRST_POLL_LOOKBACK_MS }
      const res = await deps.listItems(root, state.etag)
      if (!res.ok) throw new Error(res.error)
      if (res.notModified) return { events: [], cursor }
      // Without the viewer, your own items can't be told apart: throw, and the poll backs off.
      let viewer = viewers.get(root)
      if (!viewer) viewers.set(root, (viewer = await deps.viewer(root)))
      const me = viewer.toLowerCase()
      const fresh = res.items
        // At the cursor too, as GitHub's times are whole seconds; `seen` drops the repeats.
        .filter((i) => i.repo && i.createdAt >= cursor.since)
        .sort((a, b) => a.createdAt - b.createdAt)
      const events = fresh
        .filter((i) => i.author.toLowerCase() !== me && !state.seen(inboundKey(i)))
        .map(toEvent)
      const since = Math.max(cursor.since, ...fresh.map((i) => i.createdAt))
      return { events, cursor: { since }, etag: res.etag }
    }
  }
}

/** The `gh-inbound` source as the registry knows it. */
export function ghInboundSourceKind(deps: GhInboundDeps): EventSourceKind {
  // The gh login per project, read once: it doesn't change while Kleron runs.
  const viewers = new Map<string, string>()
  return {
    id: 'gh-inbound',
    label: 'GitHub',
    github: true,
    create: (access) => ghInboundSource(deps, access, viewers),
    ask: (event) =>
      `${event.title}. Triage it from the event block: summarize it, say which parts of the ` +
      'project it touches, suggest labels, and propose cards for the work. Cut those triage ' +
      'cards on the board if the directive lets you. Labelling, commenting or anything else on ' +
      'GitHub needs an approval: ask with kleron_familiar_request, never post on your own.'
  }
}
