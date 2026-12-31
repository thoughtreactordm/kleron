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
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import {
  artifactExists,
  isArtifactOpen,
  useArtifactPanel
} from '@renderer/composables/useArtifactPanel'

/**
 * Inline transcript reference to a published artifact, the in-chat half of the artifact
 * experience. Clicking opens it in a panel beside chat, or refocuses the panel already showing it.
 * The card pins the version it was emitted at, so reopening an old reference brings back that
 * revision, not the latest.
 */
const props = defineProps<{
  artifactId: string
  artifactType: ArtifactType
  title: string
  version: number
}>()

const { openArtifact } = useArtifactPanel()
const { embedded } = useChatEmbed()
const sideChat = useHubSideChat()

/** Null until the on-disk probe resolves — the card reads live until proven missing. */
const exists = ref<boolean | null>(null)
const isHubArtifact = ref(false)
const missing = computed(() => exists.value === false)

const isOpen = computed(
  () =>
    isArtifactOpen(props.artifactId) ||
    (sideChat.target.value?.kind === 'vault' &&
      sideChat.target.value.itemKind === 'artifact' &&
      sideChat.target.value.itemId === props.artifactId)
)

const TYPE_ICONS: Record<ArtifactType, string> = {
  html: 'i-tabler-world',
  svg: 'i-tabler-category',
  markdown: 'i-tabler-file-text',
  mermaid: 'i-tabler-sitemap'
}

const typeIcon = computed(() => TYPE_ICONS[props.artifactType] ?? 'i-tabler-category')

onMounted(async () => {
  if (embedded) {
    // Not every embedded artifact lives in the Hub vault; a miss falls through to space lookup.
    const hubContent = await window.api
      .hubVaultReadArtifact(props.artifactId, props.version)
      .catch(() => null)
    if (hubContent) {
      isHubArtifact.value = true
      exists.value = true
      return
    }
  }
  exists.value = await artifactExists(props.artifactId)
})

function open(intent?: OpenIntent): void {
  if (missing.value) return
  if (isHubArtifact.value || embedded) {
    sideChat.openVault({
      tab: 'artifacts',
      itemKind: 'artifact',
      itemId: props.artifactId
    })
    return
  }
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

// Middle-click opens like a click; Shift+middle-click opens a second panel.
const artifactAuxOpen = auxOpenListeners((intent) => open(intent))
</script>
