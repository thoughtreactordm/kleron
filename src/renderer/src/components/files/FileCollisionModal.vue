<template>
  <UModal :title="title">
    <template #body>
      <div class="space-y-2">
        <p class="text-sm text-default">
          This {{ operation }} clashes with {{ names.length === 1 ? 'a name' : 'names' }} already in
          the destination.
        </p>
        <ul class="space-y-0.5 text-sm">
          <li
            v-for="(name, index) in shown"
            :key="index"
            class="truncate"
          >
            {{ name }}
          </li>
        </ul>
        <p
          v-if="extra > 0"
          class="text-sm text-muted"
        >
          and {{ extra }} more
        </p>
      </div>
    </template>
    <template #footer>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="emit('close', null)"
        />
        <UButton
          color="neutral"
          variant="outline"
          label="Skip"
          @click="emit('close', 'skip')"
        />
        <UButton
          color="neutral"
          variant="soft"
          label="Keep Both"
          @click="emit('close', 'keepBoth')"
        />
        <UButton
          color="error"
          variant="solid"
          label="Replace"
          @click="emit('close', 'replace')"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed } from 'vue'

/**
 * Collision prompt for a paste, move or drop. Opened through `useOverlay`
 * (see `useExplorerFileOps`). `null` is cancel; the other values are
 * `FileCollisionPolicy` choices the transfer runs again with.
 */
const props = defineProps<{
  /** Basenames that already exist in the target folder. */
  names: string[]
  operation: 'move' | 'copy'
}>()

const emit = defineEmits<{
  close: [choice: 'replace' | 'keepBoth' | 'skip' | null]
}>()

const shown = computed(() => props.names.slice(0, 5))
const extra = computed(() => Math.max(0, props.names.length - shown.value.length))
const title = computed(() =>
  props.names.length === 1 ? 'Name already exists' : 'Names already exist'
)
</script>
