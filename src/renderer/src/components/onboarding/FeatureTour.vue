<template>
  <Teleport to="body">
    <div
      v-if="onboarding.isTourActive"
      class="fixed inset-0 z-[200] pointer-events-none"
    >
      <!-- Dim everything except the highlighted element with one seamless layer
           (a box-shadow cut-out, so no pane seams). The dim matches Nuxt UI's
           modal overlay (bg-elevated/75) so there's no jank when the command-
           palette step opens its own overlay. No target → no dim; the palette's
           own overlay handles it. -->
      <template v-if="rect">
        <div
          class="absolute rounded-lg transition-all duration-150"
          :style="dimStyle"
        />
        <div
          class="absolute rounded-lg ring-2 ring-primary transition-all duration-150"
          :style="rectStyle"
        />
      </template>

      <!-- Coachmark -->
      <div
        ref="cardRef"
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
import { storeToRefs } from 'pinia'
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

// The chat step is spotlighted by the `data-tour-id="chat"` layout attribute on
// any mounted ChatPanel, so it resolves in both modes. Its framing is adapted,
// though: Chat Mode has a privileged center zone; Editor/Agent Mode does not, so
// the "center of Kleron" language would be wrong there (WS17-5).
const steps = computed<TourStep[]>(() => [
  {
    id: 'chat',
    tourId: 'chat',
    panel: 'chat',
    icon: 'i-lucide-messages-square',
    title: 'Chat',
    description:
      workspaceMode.value === 'editor'
        ? 'Conversations live in panels you can place, split, and pop out anywhere — there is no fixed center. Drive agents in natural language and run several side by side.'
        : 'The center of Kleron. Drive agents in natural language — they orchestrate terminals, edits, and tasks from here.'
  },
  {
    id: 'chat-bar',
    tourId: 'chat-bar',
    panel: 'chat',
    icon: 'i-lucide-sliders-horizontal',
    title: 'The Command Bar',
    description:
      'Everything for a turn lives here: pin files, selections, and cards as context, swap the agent/model, and set reasoning effort. FAFO runs the agent on your current branch with no worktree; Fresh mode starts a brand-new conversation on every send.'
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
])

const onboarding = useOnboardingStore()
const settingsStore = useSettingsStore()
const layoutStore = useLayoutStore()
const { workspaceMode } = storeToRefs(layoutStore)
const commandPalette = useCommandPaletteStore()

const index = ref(0)
const current = computed(() => steps.value[index.value])
const isLast = computed(() => index.value === steps.value.length - 1)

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

// Matches Nuxt UI's modal overlay (bg-elevated/75) so the dim level is identical
// before and after the command-palette step opens its own overlay.
const DIM = 'color-mix(in oklab, var(--ui-bg-elevated) 75%, transparent)'

// Padded spotlight bounds.
const rectStyle = computed<CSSProperties>(() => {
  const r = rect.value
  if (!r) return {}
  return {
    top: `${r.top - PAD}px`,
    left: `${r.left - PAD}px`,
    width: `${r.width + PAD * 2}px`,
    height: `${r.height + PAD * 2}px`
  }
})

// One seamless dim: a transparent cut-out over the target whose huge box-shadow
// fills the rest of the viewport — no pane seams.
const dimStyle = computed<CSSProperties>(() => {
  if (!rect.value) return {}
  return { ...rectStyle.value, boxShadow: `0 0 0 9999px ${DIM}` }
})

// Position the coachmark *beside* the spotlighted element so it never covers it:
// prefer right, then left, then below, then above. When nothing fits (a large or
// centered target), dock to the viewport corner opposite the target. No target →
// bottom-center, out of the way.
const CARD_W = 320
const GAP = 14
const MARGIN = 8

// Measured card height — the copy length varies per step, so a fixed estimate
// under-reserves vertical space and clips tall cards. Defaults until measured.
const cardRef = ref<HTMLElement | null>(null)
const cardH = ref(190)

function measureCard(): void {
  if (cardRef.value) cardH.value = cardRef.value.offsetHeight
}

const cardStyle = computed<CSSProperties>(() => {
  const r = rect.value
  const vw = window.innerWidth
  const vh = window.innerHeight
  const ch = cardH.value
  if (!r) {
    return { bottom: '24px', left: '50%', transform: 'translateX(-50%)' }
  }
  const clampTop = (t: number): number => Math.min(Math.max(MARGIN, t), vh - ch - MARGIN)
  const clampLeft = (l: number): number => Math.min(Math.max(MARGIN, l), vw - CARD_W - MARGIN)
  const midTop = clampTop(r.top + r.height / 2 - ch / 2)
  const midLeft = clampLeft(r.left + r.width / 2 - CARD_W / 2)

  if (vw - r.left - r.width >= CARD_W + GAP + MARGIN) {
    return { top: `${midTop}px`, left: `${r.left + r.width + GAP}px` }
  }
  if (r.left >= CARD_W + GAP + MARGIN) {
    return { top: `${midTop}px`, left: `${r.left - GAP - CARD_W}px` }
  }
  if (vh - r.bottom >= ch + GAP + MARGIN) {
    return { top: `${r.bottom + GAP}px`, left: `${midLeft}px` }
  }
  if (r.top >= ch + GAP + MARGIN) {
    return { top: `${r.top - GAP - ch}px`, left: `${midLeft}px` }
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
  if (panelId === 'chat') {
    // Target the chat-zone role via data-tour-id="chat" on ChatPanel. Open a
    // conversation panel so the spotlight has something to highlight in either
    // mode — Editor Mode has no protected zone, but a mounted chat panel still
    // carries the tour attribute.
    void layoutStore.launchConversation()
    return
  }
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
  measureCard()
  await new Promise((r) => requestAnimationFrame(() => r(null)))
  measureCard()
  readRect()
  setTimeout(() => {
    measureCard()
    readRect()
  }, 180)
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

/** Exit the tour (Skip / Esc / Done): restore state, mark shown so it won't re-fire, and close. */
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
  if (!onboarding.isTourActive) return
  measureCard()
  readRect()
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
