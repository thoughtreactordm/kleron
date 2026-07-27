<template>
  <PanelEmpty
    icon="i-lucide-shapes"
    :title="hasArtifacts ? 'Pick up where you left off' : 'No artifacts yet'"
    :description="
      hasArtifacts
        ? 'Open a recent artifact below, or drop one in from the file explorer.'
        : 'Artifacts are agent-authored HTML, SVG, Markdown and Mermaid documents. Ask an agent to create one and it lands in .kleron/artifacts/.'
    "
  >
    <template #action>
      <div class="flex w-full max-w-sm flex-col items-stretch gap-4">
        <div
          v-for="group in groups"
          :key="group.label"
          class="flex flex-col gap-1 text-left"
        >
          <p class="type-supporting text-dimmed px-2">{{ group.label }}</p>
          <UButton
            v-for="artifact in group.items"
            :key="artifact.id"
            color="neutral"
            variant="ghost"
            class="justify-between"
            @click="onOpen(artifact)"
          >
            <span class="flex min-w-0 items-center gap-2">
              <UIcon
                :name="typeIcon(artifact.type)"
                class="size-4 shrink-0 text-dimmed"
              />
              <span class="truncate">{{ artifact.title }}</span>
            </span>
            <span class="type-supporting text-dimmed ml-2 shrink-0">
              {{ timeAgo(group.stamp(artifact)) }}
            </span>
          </UButton>
        </div>
      </div>
    </template>
  </PanelEmpty>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { ArtifactMeta, ArtifactType } from '@shared/artifacts'
import {
  useArtifactPanel,
  bindArtifactToInstance,
  isArtifactOpen
} from '@renderer/composables/useArtifactPanel'
import { useArtifactRecents } from '@renderer/composables/useArtifactRecents'
import PanelEmpty from '../_shared/PanelEmpty.vue'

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

/** Each group times its entries by the thing it is ordered on. */
const groups = computed(() =>
  [
    { label: 'Recently opened', items: opened.value, stamp: (a: ArtifactMeta) => a.updated },
    { label: 'Recently added', items: added.value, stamp: (a: ArtifactMeta) => a.created }
  ].filter((g) => g.items.length > 0)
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
  } catch {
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

/** Compact relative time (e.g. "5m ago", "3h ago") from an ISO timestamp. */
function timeAgo(iso: string): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ''
  const secs = Math.max(0, Math.floor((Date.now() - then) / 1000))
  if (secs < 60) return 'just now'
  const mins = Math.floor(secs / 60)
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  const weeks = Math.floor(days / 7)
  if (weeks < 5) return `${weeks}w ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months}mo ago`
  return `${Math.floor(days / 365)}y ago`
}

let unsubscribe: (() => void) | null = null

onMounted(() => {
  void loadArtifacts()
  // The store has no change feed of its own; the publish broadcast is the one
  // signal that a new artifact exists, and it fires for panels that stay empty.
  unsubscribe = window.api.onKleronOpenArtifact(() => void loadArtifacts())
})

onUnmounted(() => {
  unsubscribe?.()
})
</script>
