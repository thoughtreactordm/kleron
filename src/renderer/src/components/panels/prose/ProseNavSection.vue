<template>
  <UCollapsible
    v-model:open="open"
    :ui="{ content: 'pb-1' }"
  >
    <div
      class="group flex items-center gap-0.5 px-1.5 py-0.5 cursor-pointer select-none"
      :title="tooltip"
    >
      <UIcon
        name="i-lucide-chevron-right"
        class="size-3.5 shrink-0 text-dimmed transition-transform"
        :class="open && 'rotate-90'"
      />
      <UIcon
        v-if="icon"
        :name="icon"
        class="size-3.5 shrink-0 text-muted"
      />
      <div class="flex-1 min-w-0 truncate">
        <slot name="title">
          <span class="type-micro font-semibold uppercase tracking-wide text-muted">
            {{ title }}
          </span>
        </slot>
      </div>
      <UBadge
        v-if="count"
        :label="String(count)"
        color="neutral"
        variant="soft"
        size="sm"
      />
      <!-- Actions sit inside the trigger, so they mustn't toggle it -->
      <div
        v-if="$slots.actions"
        class="flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100"
        @click.stop
      >
        <slot name="actions" />
      </div>
    </div>

    <template #content>
      <slot />
    </template>
  </UCollapsible>
</template>

<script setup lang="ts">
defineProps<{
  title?: string
  icon?: string
  count?: number
  tooltip?: string
}>()

const open = defineModel<boolean>('open', { default: true })
</script>
