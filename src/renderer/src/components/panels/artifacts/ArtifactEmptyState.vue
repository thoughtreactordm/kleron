<template>
  <RecentFilesEmptyState
    icon="i-lucide-shapes"
    :title="hasArtifacts ? 'Pick up where you left off' : 'No artifacts yet'"
    :description="
      hasArtifacts
        ? 'Open a recent artifact below, or drop one in from the file explorer.'
        : 'Artifacts are agent-authored HTML, SVG, Markdown and Mermaid documents. Ask an agent to create one and it lands in .kleron/artifacts/.'
    "
    :groups="groups"
    @open="onOpen"
  />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ArtifactMeta, ArtifactType } from '@shared/artifacts'
import {
  useArtifactPanel,
  bindArtifactToInstance,
  isArtifactOpen
} from '@renderer/composables/useArtifactPanel'
import { useArtifactRecents } from '@renderer/composables/useArtifactRecents'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import type { RecentEntry, RecentGroup } from '@renderer/composables/useRecentDiskFiles'
import RecentFilesEmptyState from '../_shared/RecentFilesEmptyState.vue'

/** How many entries each section surfaces. */
const MAX_PER_GROUP = 5

const props = defineProps<{
  /** Host panel, when this is the ArtifactPanel's own empty state. */
  instanceId?: string
}>()

const { openArtifact } = useArtifactPanel()
const { recents } = useArtifactRecents()

const artifacts = ref<ArtifactMeta[]>([])

const hasArtifacts = computed(() => artifacts.value.length > 0)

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

function entry(artifact: ArtifactMeta, stamp: string): RecentEntry<ArtifactMeta> {
  return {
    key: artifact.id,
    icon: typeIcon(artifact.type),
    label: artifact.title,
    stamp,
    value: artifact
  }
}

/** Each group times its entries by the thing it is ordered on. */
const groups = computed<RecentGroup<ArtifactMeta>[]>(() =>
  [
    { label: 'Recently opened', entries: opened.value.map((a) => entry(a, a.updated)) },
    { label: 'Recently added', entries: added.value.map((a) => entry(a, a.created)) }
  ].filter((g) => g.entries.length > 0)
)

const TYPE_ICONS: Record<ArtifactType, string> = {
  html: 'i-lucide-code-xml',
  svg: 'i-lucide-image',
  markdown: 'i-lucide-file-text',
  mermaid: 'i-lucide-workflow'
}

function typeIcon(type: ArtifactType): string {
  return TYPE_ICONS[type] ?? 'i-lucide-shapes'
}

async function loadArtifacts(): Promise<void> {
  try {
    artifacts.value = await window.api.artifactsList()
  } catch (err) {
    console.warn('[artifacts:empty-state] could not list artifacts', err)
    artifacts.value = []
  }
}

/**
 * Fill this panel in place, unless the artifact is already showing somewhere —
 * then focus that panel rather than opening a second copy of it.
 */
function onOpen(artifact: ArtifactMeta): void {
  if (props.instanceId && !isArtifactOpen(artifact.id)) {
    void bindArtifactToInstance(props.instanceId, artifact.id)
    return
  }
  void openArtifact({ id: artifact.id, title: artifact.title })
}

void loadArtifacts()
// The store has no change feed of its own; the publish broadcast is the one
// signal that a new artifact exists, and it fires for panels that stay empty.
useIpcListener(window.api.onKleronOpenArtifact, () => void loadArtifacts())
</script>
