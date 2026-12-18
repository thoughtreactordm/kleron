import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { ArtifactMeta, ArtifactType } from '@shared/artifacts'
import { bindArtifactToInstance, isArtifactOpen, useArtifactPanel } from './useArtifactPanel'
import { useArtifactRecents } from './useArtifactRecents'
import { useIpcListener } from './useIpcListener'
import type { RecentEntry, RecentGroup } from './useRecentDiskFiles'
import { notifyError } from '@renderer/utils/notifyError'
import type { OpenIntent } from '@renderer/utils/auxOpen'

/** How many entries each section surfaces. */
const MAX_PER_GROUP = 5

const TYPE_ICONS: Record<ArtifactType, string> = {
  html: 'i-lucide-code-xml',
  svg: 'i-lucide-image',
  markdown: 'i-lucide-file-text',
  mermaid: 'i-lucide-workflow'
}

function typeIcon(type: ArtifactType): string {
  return TYPE_ICONS[type] ?? 'i-lucide-shapes'
}

function entry(artifact: ArtifactMeta, stamp: string): RecentEntry<ArtifactMeta> {
  return {
    key: artifact.id,
    icon: typeIcon(artifact.type),
    label: artifact.title,
    detail: artifact.type,
    stamp,
    value: artifact
  }
}

/**
 * What the Artifact panel's empty state and Scope Deck offer: recently opened
 * and recently added artifacts, and a search over the whole store. Agents
 * create artifacts, so there is no "new" entry. `instanceId` is the panel a
 * pick fills; `active` limits the store listing to while it is shown.
 */
export function useArtifactDeckSource(
  instanceId: () => string | undefined,
  active: () => boolean = () => true
): {
  artifacts: Ref<ArtifactMeta[]>
  groups: ComputedRef<RecentGroup<ArtifactMeta>[]>
  items: ComputedRef<RecentEntry<ArtifactMeta>[]>
  open: (artifact: ArtifactMeta, intent?: OpenIntent) => void
} {
  const { openArtifact } = useArtifactPanel()
  const { recents } = useArtifactRecents()

  const artifacts = ref<ArtifactMeta[]>([])

  /** Recently *opened* — the panel's own history, newest first. */
  const opened = computed<ArtifactMeta[]>(() => {
    const byId = new Map(artifacts.value.map((a) => [a.id, a]))
    return recents.value
      .map((id) => byId.get(id))
      .filter((a): a is ArtifactMeta => a !== undefined)
      .slice(0, MAX_PER_GROUP)
  })

  /**
   * Recently *added* — by creation time, minus anything already listed above.
   * This is the section that carries a first run: nothing has been opened yet,
   * but an agent has usually just published something.
   */
  const added = computed<ArtifactMeta[]>(() => {
    const shown = new Set(opened.value.map((a) => a.id))
    return [...artifacts.value]
      .filter((a) => !shown.has(a.id))
      .sort((a, b) => b.created.localeCompare(a.created))
      .slice(0, MAX_PER_GROUP)
  })

  /** Each group times its entries by the thing it is ordered on. */
  const groups = computed<RecentGroup<ArtifactMeta>[]>(() =>
    [
      { label: 'Recently opened', entries: opened.value.map((a) => entry(a, a.updated)) },
      { label: 'Recently added', entries: added.value.map((a) => entry(a, a.created)) }
    ].filter((g) => g.entries.length > 0)
  )

  const items = computed(() =>
    [...artifacts.value]
      .sort((a, b) => b.updated.localeCompare(a.updated))
      .map((a) => entry(a, a.updated))
  )

  async function loadArtifacts(): Promise<void> {
    try {
      artifacts.value = await window.api.artifactsList()
    } catch (err) {
      console.warn('[artifacts:recents] could not list artifacts', err)
      artifacts.value = []
    }
  }

  watch(
    active,
    (on) => {
      if (on) void loadArtifacts()
    },
    { immediate: true }
  )
  // The store has no change feed of its own; the publish broadcast is the one
  // signal that a new artifact exists, and it fires for panels that stay empty.
  useIpcListener(window.api.onKleronOpenArtifact, () => {
    if (active()) void loadArtifacts()
  })

  /**
   * Fill this panel in place, unless the artifact is already showing somewhere —
   * then focus that panel rather than opening a second copy of it.
   * Shift+middle-click (Q5) opens a new panel for it instead.
   */
  function open(artifact: ArtifactMeta, intent?: OpenIntent): void {
    const id = instanceId()
    const request = { id: artifact.id, title: artifact.title }
    const run = intent?.newPanel
      ? openArtifact(request, { newPanel: true })
      : id && !isArtifactOpen(artifact.id)
        ? bindArtifactToInstance(id, artifact.id)
        : openArtifact(request)
    run.catch((error: unknown) =>
      notifyError({ title: `Couldn't open "${artifact.title}"`, error })
    )
  }

  return { artifacts, groups, items, open }
}
