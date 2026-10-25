<template>
  <!--
    The button has to be the context-menu trigger *and* receive the parent
    trigger's attrs. UPopover and UTooltip hand their click/hover handlers to
    this component through as-child. UContextMenu drops those attrs (its root
    sets inheritAttrs: false and never forwards them), so a menu wrapped around
    the button swallows the click and the flyout never opens. Bind them onto
    the button, which ContextMenuTrigger then merges with its own listeners.
  -->
  <UContextMenu
    :items="items"
    :disabled="items.length === 0"
  >
    <button
      v-bind="attrs"
      type="button"
      class="relative flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-elevated hover:text-default"
    >
      <slot />
    </button>
  </UContextMenu>
</template>

<script setup lang="ts">
import { useAttrs } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'

defineOptions({ inheritAttrs: false })

defineProps<{
  items: ContextMenuItem[]
}>()

const attrs = useAttrs()
</script>
