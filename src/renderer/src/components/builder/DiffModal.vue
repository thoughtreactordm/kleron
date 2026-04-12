<template>
  <!--
    Phase X — WS-D — DiffModal (inline panel variant)

    Renders as an inline panel between the canvas and command strip rather
    than a floating overlay. The preview WebContentsView is a native OS-level
    overlay that sits above the entire renderer DOM — no teleported element
    can render on top of it. The inline panel approach lets both the preview
    and the diff be visible simultaneously: the canvas flex-shrinks to make
    room.

    Keyboard shortcuts are captured at the panel level, stealing focus from
    the canvas while open and returning it on close.
  -->
  <div
    v-if="visible"
    ref="modalRef"
    class="flex max-h-[50vh] min-h-32 flex-col border-t border-default bg-default"
    role="dialog"
    aria-modal="true"
    aria-label="Diff review"
    tabindex="-1"
    @keydown="onKeydown"
  >
    <!-- Header -->
    <div class="flex items-center gap-2 border-b border-default px-3 py-2">
      <UIcon name="i-lucide-file-diff" class="size-4 shrink-0 text-primary" />
      <span class="min-w-0 flex-1 truncate font-mono text-xs text-default">{{ fileBasename }}</span>
      <UBadge :color="tierColor" variant="subtle" size="xs">{{ resolvedTier }}</UBadge>
    </div>

    <!-- Rationale -->
    <div class="border-b border-default px-3 py-1.5 text-xs text-muted">
      {{ rationale }}
    </div>

    <!-- Tier-upgrade banner -->
    <div
      v-if="tierGate"
      class="flex items-center gap-2 border-b border-default bg-warning/10 px-3 py-2 text-xs"
    >
      <UIcon name="i-lucide-shield-alert" class="size-4 shrink-0 text-warning" />
      <div class="min-w-0 flex-1">
        <p class="font-medium text-default">
          Edit requires tier <code class="font-mono">{{ tierGate.requiredTier }}</code
          >. Active tier is <code class="font-mono">{{ tierGate.activeTier }}</code
          >.
        </p>
        <p class="mt-0.5 text-muted">{{ tierGate.reason }}</p>
      </div>
      <div class="flex shrink-0 items-center gap-1">
        <UButton size="xs" color="warning" variant="soft" @click="onUpgradeTier">
          Upgrade
          <template #trailing>
            <UKbd value="Enter" size="sm" />
          </template>
        </UButton>
        <UButton size="xs" color="neutral" variant="ghost" @click="onDiscard">
          Discard
          <template #trailing>
            <UKbd value="n" size="sm" />
          </template>
        </UButton>
      </div>
    </div>

    <!-- Diff body -->
    <div class="min-h-0 flex-1 overflow-auto">
      <div v-if="!hasDiff" class="flex items-center gap-2 p-4 text-xs text-muted">
        <UIcon name="i-lucide-info" class="size-4 shrink-0" />
        <span>
          Proposal staged — the edit engine accepted the intent but no diff content was generated.
          The LLM orchestrator integration is required to produce actual edits.
        </span>
      </div>
      <pre
        v-else
        class="p-3 font-mono text-xs leading-relaxed"
      ><code><template v-for="(line, i) in diffLines" :key="i"><span :class="lineClass(line)">{{ line }}
</span></template></code></pre>
    </div>

    <!-- Footer — keyboard hints -->
    <div
      class="flex items-center justify-between border-t border-default px-3 py-1.5 text-xs text-muted"
    >
      <div class="flex items-center gap-3">
        <span v-if="!tierGate && hasDiff" class="flex items-center gap-1">
          <UKbd value="y" size="sm" /> Apply
        </span>
        <span class="flex items-center gap-1"> <UKbd value="n" size="sm" /> Discard </span>
        <span class="flex items-center gap-1"> <UKbd value="e" size="sm" /> Refine </span>
      </div>
      <button
        class="flex items-center gap-1 text-muted transition-colors hover:text-default"
        @click="onOpenInCode"
      >
        <UKbd value="o" size="sm" /> Open in CODE
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import type { CapabilityTier, TierGate } from '@shared/builder/types/proposeEdit'

// ---------------------------------------------------------------------------
// Props & emits — WS-D spec §Architecture → DiffModalProps / DiffModalEmits
// ---------------------------------------------------------------------------

const props = defineProps<{
  visible: boolean
  proposalId: string
  file: string
  rationale: string
  unifiedDiff: string
  resolvedTier: CapabilityTier
  tierGate: TierGate | null
}>()

const emit = defineEmits<{
  apply: [proposalId: string]
  discard: [proposalId: string]
  refine: [proposalId: string]
  openInCode: [proposalId: string, file: string]
  upgradeTier: [proposalId: string, newTier: CapabilityTier]
}>()

// ---------------------------------------------------------------------------
// Refs
// ---------------------------------------------------------------------------

const modalRef = ref<HTMLDivElement | null>(null)
const previousFocusEl = ref<Element | null>(null)

// ---------------------------------------------------------------------------
// Focus management — steal on open, return on close
// ---------------------------------------------------------------------------

watch(
  () => props.visible,
  async (open) => {
    if (open) {
      previousFocusEl.value = document.activeElement
      await nextTick()
      modalRef.value?.focus()
    } else {
      if (previousFocusEl.value && previousFocusEl.value instanceof HTMLElement) {
        previousFocusEl.value.focus()
      }
      previousFocusEl.value = null
    }
  }
)

// ---------------------------------------------------------------------------
// Keyboard handling
// ---------------------------------------------------------------------------

function onKeydown(e: KeyboardEvent): void {
  if (
    (e.target as HTMLElement).tagName === 'INPUT' ||
    (e.target as HTMLElement).tagName === 'TEXTAREA'
  ) {
    return
  }

  switch (e.key) {
    case 'y':
      if (!props.tierGate && hasDiff.value) {
        e.preventDefault()
        onApply()
      }
      break
    case 'n':
      e.preventDefault()
      onDiscard()
      break
    case 'Escape':
      e.preventDefault()
      onDiscard()
      break
    case 'e':
      e.preventDefault()
      onRefine()
      break
    case 'o':
      e.preventDefault()
      onOpenInCode()
      break
    case 'Enter':
      if (props.tierGate) {
        e.preventDefault()
        onUpgradeTier()
      }
      break
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function onApply(): void {
  emit('apply', props.proposalId)
}

function onDiscard(): void {
  emit('discard', props.proposalId)
}

function onRefine(): void {
  emit('refine', props.proposalId)
}

function onOpenInCode(): void {
  emit('openInCode', props.proposalId, props.file)
}

function onUpgradeTier(): void {
  if (!props.tierGate) return
  emit('upgradeTier', props.proposalId, props.tierGate.requiredTier)
}

// ---------------------------------------------------------------------------
// Diff display
// ---------------------------------------------------------------------------

const hasDiff = computed(() => props.unifiedDiff.trim().length > 0)
const diffLines = computed(() => props.unifiedDiff.split('\n'))

function lineClass(line: string): string {
  if (line.startsWith('+')) return 'text-success bg-success/10'
  if (line.startsWith('-')) return 'text-error bg-error/10'
  if (line.startsWith('@@')) return 'text-info'
  return 'text-muted'
}

// ---------------------------------------------------------------------------
// Derived display values
// ---------------------------------------------------------------------------

const fileBasename = computed(() => {
  const segments = props.file.split(/[\\/]/).filter(Boolean)
  if (segments.length >= 2) return segments.slice(-2).join('/')
  return segments[segments.length - 1] ?? props.file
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
  return map[props.resolvedTier] ?? 'neutral'
})
</script>
