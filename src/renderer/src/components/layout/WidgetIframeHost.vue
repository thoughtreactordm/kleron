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
// With `instanceId` (a `widget:<id>:<n>` panel, W7) the host runs a frame of
// its own instead, started on mount and stopped on unmount (see "Frames").
// `panelId` and `params` are what a v2 widget reads as `kleron.panel`.
//
// Mounted is not the same as on the page: Dockview mounts panel content before
// attaching it, and the store skips a claimant that is off the page. A
// ResizeObserver fires when the element gains or loses a box, which is exactly
// when placement has to run again.
import { computed, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'
import type { WidgetPanelParams } from '@shared/widgets'
import { useWidgetStore } from '@renderer/stores/widgets'

const props = defineProps<{
  widgetId: string
  instanceId?: string
  panelId?: string
  params?: WidgetPanelParams
}>()

const store = useWidgetStore()
const hostEl = ref<HTMLElement>()
/** The frame this host shows: its own instance, or the widget's shared one. */
const key = computed(() => props.instanceId ?? props.widgetId)
const observer = new ResizeObserver(() => store.refreshIframe(key.value))

// A plain copy: params cross into the iframe by structured clone, which refuses proxies.
function plainParams(): WidgetPanelParams {
  return structuredClone(toRaw(props.params ?? {}))
}

/** The instance frame this host started, so only that one is ever stopped here. */
let started: string | null = null

function attach(k: string): void {
  if (!hostEl.value) return
  // Claim before starting, so a new instance frame loads straight into this host.
  store.claimIframe(k, hostEl.value)
  if (props.instanceId === k) {
    store.startInstance(k, props.widgetId, plainParams())
    started = k
  }
  if (props.panelId) store.setFrameParams(k, props.panelId, plainParams())
}

function detach(k: string): void {
  if (!hostEl.value) return
  store.releaseIframe(k, hostEl.value)
  if (started === k) {
    store.stopInstance(k)
    started = null
  }
}

onMounted(() => {
  attach(key.value)
  if (hostEl.value) observer.observe(hostEl.value)
})

watch(key, (next, prev) => {
  detach(prev)
  attach(next)
})

// The widget restarted (turned off and on, reloaded): run this instance again.
watch(
  () => store.widgets[props.widgetId]?.status,
  (status) => {
    if (props.instanceId && status === 'active') attach(key.value)
  }
)

watch(
  () => props.params,
  () => {
    if (props.panelId) store.setFrameParams(key.value, props.panelId, plainParams())
  },
  { deep: true }
)

onBeforeUnmount(() => {
  observer.disconnect()
  detach(key.value)
})
</script>
