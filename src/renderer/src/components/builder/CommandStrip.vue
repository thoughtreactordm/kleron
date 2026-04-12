<template>
  <!--
    Phase X — WS-D — CommandStrip

    Intent text input at the bottom of the BUILD view, outside the canvas
    (charter §2.3). Pure natural-language intent — no slash commands, no file
    paths. When no selection is active the strip is disabled with a hint.

    OQ-4 resolved: strip is disabled while a diff modal is open (busy state).
    OQ-6 resolved: refine pre-fills the user's last intent; model rationale
    shows as a faded hint below the input, clears on first keystroke.

    Tier selector is inline (not a dropdown) because the preview WebContentsView
    is a native OS-level overlay — no DOM element can render above it.
  -->
  <div class="flex items-center gap-2 border-t border-default px-3 py-2">
    <!-- Tier chip — click to cycle through tiers -->
    <UButton
      size="xs"
      :color="tierColor"
      variant="subtle"
      :disabled="!hasSelection || busy"
      class="shrink-0"
      @click="cycleTier"
    >
      <UIcon name="i-lucide-shield" class="size-3" />
      {{ activeTier }}
    </UButton>

    <!-- Intent input — wrapped in <form> so Enter reliably submits -->
    <form class="relative min-w-0 flex-1" @submit.prevent="onSubmit">
      <UInput
        ref="inputRef"
        v-model="intentText"
        :placeholder="placeholder"
        :disabled="!canSubmit"
        :loading="busy"
        size="sm"
        class="w-full"
        icon="i-lucide-sparkles"
      />
      <!-- Refine hint — model's rationale from last proposal, shown below input -->
      <p v-if="refineHintText" class="absolute -bottom-4 left-0 truncate text-[10px] text-dimmed">
        {{ refineHintText }}
      </p>
    </form>

    <!-- Error readout -->
    <div
      v-if="lastError"
      class="flex shrink-0 items-center gap-1 text-xs text-error"
      :title="lastError"
    >
      <UIcon name="i-lucide-alert-triangle" class="size-3.5 shrink-0" />
      <span class="max-w-48 truncate">{{ lastError }}</span>
    </div>

    <!-- Undo indicator -->
    <div v-else-if="canUndo" class="flex shrink-0 items-center gap-1 text-xs text-muted">
      <UKbd value="u" size="sm" />
      <span>Undo</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, nextTick, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useBuilderStore } from '@renderer/stores/builder'
import { useProposalStore } from '@renderer/stores/builder/proposalStore'
import { useSettingsStore } from '@renderer/stores/settings'
import { CAPABILITY_TIERS } from '@shared/builder/capability/ladder'
import type { CapabilityTier } from '@shared/builder/types/proposeEdit'

// ---------------------------------------------------------------------------
// Store access
// ---------------------------------------------------------------------------

const builderStore = useBuilderStore()
const proposalStore = useProposalStore()
const settingsStore = useSettingsStore()

const { selection } = storeToRefs(builderStore)
const { busy, lastError, canUndo, hasStaged } = storeToRefs(proposalStore)

// ---------------------------------------------------------------------------
// Input state
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inputRef = ref<any>(null)
const intentText = ref('')
const refineHintText = ref<string | null>(null)

const hasSelection = computed(() => selection.value !== null)
const hasSourceBinding = computed(() => selection.value?.editable.source != null)

const canSubmit = computed(
  () => hasSelection.value && hasSourceBinding.value && !busy.value && !hasStaged.value
)

const placeholder = computed(() => {
  if (!hasSelection.value) return 'Click an element to start'
  if (!hasSourceBinding.value) return 'Selected element has no source binding'
  if (hasStaged.value) return 'Review the proposal in the diff modal…'
  if (busy.value) return 'Thinking…'
  return 'Describe what to change…'
})

// ---------------------------------------------------------------------------
// Capability tier
// ---------------------------------------------------------------------------

/** Tiers available in v1 — `architecture` is deferred to Phase X+1. */
const availableTiers = CAPABILITY_TIERS.filter((t): t is CapabilityTier => t !== 'architecture')

const activeTier = computed<CapabilityTier>(() => {
  return (
    (selection.value?.editable.permissionTier as CapabilityTier) ??
    (settingsStore.get('builder.liveEdit.defaultCapabilityTier') as CapabilityTier)
  )
})

const tierColor = computed(() => {
  const map: Record<CapabilityTier, 'neutral' | 'primary' | 'info' | 'warning' | 'error'> = {
    copy: 'neutral',
    styles: 'primary',
    markup: 'info',
    data: 'warning',
    logic: 'error',
    architecture: 'error'
  }
  return map[activeTier.value] ?? 'neutral'
})

function cycleTier(): void {
  if (!selection.value) return
  const idx = availableTiers.indexOf(activeTier.value)
  const next = availableTiers[(idx + 1) % availableTiers.length]
  selection.value.editable.permissionTier = next
}

// ---------------------------------------------------------------------------
// Refine support (OQ-6)
// ---------------------------------------------------------------------------

// Watch for refine state from the proposal store
watch(
  () => proposalStore.refineIntent,
  async (refineIntent) => {
    if (!refineIntent) return
    const refine = proposalStore.consumeRefine()
    if (!refine) return
    intentText.value = refine.intent
    refineHintText.value = refine.hint || null
    await nextTick()
    focusInput()
  }
)

function onInput(): void {
  // Clear the refine hint on first keystroke after refine (OQ-6)
  if (refineHintText.value) {
    refineHintText.value = null
  }
  // Clear any stale error on new input
  if (proposalStore.lastError) {
    proposalStore.lastError = null
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function onSubmit(): void {
  const text = intentText.value.trim()
  if (!text || !canSubmit.value) return
  intentText.value = ''
  refineHintText.value = null
  void proposalStore.submitIntent(text)
}

function onCancel(): void {
  if (!intentText.value) {
    blurInput()
  } else {
    intentText.value = ''
    refineHintText.value = null
  }
}

// ---------------------------------------------------------------------------
// Focus management
// ---------------------------------------------------------------------------

function getInputEl(): HTMLInputElement | null {
  const el = inputRef.value?.inputRef
  // UInput exposes inputRef as Ref<HTMLInputElement | null> — unwrap if needed
  const raw = el?.value ?? el
  return raw instanceof HTMLInputElement ? raw : null
}

function focusInput(): void {
  const el = getInputEl()
  if (el) {
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }
}

function blurInput(): void {
  getInputEl()?.blur()
}

function focus(): void {
  focusInput()
}

// Native event listeners on the actual <input> element since UInput
// does not propagate @keydown to its root element.
onMounted(() => {
  if (hasSelection.value && canSubmit.value) {
    focusInput()
  }

  const el = getInputEl()
  if (el) {
    el.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel()
      }
    })
    el.addEventListener('input', () => {
      onInput()
    })
  }
})

defineExpose({ focus })
</script>
