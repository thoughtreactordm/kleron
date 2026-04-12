<template>
  <!--
    Phase X — WS-D — DiffModal

    Floating, draggable, keyboard-driven diff modal. This is the UX bet
    (charter §6.5). The entire Phase X thesis rides on whether users love it.

    Props/emits follow the contract in WS-D spec §Architecture → DiffModalProps.
    Keyboard shortcuts are captured at the modal level, stealing focus from the
    canvas while open and returning it on close.

    Position is a single global slot persisted to settings.json — not per-file,
    not per-worktree. Users build muscle memory around where it lives.
  -->
  <Teleport to="body">
    <div
      v-if="visible"
      ref="modalRef"
      class="fixed z-50 flex max-h-[80vh] w-[520px] flex-col rounded-lg border border-default bg-default shadow-xl"
      :style="positionStyle"
      role="dialog"
      aria-modal="true"
      aria-label="Diff review"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <!-- Header — draggable -->
      <div
        class="flex cursor-move items-center gap-2 border-b border-default px-3 py-2 select-none"
        @pointerdown="onDragStart"
      >
        <UIcon name="i-lucide-file-diff" class="size-4 shrink-0 text-primary" />
        <span class="min-w-0 flex-1 truncate font-mono text-xs text-default">{{
          fileBasename
        }}</span>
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
        <pre
          class="p-3 font-mono text-xs leading-relaxed"
        ><code><template v-for="(line, i) in diffLines" :key="i"><span :class="lineClass(line)">{{ line }}
</span></template></code></pre>
      </div>

      <!-- Footer — keyboard hints -->
      <div
        class="flex items-center justify-between border-t border-default px-3 py-1.5 text-xs text-muted"
      >
        <div class="flex items-center gap-3">
          <span v-if="!tierGate" class="flex items-center gap-1">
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
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch, nextTick, onUnmounted } from 'vue'
import type { CapabilityTier, TierGate } from '@shared/builder/types/proposeEdit'
import { useDiffModalPosition } from '@renderer/composables/builder/useDiffModalPosition'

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
  positionChanged: [position: { x: number; y: number }]
}>()

// ---------------------------------------------------------------------------
// Refs
// ---------------------------------------------------------------------------

const modalRef = ref<HTMLDivElement | null>(null)
const previousFocusEl = ref<Element | null>(null)

// ---------------------------------------------------------------------------
// Position persistence
// ---------------------------------------------------------------------------

const {
  position,
  hasStoredPosition,
  update: updatePosition,
  flush: flushPosition
} = useDiffModalPosition()

const positionStyle = computed(() => {
  if (!hasStoredPosition()) {
    // Center — handled by the watcher on visible that measures after mount
    return { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }
  }
  return {
    top: `${position.value.y}px`,
    left: `${position.value.x}px`
  }
})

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
      // If no stored position, center based on actual dimensions then persist
      if (!hasStoredPosition() && modalRef.value) {
        const rect = modalRef.value.getBoundingClientRect()
        const x = Math.round((window.innerWidth - rect.width) / 2)
        const y = Math.round((window.innerHeight - rect.height) / 2)
        updatePosition(x, y)
      }
    } else {
      flushPosition()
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
  // Ignore when typing in an input (shouldn't happen, but defense in depth)
  if (
    (e.target as HTMLElement).tagName === 'INPUT' ||
    (e.target as HTMLElement).tagName === 'TEXTAREA'
  ) {
    return
  }

  switch (e.key) {
    case 'y':
      if (!props.tierGate) {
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
// Drag handling
// ---------------------------------------------------------------------------

let dragStartX = 0
let dragStartY = 0
let dragStartPosX = 0
let dragStartPosY = 0
let isDragging = false

function onDragStart(e: PointerEvent): void {
  if (!modalRef.value) return
  isDragging = true
  dragStartX = e.clientX
  dragStartY = e.clientY

  const rect = modalRef.value.getBoundingClientRect()
  dragStartPosX = rect.left
  dragStartPosY = rect.top
  ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  document.addEventListener('pointermove', onDragMove)
  document.addEventListener('pointerup', onDragEnd)
}

function onDragMove(e: PointerEvent): void {
  if (!isDragging) return
  const dx = e.clientX - dragStartX
  const dy = e.clientY - dragStartY
  const newX = Math.max(0, dragStartPosX + dx)
  const newY = Math.max(0, dragStartPosY + dy)
  updatePosition(newX, newY)
  emit('positionChanged', { x: newX, y: newY })
}

function onDragEnd(): void {
  isDragging = false
  document.removeEventListener('pointermove', onDragMove)
  document.removeEventListener('pointerup', onDragEnd)
}

onUnmounted(() => {
  document.removeEventListener('pointermove', onDragMove)
  document.removeEventListener('pointerup', onDragEnd)
})

// ---------------------------------------------------------------------------
// Diff display
// ---------------------------------------------------------------------------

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
