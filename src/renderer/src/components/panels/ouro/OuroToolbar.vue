<template>
  <div class="flex items-center gap-2 border-b border-default px-3 py-2 shrink-0">
    <UIcon
      name="i-lucide-orbit"
      class="size-4 text-dimmed shrink-0"
    />
    <USelect
      :model-value="graphId ?? undefined"
      :items="graphItems"
      placeholder="Select loop…"
      class="min-w-48 max-w-xs"
      :disabled="!hasProject"
      @update:model-value="emit('select', $event ? String($event) : null)"
    />
    <UButton
      icon="i-lucide-plus"
      size="xs"
      color="neutral"
      variant="soft"
      :disabled="!hasProject"
      @click="emit('create')"
    >
      New
    </UButton>
    <UButton
      icon="i-lucide-layout-template"
      size="xs"
      color="neutral"
      variant="soft"
      :disabled="!hasProject"
      @click="emit('from-template')"
    >
      From template
    </UButton>
    <UButton
      icon="i-lucide-save"
      size="xs"
      color="primary"
      variant="soft"
      :disabled="!graphId || saving"
      :loading="saving"
      @click="emit('save')"
    >
      Save
    </UButton>
    <span
      v-if="dirty"
      class="type-micro text-warning"
    >
      Unsaved
    </span>
    <span
      v-if="status"
      class="type-micro truncate"
      :class="dirty ? 'text-dimmed' : 'text-muted'"
    >
      {{ status }}
    </span>
    <div class="flex-1" />
    <UInput
      v-if="graphName != null"
      :model-value="graphName"
      placeholder="Loop name"
      size="sm"
      class="w-48"
      :disabled="!graphId"
      @update:model-value="emit('rename', String($event ?? ''))"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { LoopGraph } from '@shared/loop'

const props = defineProps<{
  graphs: LoopGraph[]
  graphId: string | null
  graphName: string | null
  hasProject: boolean
  dirty: boolean
  saving: boolean
  status?: string
}>()

const emit = defineEmits<{
  select: [id: string | null]
  create: []
  'from-template': []
  save: []
  rename: [name: string]
}>()

/** Reka SelectItem forbids value === ''. Use placeholder when nothing selected. */
const graphItems = computed(() => props.graphs.map((g) => ({ label: g.name || g.id, value: g.id })))
</script>
