<template>
  <div class="shrink-0 border-b border-default px-3 py-2 space-y-2">
    <UTextarea
      v-model="model"
      aria-label="Commit message"
      placeholder="feat: describe your change"
      :rows="2"
      :ui="{ root: 'w-full', base: 'text-sm' }"
    />

    <div class="flex items-center gap-2">
      <UTooltip
        v-if="localModelsOn"
        :text="draftButtonTitle"
      >
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-tabler-sparkles"
          :label="draftLoading ? 'Drafting...' : 'Draft'"
          :loading="draftLoading"
          loading-icon="i-tabler-loader-2"
          :disabled="gitStore.stagedFiles.length === 0 || draftLoading"
          @click="emit('draft')"
        />
      </UTooltip>

      <span class="flex-1" />

      <UFieldGroup size="sm">
        <UButton
          :label="primaryLabel"
          :disabled="primaryDisabled"
          :loading="primaryLoading"
          @click="emit('primary-action')"
        />
        <UDropdownMenu
          :items="commitDropdownItems"
          :content="{ align: 'end' }"
        >
          <!-- Trigger only — opening the menu must never fire an action. -->
          <UButton
            icon="i-tabler-chevron-down"
            color="primary"
            aria-label="More commit actions"
          />
        </UDropdownMenu>
      </UFieldGroup>
    </div>

    <p
      v-if="errors.commit"
      role="alert"
      class="text-xs text-error"
    >
      {{ errors.commit }}
    </p>
    <p
      v-if="errors.push"
      role="alert"
      class="text-xs text-error"
    >
      {{ errors.push }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useGitStore } from '@renderer/stores/git'
import { useSettingsStore } from '@renderer/stores/settings'
import type { DropdownMenuItem } from '@nuxt/ui'

const props = defineProps<{
  draftLoading: boolean
  loading: Record<string, boolean>
  errors: Record<string, string>
}>()

const model = defineModel<string>({ required: true })

/** Drafts are written by a local model, so there is nothing to offer while those are off. */
const localModelsOn = computed(() => useSettingsStore().get('ollama.enabled') !== false)

const emit = defineEmits<{
  (e: 'draft'): void
  (e: 'commit'): void
  (e: 'commit-and-push'): void
  (e: 'push'): void
  (e: 'amend'): void
  (e: 'primary-action'): void
}>()

const gitStore = useGitStore()

const draftButtonTitle = computed(() =>
  gitStore.stagedFiles.length === 0 ? 'Stage files to enable' : 'Draft commit message with Ollama'
)

const primaryLabel = computed<string>(() => {
  if (gitStore.unpushedCount > 0 && gitStore.stagedFiles.length === 0) {
    return gitStore.hasUpstream ? `Push (${gitStore.unpushedCount})` : 'Publish Branch'
  }
  if (gitStore.stagedFiles.length > 0) return 'Commit'
  if (gitStore.unpushedCount > 0) return `Push (${gitStore.unpushedCount})`
  return 'Commit'
})

const primaryDisabled = computed(() => {
  if (gitStore.unpushedCount > 0 && gitStore.stagedFiles.length === 0) return false
  if (gitStore.stagedFiles.length > 0) return model.value.trim().length === 0
  return true
})

const primaryLoading = computed(() => {
  if (gitStore.unpushedCount > 0 && gitStore.stagedFiles.length === 0) return props.loading.push
  return props.loading.commit
})

// Fixed menu of distinct actions, always present regardless of what the primary
// button currently reads. Message-requiring entries disable on an empty box.
const commitDropdownItems = computed<DropdownMenuItem[][]>(() => {
  const noMessage = model.value.trim().length === 0
  return [
    [
      {
        label: 'Commit',
        icon: 'i-tabler-check',
        disabled: noMessage,
        onSelect: () => emit('commit')
      },
      {
        label: 'Commit & Push',
        icon: 'i-tabler-upload',
        disabled: noMessage,
        onSelect: () => emit('commit-and-push')
      }
    ],
    [
      {
        label: 'Push to remote',
        icon: 'i-tabler-arrow-bar-up',
        onSelect: () => emit('push')
      },
      {
        label: 'Publish branch',
        icon: 'i-tabler-world',
        onSelect: () => emit('push')
      }
    ],
    [
      {
        label: 'Amend last commit',
        icon: 'i-tabler-pencil',
        onSelect: () => emit('amend')
      }
    ]
  ]
})
</script>
