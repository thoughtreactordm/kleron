<template>
  <div
    class="shrink-0 flex flex-wrap items-center gap-1.5 px-2 py-1 border-b border-default bg-elevated dark:bg-neutral-950/40"
    data-testid="browser-viewport-bar"
  >
    <!-- Breakpoint preset selector -->
    <USelect
      :model-value="selectedPresetId"
      :items="presetItems"
      value-key="value"
      label-key="label"
      size="xs"
      color="neutral"
      variant="outline"
      aria-label="Viewport preset"
      class="w-40 shrink-0"
      :disabled="disabled"
      data-testid="viewport-preset-select"
      @update:model-value="onPresetChange"
    />

    <!-- Custom W × H inputs -->
    <div class="flex items-center gap-1 shrink-0">
      <UInput
        v-model="widthDraft"
        size="xs"
        color="neutral"
        variant="outline"
        placeholder="Auto"
        aria-label="Viewport width"
        class="w-16"
        :ui="{ base: 'tabular-nums text-center' }"
        :disabled="disabled"
        data-testid="viewport-width-input"
        @keydown.enter="commitDimensions"
        @blur="commitDimensions"
      />
      <span
        class="type-micro text-muted select-none"
        aria-hidden="true"
      >
        ×
      </span>
      <UInput
        v-model="heightDraft"
        size="xs"
        color="neutral"
        variant="outline"
        placeholder="Auto"
        aria-label="Viewport height"
        class="w-16"
        :ui="{ base: 'tabular-nums text-center' }"
        :disabled="disabled"
        data-testid="viewport-height-input"
        @keydown.enter="commitDimensions"
        @blur="commitDimensions"
      />
    </div>

    <!-- Orientation rotate toggle -->
    <IconButton
      label="Rotate orientation"
      icon="i-tabler-rotate-clockwise"
      size="xs"
      variant="ghost"
      color="neutral"
      :aria-pressed="Boolean(viewport?.rotated)"
      :disabled="disabled || !isFixed"
      data-testid="viewport-rotate-btn"
      @click="onRotate"
    />

    <!-- DPR selector (1x / 2x / 3x) -->
    <div
      class="flex items-center gap-0.5 border-l border-default pl-1.5"
      role="group"
      aria-label="Device pixel ratio"
    >
      <UButton
        v-for="dpr in VIEWPORT_DPR_OPTIONS"
        :key="dpr"
        :label="`${dpr}x`"
        size="xs"
        :variant="activeDpr === dpr ? 'soft' : 'ghost'"
        :color="activeDpr === dpr ? 'primary' : 'neutral'"
        :aria-pressed="activeDpr === dpr"
        :disabled="disabled"
        class="tabular-nums"
        :data-testid="`viewport-dpr-${dpr}`"
        @click="onSelectDpr(dpr)"
      />
    </div>

    <!-- Zoom-to-fit indicator -->
    <UTooltip
      v-if="showFitBadge"
      text="Zoomed to fit panel"
    >
      <UBadge
        :label="`${Math.round(fitScale * 100)}%`"
        size="xs"
        color="neutral"
        variant="subtle"
        class="tabular-nums shrink-0"
        data-testid="viewport-fit-badge"
      />
    </UTooltip>

    <!-- Reset to responsive -->
    <IconButton
      v-if="viewport !== null"
      label="Reset to Responsive"
      icon="i-tabler-rotate"
      size="xs"
      variant="ghost"
      color="neutral"
      :disabled="disabled"
      class="ml-auto"
      data-testid="viewport-reset-btn"
      @click="emit('update:viewport', null)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import IconButton from '@renderer/components/shared/IconButton.vue'
import {
  VIEWPORT_DPR_OPTIONS,
  VIEWPORT_PRESETS,
  clampViewportDimension,
  isFixedViewport,
  matchViewportPreset,
  rotateViewportSpec,
  viewportSpecFromPreset,
  type ViewportDpr,
  type ViewportPresetId,
  type ViewportSpec
} from '@shared/preview/preview'

const props = withDefaults(
  defineProps<{
    viewport: ViewportSpec | null
    fitScale: number
    disabled?: boolean
  }>(),
  {
    disabled: false
  }
)

const emit = defineEmits<{
  'update:viewport': [spec: ViewportSpec | null]
}>()

const widthDraft = ref('')
const heightDraft = ref('')

const isFixed = computed(() => isFixedViewport(props.viewport))

const selectedPresetId = computed<ViewportPresetId>(() => {
  if (!props.viewport || !isFixedViewport(props.viewport)) return 'responsive'
  if (props.viewport.presetId && props.viewport.presetId !== 'responsive') {
    return props.viewport.presetId
  }
  return matchViewportPreset(props.viewport.width, props.viewport.height, props.viewport.mobile)
    .presetId
})

const presetItems = computed(() => {
  const base: Array<{ label: string; value: ViewportPresetId; icon: string }> =
    VIEWPORT_PRESETS.map((p) => ({
      label: p.label,
      value: p.id,
      icon: p.icon
    }))
  if (selectedPresetId.value === 'custom') {
    base.push({
      label: 'Custom',
      value: 'custom',
      icon: 'i-tabler-adjustments-horizontal'
    })
  }
  return base
})

const activeDpr = computed<number | null>(() => {
  if (!props.viewport || props.viewport.deviceScaleFactor <= 0) return null
  return props.viewport.deviceScaleFactor
})

const showFitBadge = computed(() => isFixed.value && props.fitScale < 0.995)

watch(
  () => props.viewport,
  (spec) => {
    if (isFixedViewport(spec)) {
      widthDraft.value = String(Math.round(spec.width))
      heightDraft.value = String(Math.round(spec.height))
    } else {
      widthDraft.value = ''
      heightDraft.value = ''
    }
  },
  { immediate: true }
)

function currentDprOverride(): ViewportDpr | undefined {
  const dpr = props.viewport?.deviceScaleFactor
  return dpr === 1 || dpr === 2 || dpr === 3 ? dpr : undefined
}

function onPresetChange(next: string | number): void {
  const id = String(next) as ViewportPresetId
  if (id === 'custom') return
  emit('update:viewport', viewportSpecFromPreset(id))
}

function commitDimensions(): void {
  const rawW = widthDraft.value.trim()
  const rawH = heightDraft.value.trim()
  if (!rawW && !rawH) {
    if (isFixed.value) emit('update:viewport', null)
    return
  }
  const fallbackW = isFixedViewport(props.viewport) ? props.viewport.width : 1280
  const fallbackH = isFixedViewport(props.viewport) ? props.viewport.height : 800
  const parsedW = rawW ? Number(rawW) : fallbackW
  const parsedH = rawH ? Number(rawH) : fallbackH
  if (!Number.isFinite(parsedW) || !Number.isFinite(parsedH)) {
    widthDraft.value = isFixedViewport(props.viewport) ? String(props.viewport.width) : ''
    heightDraft.value = isFixedViewport(props.viewport) ? String(props.viewport.height) : ''
    return
  }
  const width = clampViewportDimension(parsedW)
  const height = clampViewportDimension(parsedH)
  widthDraft.value = String(width)
  heightDraft.value = String(height)

  if (
    isFixedViewport(props.viewport) &&
    props.viewport.width === width &&
    props.viewport.height === height
  ) {
    return
  }

  emit('update:viewport', {
    presetId: 'custom',
    width,
    height,
    deviceScaleFactor: currentDprOverride() ?? 1,
    mobile: props.viewport?.mobile ?? false,
    rotated: false
  })
}

function onRotate(): void {
  if (!isFixedViewport(props.viewport)) return
  emit('update:viewport', rotateViewportSpec(props.viewport))
}

function onSelectDpr(dpr: ViewportDpr): void {
  const spec = props.viewport
  if (spec && spec.width > 0 && spec.height > 0) {
    if (spec.deviceScaleFactor === dpr) return
    emit('update:viewport', {
      ...spec,
      deviceScaleFactor: dpr
    })
    return
  }
  // Responsive mode: toggling the active DPR clears back to no override.
  if (spec?.deviceScaleFactor === dpr) {
    emit('update:viewport', null)
    return
  }
  emit('update:viewport', viewportSpecFromPreset('responsive', dpr))
}
</script>
