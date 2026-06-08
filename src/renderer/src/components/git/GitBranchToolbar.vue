<template>
  <div>
    <!-- Action toolbar: Pull, Fetch, Merge ▾, Rebase ▾ -->
    <div class="flex items-center gap-1 px-2 py-1 border-b border-default shrink-0 min-h-8">
      <UButton
        label="Pull"
        icon="i-lucide-arrow-down-to-line"
        size="xs"
        variant="ghost"
        color="neutral"
        :loading="loading.pull"
        @click="emit('pull')"
      />
      <UButton
        label="Fetch"
        icon="i-lucide-cloud-download"
        size="xs"
        variant="ghost"
        color="neutral"
        :loading="loading.fetch"
        @click="emit('fetch')"
      />
      <span class="mx-1 h-4 border-l border-default" />
      <USelectMenu
        :model-value="undefined"
        :items="mergeBranches"
        placeholder="Merge"
        icon="i-lucide-git-merge"
        trailing-icon="i-lucide-chevron-down"
        size="xs"
        variant="ghost"
        color="neutral"
        :loading="loading.merge"
        :disabled="allBranches.length === 0"
        :ui="{ content: 'w-72', viewport: 'max-h-64' }"
        class="w-28"
        @update:model-value="emit('merge', $event)"
      />
      <USelectMenu
        :model-value="undefined"
        :items="mergeBranches"
        placeholder="Rebase"
        icon="i-lucide-git-pull-request-arrow"
        trailing-icon="i-lucide-chevron-down"
        size="xs"
        variant="ghost"
        color="neutral"
        :loading="loading.rebase"
        :disabled="allBranches.length === 0"
        :ui="{ content: 'w-72', viewport: 'max-h-64' }"
        class="w-28"
        @update:model-value="emit('rebase', $event)"
      />
    </div>

    <!-- Inline toolbar errors (Pull / Fetch / Merge / Rebase) -->
    <div
      v-if="errors.pull || errors.fetch || errors.merge || errors.rebase"
      class="px-3 py-1.5 border-b border-default shrink-0 space-y-0.5"
    >
      <div
        v-for="key in ['pull', 'fetch', 'merge', 'rebase'] as const"
        :key="key"
      >
        <div
          v-if="errors[key]"
          class="flex items-start gap-1.5 text-xs text-error"
        >
          <span class="font-medium capitalize shrink-0">{{ key }}:</span>
          <span class="flex-1 break-words">{{ errors[key] }}</span>
          <UTooltip :text="`Dismiss ${key} error`">
            <UButton
              icon="i-lucide-x"
              size="2xs"
              variant="ghost"
              color="neutral"
              :title="`Dismiss ${key} error`"
              @click="emit('clear-error', key)"
            />
          </UTooltip>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  loading: Record<string, boolean>
  errors: Record<string, string>
  allBranches: string[]
  mergeBranches: string[]
}>()

const emit = defineEmits<{
  (e: 'pull'): void
  (e: 'fetch'): void
  (e: 'merge', branch: string): void
  (e: 'rebase', branch: string): void
  (e: 'clear-error', key: string): void
}>()
</script>
