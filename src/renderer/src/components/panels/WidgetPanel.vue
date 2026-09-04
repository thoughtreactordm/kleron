<template>
  <div class="widget-panel h-full w-full min-h-0">
    <!-- Unknown / disabled widget: an empty state, never a layout-invalidating
         error (mirrors DynamicTimerPanel's "Timer not found"). -->
    <div
      v-if="!available"
      class="h-full flex flex-col items-center justify-center gap-2 p-4 text-center"
    >
      <UIcon
        name="i-lucide-blocks"
        class="text-3xl text-muted"
      />
      <span class="text-sm text-muted">Widget not available</span>
    </div>

    <!-- Builtin: render its flyout component full-bleed (no popover chrome).
         Wrapped in DockviewProviders so Nuxt UI / reka-ui components (tooltips,
         menus) find the ConfigProvider/TooltipProvider context — Dockview mounts
         panels outside the app's provider tree. -->
    <DockviewProviders v-else-if="widget!.source === 'builtin' && widget!.flyoutComponent">
      <div class="h-full w-full min-h-0">
        <component :is="widget!.flyoutComponent" />
      </div>
    </DockviewProviders>

    <!-- External: host the registry's sandboxed iframe, reparented in on mount. -->
    <div
      v-else
      ref="hostEl"
      class="h-full w-full min-h-0"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { useWidgetStore } from '@renderer/stores/widgets'
import { widgetHasPanelSurface } from '@shared/widgets'
import DockviewProviders from './DockviewProviders.vue'

const props = defineProps<{
  params: {
    api?: { id: string; title: string }
    params?: { widgetId?: string }
    containerApi?: unknown
  }
}>()

const store = useWidgetStore()
const hostEl = ref<HTMLElement>()

const widgetId = computed(() => props.params?.params?.widgetId ?? '')
const widget = computed(() => (widgetId.value ? store.widgets[widgetId.value] : undefined))

const available = computed(
  () =>
    !!widget.value &&
    store.isWidgetEnabled(widgetId.value) &&
    widgetHasPanelSurface(widget.value.manifest)
)

// Style the iframe for its two homes: full-bleed in this panel, or a hidden 0×0
// mount on document.body when the panel is closed so the widget's JS keeps
// running (and its gadget badge keeps updating). One iframe, one DOM parent —
// never cloned (that would split its JS heap / setData).
const PANEL_STYLE = 'width:100%;height:100%;border:none'
const HIDDEN_STYLE = 'position:fixed;width:0;height:0;border:none;opacity:0;pointer-events:none'

function attachIframe(): void {
  const w = widget.value
  if (!w || w.source !== 'external') return
  const iframe = store.getIframe(widgetId.value)
  if (!iframe || !hostEl.value) return
  if (!hostEl.value.contains(iframe)) {
    iframe.style.cssText = PANEL_STYLE
    hostEl.value.appendChild(iframe)
  }
}

function detachIframe(): void {
  const w = widget.value
  if (!w || w.source !== 'external') return
  const iframe = store.getIframe(widgetId.value)
  if (!iframe) return
  // Return it to a hidden body mount so the browsing context survives panel
  // close (a detached iframe is torn down and would drop the badge).
  iframe.style.cssText = HIDDEN_STYLE
  document.body.appendChild(iframe)
}

onMounted(attachIframe)
onBeforeUnmount(detachIframe)
</script>
