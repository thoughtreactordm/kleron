import { reactive } from 'vue'
import { dockviewApi, useLayoutStore } from '@renderer/stores/layout'
import { recordArtifactVisit } from '@renderer/composables/useArtifactRecents'
import type { ArtifactMeta, ArtifactOpenPayload } from '@shared/artifacts'

/**
 * Artifact panel routing (WS14-3).
 *
 * A multi-instance panel: each opened artifact gets its own dockview panel in a
 * group adjacent to chat, and re-opening a known `artifactId` activates the
 * existing panel rather than spawning a duplicate. Instance ids, `{ instanceId }`
 * params, positioning and constraints all come from `layout.addInstancePanel` —
 * there is deliberately no bespoke id generator here.
 *
 * The renderers themselves land in WS14-5 (html on a WebContentsView) and
 * WS14-6 (svg / markdown / mermaid inline); this composable only owns the
 * instance ↔ artifact binding and its hydration across layout restore.
 */

/**
 * What `openArtifact` will take: the `kleron:open-artifact` broadcast payload,
 * a bare id, or an explorer path's `{ id, version }`. Title and version are
 * both optional hints — the store read fills in whatever is missing.
 */
export type ArtifactOpenRequest =
  ArtifactOpenPayload | string | { id: string; title?: string; version?: number | null }

export interface ArtifactEntry {
  /** `<ulid>-<slug>` id of the bound artifact. */
  artifactId: string
  /** Store record, or null while loading / when the artifact is missing. */
  meta: ArtifactMeta | null
  /** Version the panel is displaying. Defaults to the latest on open. */
  version: number
  /** Load-time error (deleted directory, store failure), if any. */
  error: string | null
}

/** instanceId → bound artifact. Module-scoped so opener and panel share it. */
const entries = reactive(new Map<string, ArtifactEntry>())

export function getArtifactEntry(instanceId: string): ArtifactEntry | undefined {
  return entries.get(instanceId)
}

/**
 * True when a live dockview panel is currently bound to this artifact. Drives
 * the inline chat card's Open ↔ Reopen affordance (WS14-7); reactive because
 * `entries` is, so the label flips as panels open and close.
 */
export function isArtifactOpen(artifactId: string): boolean {
  for (const [instanceId, entry] of entries) {
    if (entry.artifactId === artifactId && dockviewApi.value?.getPanel(instanceId)) return true
  }
  return false
}

/**
 * Existence check for inline references, memoised per id — a long transcript can
 * hold many cards pointing at the same artifact and they should not each cost an
 * IPC round-trip. Publishing a new version invalidates the entry so a re-created
 * artifact stops reading as missing.
 */
const existenceCache = new Map<string, Promise<boolean>>()

export function artifactExists(artifactId: string): Promise<boolean> {
  const cached = existenceCache.get(artifactId)
  if (cached) return cached
  const probe = window.api
    .artifactsGet(artifactId)
    .then((meta) => meta !== null)
    .catch((err) => {
      console.warn('[artifact:exists] failed to probe artifact', { artifactId, err })
      return false
    })
  existenceCache.set(artifactId, probe)
  return probe
}

export function invalidateArtifactExistence(artifactId: string): void {
  existenceCache.delete(artifactId)
}

/** Tab label: artifact titles are agent-authored and can run long. */
function artifactTabLabel(title: string): string {
  const MAX = 26
  return title.length <= MAX ? title : `${title.slice(0, MAX - 1)}…`
}

/**
 * Read the artifact record into `instanceId`'s entry. `version` pins a specific
 * revision; omitted — or naming a revision that isn't on disk, which an
 * explorer path can — the entry tracks the latest one.
 */
async function loadInto(
  instanceId: string,
  artifactId: string,
  version?: number | null
): Promise<void> {
  let meta: ArtifactMeta | null = null
  let error: string | null = null
  try {
    meta = await window.api.artifactsGet(artifactId)
    if (!meta) error = `Artifact "${artifactId}" no longer exists.`
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to read artifact'
  }

  const latest = meta?.versions.at(-1)?.version ?? 0
  const pinned = meta?.versions.some((v) => v.version === version) ? (version as number) : latest

  entries.set(instanceId, {
    artifactId,
    meta,
    version: pinned,
    error
  })

  // Titles are only known after the read on the restore path.
  if (meta) {
    dockviewApi.value?.getPanel(instanceId)?.api.setTitle(artifactTabLabel(meta.title))
    recordArtifactVisit(artifactId)
  }
}

/**
 * Hydrate a panel restored from a persisted layout. ArtifactPanel calls this on
 * mount when its instance has no live entry but carries an `artifactId` param.
 */
export async function ensureArtifactLoaded(instanceId: string, artifactId: string): Promise<void> {
  if (entries.has(instanceId)) return
  await loadInto(instanceId, artifactId)
}

/**
 * Bind an artifact into a panel that is already open — the browser empty state
 * picking something from its own host (WS14-10). Loading in place beats
 * spawning a sibling, which would leave the panel the user clicked in sitting
 * empty next to the one they wanted. The `artifactId` param is written through
 * so a layout restore rebinds it like any agent-opened panel.
 */
export async function bindArtifactToInstance(
  instanceId: string,
  artifactId: string,
  version?: number | null
): Promise<void> {
  const panel = dockviewApi.value?.getPanel(instanceId)
  if (!panel) return
  panel.api.updateParameters({ ...(panel.params ?? {}), artifactId })
  await loadInto(instanceId, artifactId, version)
  panel.api.setActive()
}

/**
 * Point a panel at a different revision (WS14-8). Purely a view change: every
 * `vN` file is immutable and the switcher only re-reads, so browsing history
 * can never mutate the artifact. Out-of-range versions are ignored rather than
 * clamped — silently landing on a neighbouring revision would be worse than
 * doing nothing.
 */
export function setArtifactVersion(instanceId: string, version: number): void {
  const entry = entries.get(instanceId)
  if (!entry || entry.version === version) return
  if (!entry.meta?.versions.some((v) => v.version === version)) return
  entry.version = version
}

/** Tear down an artifact instance — drops the entry. */
export function disposeArtifactInstance(instanceId: string): void {
  entries.delete(instanceId)
}

export function useArtifactPanel(): {
  openArtifact: (request: ArtifactOpenRequest, opts?: { newPanel?: boolean }) => Promise<void>
  openLatestArtifact: () => Promise<boolean>
} {
  const layout = useLayoutStore()

  /**
   * Open (or refocus) the panel for an artifact. Accepts the broadcast payload
   * — which already carries title/version, so a fresh panel can be titled
   * before the store read resolves — a bare id, or the `{ id, version }` a
   * parsed explorer path yields.
   */
  async function openArtifact(
    request: ArtifactOpenRequest,
    opts?: { newPanel?: boolean }
  ): Promise<void> {
    const api = dockviewApi.value
    if (!api) return

    const {
      id: artifactId,
      title,
      version
    } = typeof request === 'string'
      ? { id: request, title: undefined, version: undefined }
      : request

    // Reuse the existing panel for this artifact — a re-published version
    // refreshes it in place rather than stacking up duplicates. Shift+middle-
    // click (Q5) asks for a second panel instead.
    for (const [id, entry] of opts?.newPanel ? [] : entries) {
      if (entry.artifactId !== artifactId) continue
      const panel = api.getPanel(id)
      if (!panel) continue
      await loadInto(id, artifactId, version)
      panel.api.setActive()
      return
    }

    // Placed via the layout fallback API (never stacked into the chat zone) —
    // no dependence on a runtime panel named `'chat'`.
    const instanceId = layout.addInstancePanel('artifact', {
      extraParams: { artifactId },
      direction: 'right',
      title: title ? artifactTabLabel(title) : 'Artifact'
    })
    if (!instanceId) return

    await loadInto(instanceId, artifactId, version)
    api.getPanel(instanceId)?.api.setActive()
  }

  /**
   * Palette entry — open the most recently updated artifact in the store.
   * False when the project has none, so the caller can say so.
   */
  async function openLatestArtifact(): Promise<boolean> {
    const all = await window.api.artifactsList()
    const latest = [...all].sort((a, b) => b.updated.localeCompare(a.updated))[0]
    if (!latest) return false
    await openArtifact(latest.id)
    return true
  }

  return { openArtifact, openLatestArtifact }
}
