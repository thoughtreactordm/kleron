<template>
  <!-- The one panel header: one padding, no background of its own (the
       Dockview content container owns the surface), square corners. Toolbars
       that aren't a title fill the default slot instead; put inputs and
       selects there at size="sm" and icon buttons at size="xs" (Settings is
       the reference). The minimum height is an sm control (1.75rem) plus the
       padding and border, so a row of buttons alone matches a row with a
       search field. -->
  <div
    class="flex min-h-[calc(--spacing(11)+1px)] items-center justify-between gap-2 border-b border-default px-4 py-2 shrink-0"
  >
    <slot>
      <div class="flex items-center gap-2 min-w-0">
        <UIcon
          v-if="icon"
          :name="icon"
          class="size-4 text-dimmed shrink-0"
        />
        <div class="min-w-0">
          <p class="type-panel-title text-toned truncate">{{ title }}</p>
          <p
            v-if="subtitle"
            class="type-supporting text-muted truncate"
          >
            {{ subtitle }}
          </p>
        </div>
      </div>
    </slot>
    <div
      v-if="$slots.actions"
      class="flex items-center gap-1 shrink-0"
    >
      <slot name="actions" />
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  /** Panel title shown in the header. Ignored when the default slot is filled. */
  title?: string
  /** Optional secondary line beneath the title. */
  subtitle?: string
  /** Optional leading icon name (e.g. `i-lucide-settings`). */
  icon?: string
}>()
</script>
