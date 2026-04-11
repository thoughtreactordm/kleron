<template>
  <!--
    Phase X — Builder Mode — Picker HUD (WS-C)

    Lives in the BUILD command strip, ABOVE the canvas. Charter §2.3 is
    non-negotiable: no part of this component may paint over the preview's
    pixels. The CDP Overlay.setInspectMode overlay is what draws the hover
    highlight inside the preview; this component only toggles the mode and
    reports the current selection / divergence in plain text.

    States rendered (exactly one):
      1. Picker active           → hover readout
      2. Converged + bindable    → compact source badge + "Open in CODE"
      3. Diverged                → plain-language disclosure of BOTH
                                   references + "Open in CODE" on editable
      4. Unbindable              → explanation + disabled jump
      5. Error                   → lastPickerError message
  -->
  <div class="flex min-w-0 items-center gap-2 text-xs">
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

    <!-- Error (visible regardless of picker / selection state so a failed
         inspect never silently hides behind the picker readout). -->
    <div v-if="lastPickerError" class="flex min-w-0 items-center gap-1 truncate text-error">
      <UIcon name="i-lucide-alert-triangle" class="size-3.5 shrink-0" />
      <span class="truncate">{{ lastPickerError.message }}</span>
    </div>

    <!-- 1. Picker active: hover readout -->
    <div v-if="pickerActive" class="truncate text-muted">
      {{ hoverReadout }}
    </div>

    <!-- 2. Converged + bindable: compact source badge -->
    <div
      v-else-if="hasSelection && !diverged && !unbindable"
      class="flex min-w-0 items-center gap-1 truncate text-muted"
    >
      <UIcon name="i-lucide-target" class="size-3.5 shrink-0 text-primary" />
      <span class="truncate font-mono">{{ convergedReadout }}</span>
      <UButton
        icon="i-lucide-external-link"
        size="2xs"
        variant="ghost"
        color="neutral"
        class="shrink-0"
        @click="jumpToEditable"
      >
        Open in CODE
      </UButton>
    </div>

    <!-- 3. Diverged: two-element plain-language disclosure -->
    <div
      v-else-if="hasSelection && diverged"
      class="flex min-w-0 items-center gap-1 truncate text-muted"
    >
      <UIcon name="i-lucide-git-branch" class="size-3.5 shrink-0 text-warning" />
      <span class="truncate">
        You selected
        <span class="font-mono text-default">{{ pointedDescriptor }}</span>
        <template v-if="editableDescriptor">
          . Editable at
          <span class="font-mono text-default">{{ editableDescriptor }}</span>
        </template>
      </span>
      <UButton
        icon="i-lucide-external-link"
        size="2xs"
        variant="ghost"
        color="neutral"
        class="shrink-0"
        :disabled="!canJumpToSource"
        @click="jumpToEditable"
      >
        Open in CODE
      </UButton>
    </div>

    <!-- 4. Unbindable: no source binding anywhere in the ancestor chain -->
    <div
      v-else-if="hasSelection && unbindable"
      class="flex min-w-0 items-center gap-1 truncate text-muted"
    >
      <UIcon name="i-lucide-unlink" class="size-3.5 shrink-0 text-warning" />
      <span class="truncate">
        This element has no editable source in your project. You can inspect it, but edits are
        blocked until you pick something your source renders.
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useBuilderStore } from '@renderer/stores/builder'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import type { SelectedElement } from '@shared/builder/types'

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
const diverged = computed(() => selection.value?.converged === false)
const unbindable = computed(() => {
  const sel = selection.value
  if (!sel) return false
  // hadAnyBinding === false collapses to converged:true with pointed===editable
  // AND pointed.source === null (the resolver preserves the pointed node's
  // own null-source binding).
  return sel.converged && sel.editable.source === null
})
const canJumpToSource = computed(() => selection.value?.editable.source != null)

const shortcutHint = computed(() => resolve('builder.picker.toggle'))

const hoverReadout = computed(() => {
  const id = pickerHoverNodeId.value
  if (id === null) return 'Hover an element in the preview…'
  return `node #${id} — click to select, ESC to cancel`
})

/**
 * Compact source readout for the converged+bindable state. Falls back to
 * the DOM path when no componentName has been resolved.
 */
const convergedReadout = computed(() => {
  const sel = selection.value
  if (!sel) return ''
  return formatSource(sel.editable, { fallbackDomPath: true })
})

/**
 * Plain-language descriptor of the pointed element for the divergence
 * disclosure. Tag-wrapped so "You selected `<input>`" reads naturally.
 */
const pointedDescriptor = computed(() => {
  const sel = selection.value
  if (!sel) return ''
  // Extract the bare tag name from the domPath (e.g. "input.ucp-input" → "<input>").
  const tag = sel.pointed.domPath.split(/[.#]/)[0] || 'element'
  return `<${tag}>`
})

/**
 * Plain-language descriptor of the editable target for the divergence
 * disclosure. Empty string when the editable side has no source binding
 * (unbindable case is handled by its own template branch).
 */
const editableDescriptor = computed(() => {
  const sel = selection.value
  if (!sel) return ''
  const source = sel.editable.source
  if (!source) return ''
  return formatSource(sel.editable, { fallbackDomPath: false })
})

/**
 * Shared formatter. When `fallbackDomPath` is true, returns the editable's
 * domPath if source is null; otherwise returns an empty string (caller
 * decides how to render).
 */
function formatSource(element: SelectedElement, opts: { fallbackDomPath: boolean }): string {
  const source = element.source
  if (!source) return opts.fallbackDomPath ? element.domPath : ''
  const fileBase = extractFileBasename(source.file)
  const position = `${fileBase}:${source.line}`
  return source.componentName ? `${source.componentName} · ${position}` : position
}

function extractFileBasename(file: string): string {
  const segments = file.split(/[\\/]/).filter(Boolean)
  // Keep the last two segments when possible so "views/Search.vue" renders
  // instead of bare "Search.vue" — matches the charter's example copy.
  if (segments.length >= 2) return segments.slice(-2).join('/')
  return segments[segments.length - 1] ?? file
}

function jumpToEditable(): void {
  store.jumpToSource('editable')
}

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
