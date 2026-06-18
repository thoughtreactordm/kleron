<template>
  <Teleport to="body">
    <div
      v-if="onboarding.isTourActive"
      class="fixed inset-0 z-[200] pointer-events-none"
    >
      <!-- Blur + dim everything except the highlighted element. Four panes tile
           the viewport around the spotlight so the target itself stays crisp. No
           target (e.g. the command-palette step) → no panes; the palette's own
           backdrop handles dimming. -->
      <template v-if="rect">
        <div
          class="absolute bg-black/40 backdrop-blur-sm"
          :style="paneTop"
        />
        <div
          class="absolute bg-black/40 backdrop-blur-sm"
          :style="paneBottom"
        />
        <div
          class="absolute bg-black/40 backdrop-blur-sm"
          :style="paneLeft"
        />
        <div
          class="absolute bg-black/40 backdrop-blur-sm"
          :style="paneRight"
        />
        <div
          class="absolute rounded-lg ring-2 ring-primary transition-all duration-150"
          :style="ringStyle"
        />
      </template>

      <!-- Coachmark -->
      <div
        class="absolute w-80 max-w-[calc(100vw-1rem)] pointer-events-auto"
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
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'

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
      'This is the command palette — press Ctrl+P anytime to jump to files, run commands, switch layouts, and trigger almost anything in Kleron.'
  }
]

const onboarding = useOnboardingStore()
const settingsStore = useSettingsStore()
const layoutStore = useLayoutStore()
const commandPalette = useCommandPaletteStore()

const index = ref(0)
const current = computed(() => steps[index.value])
const isLast = computed(() => index.value === steps.length - 1)

// The Kanban step should showcase the board. If the user runs the Streams view,
// switch to the board for the tour and restore their choice on exit.
const savedKanbanViewMode = ref<'board' | 'streams' | null>(null)

function showKanbanBoardForTour(): void {
  if (!settingsStore.get('workstreams.enabled')) return
  if (settingsStore.get('kanban.viewMode') !== 'streams') return
  if (savedKanbanViewMode.value === null) savedKanbanViewMode.value = 'streams'
  void settingsStore.set('kanban.viewMode', 'board')
}

function restoreKanbanViewMode(): void {
  if (savedKanbanViewMode.value === null) return
  void settingsStore.set('kanban.viewMode', savedKanbanViewMode.value)
  savedKanbanViewMode.value = null
}

interface Rect {
  top: number
  left: number
  width: number
  height: number
  bottom: number
}
const rect = ref<Rect | null>(null)

const PAD = 6

// Padded spotlight bounds, shared by the ring and the four blur panes.
const hole = computed(() => {
  const r = rect.value
  if (!r) return null
  return {
    x0: r.left - PAD,
    y0: r.top - PAD,
    x1: r.left + r.width + PAD,
    y1: r.top + r.height + PAD
  }
})

const ringStyle = computed<CSSProperties>(() => {
  const h = hole.value
  if (!h) return {}
  return {
    top: `${h.y0}px`,
    left: `${h.x0}px`,
    width: `${h.x1 - h.x0}px`,
    height: `${h.y1 - h.y0}px`
  }
})

// Four panes around the hole: top/bottom span full width, left/right fill the gap
// beside the hole. Trailing edges use inset 0 so they always reach the viewport.
const paneTop = computed<CSSProperties>(() => {
  const h = hole.value
  if (!h) return {}
  return { top: '0', left: '0', right: '0', height: `${Math.max(0, h.y0)}px` }
})
const paneBottom = computed<CSSProperties>(() => {
  const h = hole.value
  if (!h) return {}
  return { top: `${h.y1}px`, left: '0', right: '0', bottom: '0' }
})
const paneLeft = computed<CSSProperties>(() => {
  const h = hole.value
  if (!h) return {}
  return {
    top: `${h.y0}px`,
    left: '0',
    width: `${Math.max(0, h.x0)}px`,
    height: `${h.y1 - h.y0}px`
  }
})
const paneRight = computed<CSSProperties>(() => {
  const h = hole.value
  if (!h) return {}
  return { top: `${h.y0}px`, left: `${h.x1}px`, right: '0', height: `${h.y1 - h.y0}px` }
})

// Position the coachmark *beside* the spotlighted element so it never covers it:
// prefer right, then left, then below, then above. When nothing fits (a large or
// centered target), dock to the viewport corner opposite the target. No target →
// bottom-center, out of the way.
const CARD_W = 320
const CARD_H = 190
const GAP = 14
const MARGIN = 8

const cardStyle = computed<CSSProperties>(() => {
  const r = rect.value
  const vw = window.innerWidth
  const vh = window.innerHeight
  if (!r) {
    return { bottom: '24px', left: '50%', transform: 'translateX(-50%)' }
  }
  const clampTop = (t: number): number => Math.min(Math.max(MARGIN, t), vh - CARD_H - MARGIN)
  const clampLeft = (l: number): number => Math.min(Math.max(MARGIN, l), vw - CARD_W - MARGIN)
  const midTop = clampTop(r.top + r.height / 2 - CARD_H / 2)
  const midLeft = clampLeft(r.left + r.width / 2 - CARD_W / 2)

  if (vw - r.left - r.width >= CARD_W + GAP + MARGIN) {
    return { top: `${midTop}px`, left: `${r.left + r.width + GAP}px` }
  }
  if (r.left >= CARD_W + GAP + MARGIN) {
    return { top: `${midTop}px`, left: `${r.left - GAP - CARD_W}px` }
  }
  if (vh - r.bottom >= CARD_H + GAP + MARGIN) {
    return { top: `${r.bottom + GAP}px`, left: `${midLeft}px` }
  }
  if (r.top >= CARD_H + GAP + MARGIN) {
    return { top: `${r.top - GAP - CARD_H}px`, left: `${midLeft}px` }
  }
  // Nothing fits beside — dock to the corner opposite the target's center.
  const cx = r.left + r.width / 2
  const cy = r.top + r.height / 2
  const corner: CSSProperties = {}
  if (cy < vh / 2) corner.bottom = '24px'
  else corner.top = '24px'
  if (cx < vw / 2) corner.right = '24px'
  else corner.left = '24px'
  return corner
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
  // The command-palette step actually opens the palette; other steps close it.
  if (current.value.id === 'palette') commandPalette.open('command')
  else commandPalette.close()
  if (current.value.id === 'kanban') showKanbanBoardForTour()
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
  commandPalette.close()
  restoreKanbanViewMode()
  void settingsStore.set('onboarding.tourShown', true)
  onboarding.endTour()
}

function onKeydown(e: KeyboardEvent): void {
  if (!onboarding.isTourActive) return
  if (e.key === 'Escape') {
    e.preventDefault()
    end()
    return
  }
  // Don't hijack arrows while the user is typing (e.g. in the open palette).
  const el = document.activeElement as HTMLElement | null
  const typing =
    !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
  if (typing) return
  if (e.key === 'ArrowRight') {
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

// immediate: the tour can already be active when this component mounts (App.vue
// starts it during onMounted, before the appReady gate renders FeatureTour).
watch(
  () => onboarding.isTourActive,
  (active) => {
    if (active) {
      index.value = 0
      savedKanbanViewMode.value = null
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
  },
  { immediate: true }
)

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', onReflow)
  window.removeEventListener('scroll', onReflow, true)
})
</script>
