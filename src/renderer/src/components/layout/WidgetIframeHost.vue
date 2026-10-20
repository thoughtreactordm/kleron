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
//
// Mounted is not the same as on the page: Dockview mounts panel content before
// attaching it, and the store skips a claimant that is off the page. A
// ResizeObserver fires when the element gains or loses a box, which is exactly
// when placement has to run again.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useWidgetStore } from '@renderer/stores/widgets'

const props = defineProps<{ widgetId: string }>()

const store = useWidgetStore()
const hostEl = ref<HTMLElement>()
const observer = new ResizeObserver(() => store.refreshIframe(props.widgetId))

onMounted(() => {
  if (!hostEl.value) return
  store.claimIframe(props.widgetId, hostEl.value)
  observer.observe(hostEl.value)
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
  observer.disconnect()
  if (hostEl.value) store.releaseIframe(props.widgetId, hostEl.value)
})
</script>
