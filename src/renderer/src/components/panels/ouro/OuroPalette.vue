<template>
  <aside
    class="flex w-44 shrink-0 flex-col border-r border-default bg-default"
    aria-label="Node palette"
  >
    <div class="border-b border-default px-3 py-2">
      <p class="type-section-label text-muted">Palette</p>
    </div>
    <div class="flex-1 space-y-1 overflow-y-auto p-2">
      <UTooltip
        v-for="item in OURO_KIND_META"
        :key="item.kind"
        :text="item.description"
        :content="{ side: 'right' }"
      >
        <button
          type="button"
          class="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-elevated"
          @click="emit('add', item.kind)"
        >
          <UIcon
            :name="item.icon"
            class="mt-0.5 size-3.5 shrink-0"
            :class="item.accentClass"
          />
          <span class="min-w-0">
            <span class="type-item-title text-toned block truncate">{{ item.label }}</span>
            <span class="type-micro text-dimmed block truncate">{{ item.description }}</span>
          </span>
        </button>
      </UTooltip>
    </div>
  </aside>
</template>

<script setup lang="ts">
import type { LoopNodeKind } from '@shared/loop'
import { OURO_KIND_META } from './nodeKinds'

const emit = defineEmits<{
  add: [kind: LoopNodeKind]
}>()
</script>
