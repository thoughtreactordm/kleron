<template>
  <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- mouse target inside a tab trigger; Delete on the focused tab is the keyboard path -->
  <span
    class="inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted hover:bg-accented hover:text-default"
    :title="title"
    @click.stop="emit('close')"
  >
    <UIcon
      name="i-lucide-x"
      class="size-3"
    />
  </span>
</template>

<script setup lang="ts">
/**
 * The close "x" inside an in-panel tab (Editor, Terminal, Wiki, Markdown).
 * It sits inside the tab's own button, where a second control is invalid and
 * unreachable, so it is a mouse target only and stays out of the tab order and
 * the accessibility tree. The owning strip closes the focused tab on Delete
 * (see `tabIdFromTrigger` in panelTabs.ts).
 */
withDefaults(defineProps<{ title?: string }>(), { title: 'Close tab (Delete)' })

const emit = defineEmits<{ close: [] }>()
</script>
