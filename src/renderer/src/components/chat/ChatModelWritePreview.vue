<template>
  <div class="space-y-1.5 rounded-md bg-default/60 px-2 py-1.5 text-xs">
    <div class="flex items-center gap-2">
      <UIcon
        name="i-lucide-database"
        class="size-3.5 shrink-0 text-muted"
      />
      <span class="truncate text-highlighted">{{ preview.title }}</span>
      <code class="truncate font-mono text-dimmed">{{ preview.ref }}</code>
      <UBadge
        :label="preview.create ? 'New record' : preview.typeLabel"
        size="sm"
        :color="preview.create ? 'primary' : 'neutral'"
        variant="subtle"
        class="ms-auto shrink-0"
      />
    </div>
    <dl class="max-h-48 space-y-1 overflow-auto">
      <div
        v-for="change in preview.changes"
        :key="change.field"
        class="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-2"
      >
        <dt class="truncate font-mono text-muted">{{ change.field }}</dt>
        <dd class="min-w-0 space-y-0.5">
          <p
            v-if="change.before !== undefined"
            class="line-clamp-2 break-words text-dimmed line-through"
          >
            {{ show(change.before) }}
          </p>
          <p
            v-if="change.after !== undefined"
            class="line-clamp-3 break-words text-default"
          >
            {{ show(change.after) }}
          </p>
          <p
            v-else
            class="text-dimmed italic"
          >
            removed
          </p>
        </dd>
      </div>
    </dl>
  </div>
</template>

<script setup lang="ts">
import type { ModelWritePreview } from './permissionCard'

// The kleron_model_write approval card body (WS3-17): the record and its field
// changes, before struck through above after.
defineProps<{ preview: ModelWritePreview }>()

function show(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value)
}
</script>
