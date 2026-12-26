<template>
  <component
    :is="missing ? 'div' : 'button'"
    :type="missing ? undefined : 'button'"
    class="fx-card flex w-full items-center gap-3 rounded-lg border bg-elevated/40 px-3 py-2.5 text-left transition-colors"
    :class="
      missing
        ? 'border-dashed border-default opacity-70'
        : 'border-default hover:border-primary/50 hover:bg-elevated/60'
    "
    :aria-label="missing ? undefined : `${isOpen ? 'Reopen' : 'Open'} artifact ${title}`"
    v-bind="artifactAuxOpen"
    @click="open"
  >
    <span
      class="flex size-8 shrink-0 items-center justify-center rounded-md"
      :class="missing ? 'bg-default text-muted' : 'bg-primary/10 text-primary'"
      aria-hidden="true"
    >
      <UIcon
        :name="missing ? 'i-tabler-file-x' : typeIcon"
        class="size-4"
      />
    </span>

    <span class="min-w-0 flex-1">
      <span class="flex items-center gap-2">
        <span class="type-item-title truncate text-highlighted">{{ title }}</span>
        <UBadge
          :label="artifactType"
          size="sm"
          variant="subtle"
          color="neutral"
          class="shrink-0"
        />
        <UBadge
          :label="`v${version}`"
          size="sm"
          variant="subtle"
          color="neutral"
          class="shrink-0 tabular-nums"
        />
      </span>
      <span class="mt-0.5 block truncate text-xs text-muted">
        {{ missing ? 'Artifact files are no longer on disk' : 'Artifact' }}
      </span>
    </span>

    <!-- Affordance label only — the whole card is the control, so this stays
         non-interactive rather than nesting a button inside a button. -->
    <span
      v-if="!missing"
      class="flex shrink-0 items-center gap-1 text-xs text-muted"
    >
      <UIcon
        :name="isOpen ? 'i-tabler-focus' : 'i-tabler-external-link'"
        class="size-3.5"
      />
      {{ isOpen ? 'Reopen' : 'Open' }}
    </span>
  </component>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { ArtifactType } from '@shared/artifacts'
import { auxOpenListeners, type OpenIntent } from '@renderer/utils/auxOpen'
import {
  artifactExists,
  isArtifactOpen,
  useArtifactPanel
} from '@renderer/composables/useArtifactPanel'

/**
 * Inline transcript reference to a published artifact (WS14-7) — the in-chat
 * half of the artifact experience. Clicking opens the artifact in a panel
 * beside chat, or refocuses the panel already showing it. The card pins the
 * version it was emitted at, so reopening an old reference brings back *that*
 * revision rather than whatever the latest happens to be.
 */
const props = defineProps<{
  artifactId: string
  artifactType: ArtifactType
  title: string
  version: number
}>()

const { openArtifact } = useArtifactPanel()

/** Null until the on-disk probe resolves — the card reads live until proven missing. */
const exists = ref<boolean | null>(null)
const missing = computed(() => exists.value === false)

const isOpen = computed(() => isArtifactOpen(props.artifactId))

const TYPE_ICONS: Record<ArtifactType, string> = {
  html: 'i-tabler-world',
  svg: 'i-tabler-category',
  markdown: 'i-tabler-file-text',
  mermaid: 'i-tabler-sitemap'
}

const typeIcon = computed(() => TYPE_ICONS[props.artifactType] ?? 'i-tabler-category')

onMounted(async () => {
  exists.value = await artifactExists(props.artifactId)
})

function open(intent?: OpenIntent): void {
  if (missing.value) return
  void openArtifact(
    {
      id: props.artifactId,
      type: props.artifactType,
      title: props.title,
      version: props.version
    },
    { newPanel: intent?.newPanel }
  )
}

// Middle-click (Q5) opens like a click; Shift+middle-click opens a second panel.
const artifactAuxOpen = auxOpenListeners((intent) => open(intent))
</script>
