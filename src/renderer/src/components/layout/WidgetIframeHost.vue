<template>
  <div
    ref="hostEl"
    class="h-full w-full min-h-0"
  />
</template>

<script setup lang="ts">
// Borrows a running external widget's iframe for as long as this host is
// mounted (see "Iframe placement" in stores/widgets.ts). Released in
// onBeforeUnmount, while this element is still in the document, so the iframe
// moves back to its hidden mount instead of being torn down with the panel or
// flyout around it.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useWidgetStore } from '@renderer/stores/widgets'

const props = defineProps<{ widgetId: string }>()

const store = useWidgetStore()
const hostEl = ref<HTMLElement>()

onMounted(() => {
  if (hostEl.value) store.claimIframe(props.widgetId, hostEl.value)
})

watch(
  () => props.widgetId,
  (next, prev) => {
    if (!hostEl.value) return
    store.releaseIframe(prev, hostEl.value)
    store.claimIframe(next, hostEl.value)
  }
)

onBeforeUnmount(() => {
  if (hostEl.value) store.releaseIframe(props.widgetId, hostEl.value)
})
</script>
