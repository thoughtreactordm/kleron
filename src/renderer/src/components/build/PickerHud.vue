<template>
  <!--
    Phase X — Builder Mode — Picker HUD (WS-C)

    Lives in the BUILD command strip, ABOVE the canvas. Charter §2.3 is
    non-negotiable: no part of this component may paint over the preview's
    pixels. The CDP Overlay.setInspectMode overlay is what draws the hover
    highlight inside the preview; this component just toggles the mode and
    reports the current selection in plain text.

    v1 scope (this card — element picker mode):
      - Toggle button (with keyboard shortcut hint)
      - Hover readout while picker is active
      - Minimal "selected" badge after a pick

    The divergence disclosure + source-jump action land in the sibling card
    (`phasex/wsc-disclosure-ui-source-jump`) which extends this template.
  -->
  <div class="flex items-center gap-2 text-xs">
    <UButton
      :icon="pickerActive ? 'i-lucide-square-dashed' : 'i-lucide-mouse-pointer-square-dashed'"
      :color="pickerActive ? 'primary' : 'neutral'"
      :variant="pickerActive ? 'solid' : 'ghost'"
      :disabled="!canActivate"
      size="xs"
      @click="togglePicker"
    >
      {{ pickerActive ? 'Picking…' : 'Pick element' }}
      <template #trailing>
        <UKbd v-if="!pickerActive && shortcutHint" :value="shortcutHint" size="sm" />
      </template>
    </UButton>

    <div v-if="pickerActive" class="text-muted">
      {{ hoverReadout }}
    </div>

    <div v-else-if="hasSelection && !divergedSelection" class="flex items-center gap-1 text-muted">
      <UIcon name="i-lucide-target" class="size-3.5 text-primary" />
      <span class="font-mono">{{ convergedReadout }}</span>
    </div>

    <div v-else-if="lastPickerError" class="text-error">
      {{ lastPickerError.message }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useBuilderStore } from '@renderer/stores/builder'
import { useShortcuts } from '@renderer/composables/useShortcuts'

// The PickerHud reads directly from the builder store. The parent
// Build.vue is responsible for calling `useBuilder()` once on mount so
// the preload bridge is wired and push-event subscriptions are active —
// we deliberately do NOT call `useBuilder()` here because doing so would
// re-register subscriptions every time the HUD mounts.
const store = useBuilderStore()
const { resolve } = useShortcuts()

const { pickerActive, pickerHoverNodeId, selection, activeSessionId, lastPickerError } =
  storeToRefs(store)

const canActivate = computed(() => activeSessionId.value !== null)
const hasSelection = computed(() => selection.value !== null)
const divergedSelection = computed(() => selection.value?.converged === false)

const shortcutHint = computed(() => resolve('builder.picker.toggle'))

const hoverReadout = computed(() => {
  const id = pickerHoverNodeId.value
  if (id === null) return 'Hover an element in the preview…'
  return `node #${id} — click to select, ESC to cancel`
})

const convergedReadout = computed(() => {
  const sel = selection.value
  if (!sel) return ''
  const source = sel.editable.source
  if (source?.componentName) {
    return `${source.componentName} · ${source.file}:${source.line}`
  }
  if (source) return `${source.file}:${source.line}`
  return sel.editable.domPath
})

async function togglePicker(): Promise<void> {
  if (!canActivate.value) return
  if (pickerActive.value) {
    await store.exitPickerMode()
  } else {
    await store.enterPickerMode()
  }
}

defineExpose({ togglePicker })
</script>
