<template>
  <Teleport to="body">
    <div
      v-if="onboarding.isTourActive"
      class="fixed inset-0 z-[200]"
    >
      <!-- Spotlight: a transparent cut-out over the target, dimming everything
           else via a huge box-shadow. Falls back to a full dim when the target
           isn't on screen (e.g. its panel is closed or no project is open). -->
      <div
        v-if="rect"
        class="absolute rounded-lg ring-2 ring-primary transition-all duration-200"
        :style="holeStyle"
      />
      <div
        v-else
        class="absolute inset-0 bg-black/55"
      />

      <!-- Coachmark -->
      <div
        class="absolute w-80 max-w-[calc(100vw-1rem)]"
        :style="cardStyle"
      >
        <div class="rounded-lg border border-default bg-default p-4 shadow-lg space-y-3">
          <div class="flex items-center gap-2">
            <UIcon
              :name="current.icon"
              class="size-5 shrink-0 text-primary"
            />
            <p class="type-item-title text-default">{{ current.title }}</p>
          </div>
          <p class="text-sm text-muted">{{ current.description }}</p>
          <div class="flex items-center justify-between pt-1">
            <p class="text-xs text-muted">{{ index + 1 }} / {{ steps.length }}</p>
            <div class="flex items-center gap-2">
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                label="Skip"
                @click="end"
              />
              <UButton
                v-if="index > 0"
                size="xs"
                variant="soft"
                color="neutral"
                icon="i-lucide-arrow-left"
                label="Back"
                @click="prev"
              />
              <UButton
                size="xs"
                :icon="isLast ? 'i-lucide-check' : undefined"
                :trailing-icon="isLast ? undefined : 'i-lucide-arrow-right'"
                :label="isLast ? 'Done' : 'Next'"
                @click="nextOrDone"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch, onUnmounted, type CSSProperties } from 'vue'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsStore } from '@renderer/stores/settings'
import { useLayoutStore, dockviewApi } from '@renderer/stores/layout'

interface TourStep {
  id: string
  /** data-tour-id of the element to spotlight; omit to show a centered coachmark. */
  tourId?: string
  /** Panel to open/focus on enter so the spotlight has something to highlight. */
  panel?: string
  icon: string
  title: string
  description: string
}

const steps: TourStep[] = [
  {
    id: 'chat',
    tourId: 'chat',
    panel: 'chat',
    icon: 'i-lucide-messages-square',
    title: 'Chat',
    description:
      'The center of Kleron. Drive agents in natural language — they orchestrate terminals, edits, and tasks from here.'
  },
  {
    id: 'agents',
    tourId: 'agents',
    panel: 'agents',
    icon: 'i-lucide-bot',
    title: 'Agents',
    description:
      'Watch every running agent — live status, output, and the conversation each one is bound to.'
  },
  {
    id: 'kanban',
    tourId: 'kanban',
    panel: 'kanban',
    icon: 'i-lucide-layout-dashboard',
    title: 'Kanban',
    description:
      'Plan and track work as cards. Kick a card off to an agent and it moves across the board as work progresses.'
  },
  {
    id: 'wiki',
    tourId: 'wiki',
    panel: 'wiki',
    icon: 'i-lucide-book-open-text',
    title: 'Wiki',
    description:
      'An Obsidian-compatible, git-tracked knowledge base. Specs here become the source of truth agents work from.'
  },
  {
    id: 'palette',
    icon: 'i-lucide-command',
    title: 'Command Palette',
    description:
      'Press Ctrl+P anytime to jump to files, run commands, switch layouts, and trigger almost anything in Kleron.'
  }
]

const onboarding = useOnboardingStore()
const settingsStore = useSettingsStore()
const layoutStore = useLayoutStore()

const index = ref(0)
const current = computed(() => steps[index.value])
const isLast = computed(() => index.value === steps.length - 1)

interface Rect {
  top: number
  left: number
  width: number
  height: number
  bottom: number
}
const rect = ref<Rect | null>(null)

const PAD = 6

const holeStyle = computed<CSSProperties>(() => {
  const r = rect.value
  if (!r) return {}
  return {
    top: `${r.top - PAD}px`,
    left: `${r.left - PAD}px`,
    width: `${r.width + PAD * 2}px`,
    height: `${r.height + PAD * 2}px`,
    boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.55)'
  }
})

// Position the coachmark: below the target if there's room, else above; centered
// horizontally on the target and clamped to the viewport. No target → centered.
const cardStyle = computed<CSSProperties>(() => {
  const r = rect.value
  if (!r) {
    return { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }
  }
  const CARD_W = 320
  const CARD_H = 180
  const vw = window.innerWidth
  const vh = window.innerHeight
  const below = r.bottom + 12
  const placeBelow = below + CARD_H < vh
  const top = placeBelow ? below : Math.max(8, r.top - 12 - CARD_H)
  const left = Math.min(Math.max(8, r.left + r.width / 2 - CARD_W / 2), vw - CARD_W - 8)
  return { top: `${top}px`, left: `${left}px` }
})

function readRect(): void {
  const id = current.value.tourId
  const el = id ? document.querySelector<HTMLElement>(`[data-tour-id="${id}"]`) : null
  if (!el) {
    rect.value = null
    return
  }
  const r = el.getBoundingClientRect()
  // A zero-size / off-screen element is treated as absent → centered fallback.
  if (r.width === 0 || r.height === 0) {
    rect.value = null
    return
  }
  rect.value = { top: r.top, left: r.left, width: r.width, height: r.height, bottom: r.bottom }
}

/** Open/focus the step's panel (if any) so the spotlight has a live target. */
function ensurePanel(panelId?: string): void {
  if (!panelId) return
  const api = dockviewApi.value
  if (!api) return
  if (!api.getPanel(panelId)) layoutStore.togglePanel(panelId)
  else api.getPanel(panelId)?.focus()
}

async function enterStep(): Promise<void> {
  ensurePanel(current.value.panel)
  rect.value = null
  // Let Dockview mount/focus the panel, then measure. Two frames + a short
  // settle covers most panel-open animations without a visible jump.
  await nextTick()
  await new Promise((r) => requestAnimationFrame(() => r(null)))
  readRect()
  setTimeout(readRect, 180)
}

function nextOrDone(): void {
  if (isLast.value) {
    end()
    return
  }
  index.value++
  void enterStep()
}

function prev(): void {
  if (index.value === 0) return
  index.value--
  void enterStep()
}

/** Exit the tour (Skip / Esc / Done) and mark it shown so it won't auto-start. */
function end(): void {
  void settingsStore.set('onboarding.tourShown', true)
  onboarding.endTour()
}

function onKeydown(e: KeyboardEvent): void {
  if (!onboarding.isTourActive) return
  if (e.key === 'Escape') {
    e.preventDefault()
    end()
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    nextOrDone()
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    prev()
  }
}

function onReflow(): void {
  if (onboarding.isTourActive) readRect()
}

watch(
  () => onboarding.isTourActive,
  (active) => {
    if (active) {
      index.value = 0
      window.addEventListener('keydown', onKeydown, true)
      window.addEventListener('resize', onReflow)
      window.addEventListener('scroll', onReflow, true)
      void enterStep()
    } else {
      window.removeEventListener('keydown', onKeydown, true)
      window.removeEventListener('resize', onReflow)
      window.removeEventListener('scroll', onReflow, true)
      rect.value = null
    }
  }
)

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', onReflow)
  window.removeEventListener('scroll', onReflow, true)
})
</script>
