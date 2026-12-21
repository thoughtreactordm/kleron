<template>
  <div class="widget-panel h-full w-full min-h-0">
    <!-- Not installed, turned off, or failed to load: an empty state, never a
         layout-invalidating error (mirrors DynamicTimerPanel's "Timer not found"). -->
    <UEmpty
      v-if="unavailable"
      class="h-full"
      variant="naked"
      :icon="unavailable.icon"
      :title="unavailable.title"
      :description="unavailable.description"
      :actions="unavailable.actions"
    />

    <!-- Builtin: render its flyout component full-bleed (no popover chrome).
         Wrapped in DockviewProviders so Nuxt UI / reka-ui components (tooltips,
         menus) find the ConfigProvider/TooltipProvider context — Dockview mounts
         panels outside the app's provider tree. -->
    <DockviewProviders v-else-if="widget!.source === 'builtin' && widget!.flyoutComponent">
      <div class="h-full w-full min-h-0">
        <component :is="widget!.flyoutComponent" />
      </div>
    </DockviewProviders>

    <!-- External: borrow the widget's running iframe while mounted, or run
         this panel's own frame for a further instance (W7). -->
    <WidgetIframeHost
      v-else
      :widget-id="widgetId"
      :instance-id="instanceId"
      :panel-id="props.params?.api?.id"
      :params="widgetParams"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ButtonProps } from '@nuxt/ui'
import type { DockviewPanelRenderer } from 'dockview-core'
import { useWidgetStore } from '@renderer/stores/widgets'
import { widgetHasPanelSurface, type WidgetPanelParams } from '@shared/widgets'
import { isWidgetInstancePanelId, parsePanelId } from '@shared/panelId'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import DockviewProviders from './DockviewProviders.vue'
import WidgetIframeHost from '../layout/WidgetIframeHost.vue'

const props = defineProps<{
  params: {
    api?: {
      id: string
      title: string
      renderer?: DockviewPanelRenderer
      setRenderer?: (renderer: DockviewPanelRenderer) => void
    }
    params?: { widgetId?: string; widgetParams?: WidgetPanelParams }
    containerApi?: unknown
  }
}>()

// openWidgetPanel adds widget panels with `renderer: 'always'` so a hidden tab
// doesn't unload the iframe; Dockview persists it. Upgrade panels restored
// from layouts saved before that, before the iframe is placed in this panel.
if (props.params?.api && props.params.api.renderer !== 'always') {
  props.params.api.setRenderer?.('always')
}

const store = useWidgetStore()

// The panel id (`widget:<id>`) names the widget too, so a panel whose params
// were dropped (a dock-back that rebuilt them) still finds it.
const widgetId = computed(
  () =>
    props.params?.params?.widgetId ??
    (props.params?.api ? parsePanelId(props.params.api.id).widgetId : undefined) ??
    ''
)
const widget = computed(() => (widgetId.value ? store.widgets[widgetId.value] : undefined))

// `widget:<id>:<n>` runs its own frame; `widget:<id>` shows the shared one.
const instanceId = computed(() => {
  const id = props.params?.api?.id
  return id && isWidgetInstancePanelId(id) ? id : undefined
})
// The instance's params (W7), persisted with the panel in the Dockview snapshot.
const widgetParams = computed<WidgetPanelParams>(() => {
  const raw = props.params?.params?.widgetParams
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
})

interface Unavailable {
  icon: string
  title: string
  description?: string
  actions?: ButtonProps[]
}

const unavailable = computed<Unavailable | null>(() => {
  const w = widget.value
  if (!w || !widgetHasPanelSurface(w.manifest)) {
    return { icon: 'i-tabler-components', title: 'Widget not available' }
  }
  // A custom widget turns on through the consent step in Settings → Widgets
  // (W5), which shows its permissions first.
  const review: ButtonProps = {
    label: 'Review permissions',
    icon: 'i-tabler-shield-check',
    onClick: () => openSettingsAt({ section: 'widgets', item: widgetId.value })
  }
  if (w.approval) {
    const state = w.approval.state
    return {
      icon: 'i-tabler-shield-exclamation',
      title:
        state === 'new'
          ? `${w.manifest.name} needs your approval`
          : `${w.manifest.name} needs re-approval`,
      description:
        state === 'expanded'
          ? 'It now asks for more permissions than you approved.'
          : state === 'changed'
            ? 'Its files changed since you trusted it.'
            : 'Review what it can do before it runs.',
      actions: [review]
    }
  }
  if (!store.isWidgetEnabled(widgetId.value)) {
    return {
      icon: w.manifest.icon,
      title: `${w.manifest.name} is turned off`,
      actions: [
        w.source === 'external'
          ? review
          : {
              label: 'Turn on',
              icon: 'i-tabler-power',
              onClick: () => store.toggleWidget(widgetId.value, true)
            }
      ]
    }
  }
  if (w.status === 'error') {
    return {
      icon: 'i-tabler-alert-circle',
      title: `${w.manifest.name} failed to load`,
      description: w.error,
      actions: [
        {
          label: 'Reload widgets',
          icon: 'i-tabler-refresh',
          color: 'neutral',
          variant: 'subtle',
          onClick: () => void store.reloadExternalWidgets()
        }
      ]
    }
  }
  return null
})
</script>
