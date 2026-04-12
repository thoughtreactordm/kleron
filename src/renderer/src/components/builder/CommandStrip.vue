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
    <!-- Tier chip — click to expand inline selector -->
    <div class="flex shrink-0 items-center gap-1">
      <UButton
        v-if="!tierExpanded"
        size="xs"
        :color="tierColor"
        variant="subtle"
        :disabled="!hasSelection || busy"
        @click="tierExpanded = true"
      >
        <UIcon name="i-lucide-shield" class="size-3" />
        {{ activeTier }}
      </UButton>

      <!-- Expanded inline tier selector -->
      <template v-if="tierExpanded">
        <UButton
          v-for="tier in availableTiers"
          :key="tier"
          size="2xs"
          :color="tier === activeTier ? tierColorFor(tier) : 'neutral'"
          :variant="tier === activeTier ? 'solid' : 'ghost'"
          @click="selectTier(tier)"
        >
          {{ tier }}
        </UButton>
        <UButton
          size="2xs"
          color="neutral"
          variant="ghost"
          icon="i-lucide-x"
          @click="tierExpanded = false"
        />
      </template>
    </div>

    <!-- Intent input -->
    <div class="relative min-w-0 flex-1">
      <UInput
        ref="inputRef"
        v-model="intentText"
        :placeholder="placeholder"
        :disabled="!canSubmit"
        :loading="busy"
        size="sm"
        class="w-full"
        icon="i-lucide-sparkles"
        @keydown.enter.prevent="onSubmit"
        @keydown.escape="onCancel"
        @input="onInput"
      />
      <!-- Refine hint — model's rationale from last proposal, shown below input -->
      <p v-if="refineHintText" class="absolute -bottom-4 left-0 truncate text-[10px] text-dimmed">
        {{ refineHintText }}
      </p>
    </div>

    <!-- Undo indicator -->
    <div v-if="canUndo" class="flex shrink-0 items-center gap-1 text-xs text-muted">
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
const { busy, canUndo, hasStaged } = storeToRefs(proposalStore)

// ---------------------------------------------------------------------------
// Input state
// ---------------------------------------------------------------------------

const inputRef = ref<{ inputRef: { value: HTMLInputElement | null } } | null>(null)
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

const tierExpanded = ref(false)

/** Tiers available in v1 — `architecture` is deferred to Phase X+1. */
const availableTiers = CAPABILITY_TIERS.filter((t) => t !== 'architecture')

const activeTier = computed<CapabilityTier>(() => {
  return (
    (selection.value?.editable.permissionTier as CapabilityTier) ??
    (settingsStore.get('builder.liveEdit.defaultCapabilityTier') as CapabilityTier)
  )
})

const tierColor = computed(() => tierColorFor(activeTier.value))

function tierColorFor(tier: CapabilityTier): 'neutral' | 'primary' | 'info' | 'warning' | 'error' {
  const map: Record<CapabilityTier, 'neutral' | 'primary' | 'info' | 'warning' | 'error'> = {
    copy: 'neutral',
    styles: 'primary',
    markup: 'info',
    data: 'warning',
    logic: 'error',
    architecture: 'error'
  }
  return map[tier] ?? 'neutral'
}

function selectTier(tier: CapabilityTier): void {
  if (!selection.value) return
  selection.value.editable.permissionTier = tier
  tierExpanded.value = false
}

// Collapse tier selector when selection changes or clears
watch(
  () => selection.value?.selectionId,
  () => {
    tierExpanded.value = false
  }
)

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

function focusInput(): void {
  const el = inputRef.value?.inputRef?.value
  if (el) {
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }
}

function blurInput(): void {
  const el = inputRef.value?.inputRef?.value
  el?.blur()
}

function focus(): void {
  focusInput()
}

onMounted(() => {
  if (hasSelection.value && canSubmit.value) {
    focusInput()
  }
})

defineExpose({ focus })
</script>
