// familiar/events/release.ts — the `release` event source (spec-familiar-p3
// §4.4): new tags (`git fetch --tags`) and new GitHub releases (`gh release
// list`, when the repo is on GitHub). Both are keyed by the tag, so a tag and
// the release made from it open one request.
//
// The request asks for release notes drafted from the commits since the
// previous tag, grouped by Conventional Commit type, as a markdown artifact.
// Commit subjects go in the payload, fenced as untrusted. Publishing the notes
// to GitHub is outward work the agent must ask for. Electron-free.

import type { FamiliarEvent, ProjectAccess } from '../../../shared/familiar/types'
import type { PublishedRelease } from '../github'
import type { ProjectTag, TagLog } from '../tags'
import { oneLine } from '../supervisor'
import { EVENT_POLL_INTERVAL_MS, type EventSource, type EventSourceKind } from './eventSources'

/** On the first poll, tags and releases this recent still open a request; older ones are the baseline. */
export const RELEASE_FIRST_POLL_LOOKBACK_MS = 24 * 60 * 60_000

/** More new tags than this in one poll (a bulk push) fold into one request. */
export const RELEASE_FOLD_OVER = 3

/** The `release` source's cursor: every tag it has read, by name. */
export interface ReleaseCursor {
  tags: string[]
}

export interface ReleaseDeps {
  /** The project's tags after a fetch; throws when git can't list them. */
  listTags(projectRoot: string): Promise<ProjectTag[]>
  /** Published GitHub releases; empty when the repo isn't on GitHub. */
  listReleases(projectRoot: string): Promise<PublishedRelease[]>
  readTagLog(projectRoot: string, tag: string): Promise<TagLog>
  now?: () => number
}

function isCursor(cursor: unknown): cursor is ReleaseCursor {
  return Array.isArray((cursor as ReleaseCursor | null)?.tags)
}

async function toEvent(
  deps: ReleaseDeps,
  root: string,
  tag: string,
  release: PublishedRelease | undefined
): Promise<FamiliarEvent> {
  const log = await deps.readTagLog(root, tag).catch(() => null) // unreadable log: the payload says git could not read it
  const name = oneLine(tag, 80)
  const lines = [
    `Tag: ${tag}`,
    ...(release?.name ? [`Release: ${release.name}`] : []),
    `Previous tag: ${log ? (log.previous ?? '(none: this is the first tag)') : '(unknown)'}`,
    ''
  ]
  if (!log) lines.push(`Commits: git could not read them; run git log for ${tag} yourself.`)
  else if (!log.commits.length) lines.push('Commits: (none since the previous tag)')
  else lines.push(`Commits (${log.commits.length}, oldest first):`, ...log.commits)
  return {
    source: 'release',
    kind: release ? 'release-published' : 'tag-created',
    key: tag,
    title: release ? `Release ${name} published` : `New tag ${name}`,
    ...(release?.url && { url: release.url }),
    payload: lines.join('\n')
  }
}

export function releaseSource(
  deps: ReleaseDeps,
  access: ProjectAccess & { projectRoot: string }
): EventSource {
  const root = access.projectRoot
  const now = (): number => deps.now?.() ?? Date.now()
  return {
    id: 'release',
    projectRoot: root,
    intervalMs: EVENT_POLL_INTERVAL_MS,
    foldOver: RELEASE_FOLD_OVER,
    async poll(state) {
      const [tags, releases] = await Promise.all([
        deps.listTags(root),
        // published releases are optional (offline, no gh); tags alone still make events
        deps.listReleases(root).catch(() => [] as PublishedRelease[])
      ])
      const byTag = new Map(releases.map((r) => [r.tag, r]))
      const when = new Map<string, number>()
      for (const t of tags) when.set(t.name, t.createdAt)
      for (const r of releases) when.set(r.tag, Math.max(when.get(r.tag) ?? 0, r.publishedAt))
      const first = !isCursor(state.cursor)
      const known = new Set(isCursor(state.cursor) ? state.cursor.tags : [])
      const since = now() - RELEASE_FIRST_POLL_LOOKBACK_MS
      const fresh = [...when.keys()]
        .filter((tag) => !known.has(tag) && !state.seen(tag))
        .filter((tag) => !first || (when.get(tag) ?? 0) >= since)
        .sort((a, b) => (when.get(a) ?? 0) - (when.get(b) ?? 0))
      const events: FamiliarEvent[] = []
      for (const tag of fresh) events.push(await toEvent(deps, root, tag, byTag.get(tag)))
      return { events, cursor: { tags: [...when.keys()] } }
    }
  }
}

/** The `release` source as the registry knows it. */
export function releaseSourceKind(deps: ReleaseDeps): EventSourceKind {
  return {
    id: 'release',
    label: 'Release',
    // Tags are local git; the GitHub releases are read only when gh can.
    github: false,
    create: (access) => releaseSource(deps, access),
    ask: (event) =>
      `${event.title}. Draft its release notes from the commits since the previous tag, which ` +
      'the event block lists (run git log on the range yourself if the list is cut short). ' +
      'Group them by Conventional Commit type (Features, Fixes, Performance, Docs, Refactors, ' +
      'Chores, Other) and call out breaking changes first. Write the notes to a markdown file ' +
      'and publish it with kleron_create_artifact, so it lands on this request. Stop there: ' +
      'publishing or editing the release on GitHub needs an approval, so ask with ' +
      'kleron_familiar_request, never post on your own.'
  }
}
