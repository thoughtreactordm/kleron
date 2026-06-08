<template>
  <div class="shrink-0 border-b border-default px-3 py-2 space-y-2">
    <UTextarea
      v-model="model"
      placeholder="feat: describe your change"
      :rows="2"
      :ui="{ root: 'w-full', base: 'text-sm' }"
    >
      <template #trailing>
        <UTooltip :text="draftButtonTitle">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-sparkles"
            :label="draftLoading ? 'Drafting...' : 'Draft'"
            :loading="draftLoading"
            loading-icon="i-lucide-loader-circle"
            :disabled="gitStore.stagedFiles.length === 0 || draftLoading"
            :title="draftButtonTitle"
            @click="emit('draft')"
          />
        </UTooltip>
      </template>
    </UTextarea>
    <div class="flex items-center gap-2">
      <UDropdownMenu
        v-if="commitDropdownItems.length > 0"
        :items="commitDropdownItems"
        :content="{ align: 'start' }"
      >
        <UButton
          :label="primaryLabel"
          size="sm"
          :disabled="primaryDisabled"
          :loading="primaryLoading"
          trailing-icon="i-lucide-chevron-down"
          @click.stop="emit('primary-action')"
        />
      </UDropdownMenu>
      <UButton
        v-else
        :label="primaryLabel"
        size="sm"
        :disabled="primaryDisabled"
        :loading="primaryLoading"
        @click="emit('primary-action')"
      />
    </div>
    <p
      v-if="errors.commit"
      class="text-xs text-error"
    >
      {{ errors.commit }}
    </p>
    <p
      v-if="errors.push"
      class="text-xs text-error"
    >
      {{ errors.push }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useGitStore } from '@renderer/stores/git'
import type { ContextMenuItem } from '@nuxt/ui'

const props = defineProps<{
  draftLoading: boolean
  loading: Record<string, boolean>
  errors: Record<string, string>
}>()

const model = defineModel<string>({ required: true })

const emit = defineEmits<{
  (e: 'draft'): void
  (e: 'commit'): void
  (e: 'commit-and-push'): void
  (e: 'push'): void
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

const commitDropdownItems = computed<ContextMenuItem[][]>(() => {
  const items: ContextMenuItem[] = []

  if (gitStore.stagedFiles.length > 0) {
    items.push({
      label: 'Commit',
      icon: 'i-lucide-check',
      disabled: model.value.trim().length === 0,
      onSelect: () => emit('commit')
    })
    if (gitStore.hasUpstream) {
      items.push({
        label: 'Commit & Push',
        icon: 'i-lucide-upload',
        disabled: model.value.trim().length === 0,
        onSelect: () => emit('commit-and-push')
      })
    } else {
      items.push({
        label: 'Commit & Publish',
        icon: 'i-lucide-globe',
        disabled: model.value.trim().length === 0,
        onSelect: () => emit('commit-and-push')
      })
    }
  }

  if (gitStore.unpushedCount > 0) {
    items.push({
      label: gitStore.hasUpstream ? 'Push' : 'Publish Branch',
      icon: 'i-lucide-upload',
      onSelect: () => emit('push')
    })
  }

  return items.length > 0 ? [items] : []
})
</script>
