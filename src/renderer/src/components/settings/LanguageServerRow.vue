<template>
  <UCard :ui="{ body: 'flex items-start justify-between gap-4 p-3 sm:p-3' }">
    <div class="min-w-0 space-y-1.5">
      <div class="flex flex-wrap items-center gap-2">
        <p class="type-item-title">{{ entry.id }}</p>
        <UBadge
          color="neutral"
          variant="outline"
          size="sm"
        >
          {{ SOURCE_LABEL[entry.source] }}
        </UBadge>
        <UBadge
          :color="STATUS_COLOR[entry.status]"
          variant="soft"
          size="sm"
        >
          {{ STATUS_LABEL[entry.status] }}
        </UBadge>
      </div>

      <!-- A tcp server has no command to show — its address is the
           equivalent line, and without it the row renders blank. -->
      <p
        class="truncate font-mono text-xs"
        :class="entry.resolved ? 'text-muted' : 'text-warning'"
      >
        {{ entry.resolved ? (entry.address ?? entry.command) : entry.unavailableReason }}
      </p>

      <p class="text-xs text-muted">{{ entry.languageIds.join(', ') }}</p>

      <p
        v-if="entry.notes"
        class="text-xs text-muted"
      >
        {{ entry.notes }}
      </p>

      <div
        v-if="!entry.resolved && entry.installHint"
        class="flex items-center gap-2 pt-0.5"
      >
        <code class="rounded bg-elevated px-1.5 py-0.5 font-mono text-xs text-muted">{{
          entry.installHint
        }}</code>
        <UButton
          :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'"
          size="xs"
          variant="ghost"
          color="neutral"
          :aria-label="`Copy install command for ${entry.id}`"
          @click="copyHint(entry.installHint)"
        />
      </div>
    </div>

    <div class="flex shrink-0 items-center gap-2 pt-0.5">
      <USwitch
        :model-value="!entry.disabled"
        :aria-label="`Enable ${entry.id}`"
        @update:model-value="(v: boolean) => emit('update:enabled', v)"
      />
    </div>
  </UCard>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { LspRegistryEntry, LspRegistryEntrySource, LspRegistryEntryStatus } from '@shared/lsp'
import { copyToClipboard } from '@renderer/utils/clipboard'

defineProps<{
  entry: LspRegistryEntry
}>()

const emit = defineEmits<{
  'update:enabled': [enabled: boolean]
}>()

const SOURCE_LABEL: Record<LspRegistryEntrySource, string> = {
  builtin: 'Builtin',
  catalog: 'Catalog',
  global: 'Global config',
  project: 'Project config'
}

const STATUS_LABEL: Record<LspRegistryEntryStatus, string> = {
  running: 'Running',
  starting: 'Starting',
  idle: 'Idle',
  'not-installed': 'Not installed',
  disabled: 'Disabled'
}

const STATUS_COLOR: Record<LspRegistryEntryStatus, string> = {
  running: 'success',
  starting: 'info',
  idle: 'neutral',
  'not-installed': 'warning',
  disabled: 'neutral'
}

const copied = ref(false)
async function copyHint(hint: string): Promise<void> {
  if (!(await copyToClipboard(hint))) return
  copied.value = true
  window.setTimeout(() => {
    copied.value = false
  }, 1500)
}
</script>
