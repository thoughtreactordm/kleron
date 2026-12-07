<template>
  <div class="space-y-3">
    <p
      v-if="!grants.length"
      class="text-sm text-muted"
    >
      Asks for no permissions. It runs sandboxed and can only show its own content.
    </p>
    <ul
      v-else
      class="space-y-1.5"
    >
      <li
        v-for="item in items"
        :key="item.grant"
        class="flex items-center gap-2 text-sm"
      >
        <UIcon
          :name="item.icon"
          class="size-4 shrink-0 text-muted"
        />
        <span class="min-w-0 break-words">{{ item.label }}</span>
        <UBadge
          v-if="item.added"
          label="New"
          color="warning"
          variant="subtle"
          size="sm"
        />
      </li>
    </ul>
    <div v-if="removed?.length">
      <p class="text-xs text-muted mb-1.5">No longer asks to:</p>
      <ul class="space-y-1.5">
        <li
          v-for="item in removedItems"
          :key="item.grant"
          class="flex items-center gap-2 text-sm text-muted line-through"
        >
          <UIcon
            :name="item.icon"
            class="size-4 shrink-0"
          />
          <span class="min-w-0 break-words">{{ item.label }}</span>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
// The plain-language permission list for a widget (W5), shared by the
// Settings → Widgets row and the consent modal. `added` marks grants new since
// the last approval; `removed` lists the ones the manifest dropped.
import { computed } from 'vue'
import { describeWidgetPermission } from '@shared/widgetPolicy'

const props = defineProps<{
  grants: readonly string[]
  added?: readonly string[]
  removed?: readonly string[]
}>()

const items = computed(() =>
  props.grants.map((grant) => ({
    grant,
    added: props.added?.includes(grant) ?? false,
    ...describeWidgetPermission(grant)
  }))
)

const removedItems = computed(() =>
  (props.removed ?? []).map((grant) => ({ grant, ...describeWidgetPermission(grant) }))
)
</script>
