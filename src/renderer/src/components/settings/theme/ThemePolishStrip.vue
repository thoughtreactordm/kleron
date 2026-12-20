<template>
  <div
    class="space-y-2.5"
    data-theme-polish-strip
  >
    <div
      v-if="visibleLayers.length > 0"
      class="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
    >
      <div
        v-for="layer in visibleLayers"
        :key="layer.id"
        class="fx-card flex flex-col justify-between gap-2 rounded-lg border p-3 transition-colors"
        :class="
          layer.model.value ? 'border-primary/50 bg-elevated/50' : 'border-default bg-default'
        "
        :data-polish-card="layer.id"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <UIcon
              :name="layer.icon"
              class="size-4 shrink-0"
              :class="layer.model.value ? 'text-primary' : 'text-muted'"
            />
            <span class="truncate text-xs font-semibold text-highlighted">
              {{ label(layer.key) }}
            </span>
          </div>
          <USwitch
            v-model="layer.model.value"
            size="sm"
            :aria-label="label(layer.key)"
            class="shrink-0"
          />
        </div>

        <div class="space-y-1">
          <p class="type-micro text-muted">
            {{ desc(layer.key) }}
          </p>
          <p
            v-if="layer.id === 'glass' && glassHelp"
            class="type-micro text-warning"
          >
            {{ glassHelp }}
          </p>
        </div>
      </div>
    </div>

    <div
      v-if="showGlassSubControls"
      class="space-y-3 rounded-lg border border-default bg-elevated/30 px-3.5 py-2.5"
    >
      <div
        v-show="vis(POLISH_GLASS_KEYS.canvas)"
        class="flex flex-wrap items-center justify-between gap-3"
      >
        <div class="min-w-0 flex-1 space-y-0.5">
          <p class="text-xs font-medium text-highlighted">
            {{ label(POLISH_GLASS_KEYS.canvas) }}
          </p>
          <p class="type-micro text-muted">
            {{ desc(POLISH_GLASS_KEYS.canvas) }}
          </p>
          <p
            v-if="glassCanvasHelp"
            class="type-micro text-warning"
          >
            {{ glassCanvasHelp }}
          </p>
        </div>
        <USwitch
          v-model="polishGlassCanvas"
          :disabled="glassWindow.support === 'unsupported'"
          :aria-label="label(POLISH_GLASS_KEYS.canvas)"
          size="sm"
          class="shrink-0"
        />
      </div>

      <div
        v-show="vis(POLISH_GLASS_KEYS.canvasOpacity)"
        class="flex flex-wrap items-center justify-between gap-3 border-t border-default/60 pt-2.5"
      >
        <div class="min-w-0 flex-1 space-y-0.5">
          <p class="text-xs font-medium text-highlighted">
            {{ label(POLISH_GLASS_KEYS.canvasOpacity) }}
          </p>
          <p class="type-micro text-muted">
            {{ desc(POLISH_GLASS_KEYS.canvasOpacity) }}
          </p>
        </div>
        <div class="w-48 max-w-full shrink-0">
          <SettingControl
            setting-key="appearance.polish.glassCanvasOpacity"
            :disabled="!polishGlassCanvas || glassWindow.support === 'unsupported'"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { POLISH_GLASS_KEYS, POLISH_KEYS, type PolishLayer } from '@renderer/theme/polish'
import { settingModel, useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingControl from '../SettingControl.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label, desc } = useSettingsFields(props)

const polishDepth = settingModel(POLISH_KEYS.depth)
const polishSheen = settingModel(POLISH_KEYS.sheen)
const polishGlass = settingModel(POLISH_KEYS.glass)
const polishGlassCanvas = settingModel(POLISH_GLASS_KEYS.canvas)

const layers = computed(() => [
  {
    id: 'depth' as PolishLayer,
    key: POLISH_KEYS.depth,
    icon: 'i-lucide-layers',
    model: polishDepth
  },
  {
    id: 'sheen' as PolishLayer,
    key: POLISH_KEYS.sheen,
    icon: 'i-lucide-sparkles',
    model: polishSheen
  },
  {
    id: 'glass' as PolishLayer,
    key: POLISH_KEYS.glass,
    icon: 'i-lucide-panel-top',
    model: polishGlass
  }
])

const visibleLayers = computed(() => layers.value.filter((layer) => vis(layer.key)))

const showGlassSubControls = computed(
  () =>
    (polishGlass.value || Boolean(props.filter)) &&
    (vis(POLISH_GLASS_KEYS.canvas) || vis(POLISH_GLASS_KEYS.canvasOpacity))
)

const glassWindow = window.api?.glassWindowState ?? {
  seeThrough: false,
  support: 'unsupported' as const
}

const desiredGlassWindow = computed(() => polishGlass.value && polishGlassCanvas.value)
const glassWindowBackingChanged = computed(
  () => glassWindow.support !== 'unsupported' && desiredGlassWindow.value !== glassWindow.seeThrough
)

const glassHelp = computed<string | undefined>(() => {
  if (glassWindow.support !== 'unsupported' && !polishGlass.value && glassWindow.seeThrough) {
    return 'Menus and canvas are solid immediately. Restart Kleron to restore a standard opaque window backing.'
  }
  return undefined
})

const glassCanvasHelp = computed<string | undefined>(() => {
  if (glassWindow.support === 'unsupported') {
    return 'Native window translucency is unavailable on this platform or session; menus and dialogs still frost.'
  }
  if (glassWindowBackingChanged.value) {
    if (desiredGlassWindow.value) {
      return glassWindow.support === 'compositor'
        ? 'Restart Kleron to enable translucent window backing; your compositor decides whether the desktop blurs.'
        : 'Restart Kleron to enable translucent window backing.'
    }
    return 'Canvas is solid immediately. Restart Kleron to restore a standard opaque window backing.'
  }
  if (desiredGlassWindow.value && glassWindow.support === 'compositor') {
    return 'Window translucency is active; your compositor decides whether the desktop behind it blurs.'
  }
  return undefined
})
</script>
