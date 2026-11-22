<template>
  <!-- A Familiar's strip tile (spec-familiar-squad R24, U6), shaped like a
       SpaceTile: a success dot while it works, a warning count when it needs
       you, dimmed and asleep while it waits or is paused or off, and a brief
       happy face when a job finishes. Hover peeks (U1). A click opens its
       thread: over your space in a popover (U13), or in the Hub when you're
       there. A dropped card is handed to it (R9). -->
  <UChip
    :show="!open && (state === 'working' || state === 'needs-you')"
    :text="state === 'needs-you' ? askCount : undefined"
    :color="state === 'needs-you' ? 'warning' : 'success'"
    :size="state === 'needs-you' ? 'xl' : 'sm'"
    position="top-right"
    inset
    :ui="{ base: 'ring-0' }"
  >
    <PeekPopover
      :disabled="over || threadOpen"
      @peek="onPeek"
    >
      <template #default="{ triggerRef, tabClass }">
        <UButton
          :ref="(el) => setTile(el, triggerRef)"
          :aria-label="label"
          color="neutral"
          variant="ghost"
          class="size-10 justify-center rounded-lg p-0 transition-[box-shadow,background-color,opacity]"
          :class="[
            tabClass,
            asleep && !open && 'opacity-50',
            over && 'bg-primary/10 ring-2 ring-primary/50'
          ]"
          @click="onClick"
          @dragenter="onDragenter"
          @dragover="onDragover"
          @dragleave="onDragleave"
          @drop="onDrop"
        >
          <FamiliarAvatar
            :look="squadLook(familiar)"
            :expression="expression"
            :size="30"
            :badge="false"
          />
        </UButton>
      </template>

      <template #body>
        <FamiliarPeek
          :familiar="familiar"
          :status="status"
          :expression="expression"
          :done="done"
        />
      </template>
    </PeekPopover>

    <UPopover
      v-model:open="threadOpen"
      :reference="tile ?? undefined"
      :content="{
        side: 'right',
        align: 'start',
        sideOffset: 8,
        onPointerDownOutside: keepOnTileClick,
        onFocusOutside: keepOnTileClick
      }"
    >
      <template #content>
        <FamiliarThreadPopover
          v-if="threadId"
          :familiar="familiar"
          :status="status"
          :expression="expression"
          :done="done"
          :thread-id="threadId"
          @close="threadOpen = false"
        />
      </template>
    </UPopover>
  </UChip>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch, type ComponentPublicInstance } from 'vue'
import { KANBAN_CARD_MIME, type KanbanCardDragPayload } from '@shared/kanban'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import PeekPopover from './PeekPopover.vue'
import FamiliarPeek from './FamiliarPeek.vue'
import FamiliarThreadPopover from './FamiliarThreadPopover.vue'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadBoardStore } from '@renderer/stores/squadBoard'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

/** How long the happy face shows after a job finishes. */
const DONE_MS = 4000

const props = defineProps<{ familiar: SquadRosterEntry }>()
const emit = defineEmits<{ peek: [open: boolean] }>()

const threads = useSquadThreads()
const strip = useSpacesStrip()
const squadStatus = useSquadStatusStore()
const squadBoard = useSquadBoardStore()

const status = computed(() => squadStatus.statusFor(props.familiar.id))
const state = computed(() => (props.familiar.on ? (status.value?.state ?? 'idle') : 'off'))
const askCount = computed(() => {
  const n = status.value?.asks.length ?? 0
  return n > 9 ? '9+' : n
})

const open = ref(false)
function onPeek(value: boolean): void {
  open.value = value
  emit('peek', value)
}

// The happy face: a job that finished while you watched, for a moment.
const done = ref(false)
let doneTimer: ReturnType<typeof setTimeout> | null = null
watch(
  () => status.value?.lastFinishedAt ?? null,
  (at, before) => {
    if (at === null || at === before || Date.now() - at > DONE_MS) return
    done.value = true
    if (doneTimer) clearTimeout(doneTimer)
    doneTimer = setTimeout(() => (done.value = false), DONE_MS - (Date.now() - at))
  },
  { immediate: true }
)
onUnmounted(() => {
  if (doneTimer) clearTimeout(doneTimer)
})

const asleep = computed(
  () => state.value === 'waiting' || state.value === 'paused' || state.value === 'off'
)

const expression = computed((): FamiliarExpression => {
  if (state.value === 'needs-you') return 'needs'
  if (done.value) return 'done'
  if (state.value === 'working') return 'working'
  return asleep.value ? 'asleep' : 'idle'
})

const label = computed(() => {
  const what = done.value
    ? 'just finished'
    : {
        off: 'switched off',
        idle: 'idle',
        working: status.value?.job ? `working on ${status.value.job.title}` : 'working',
        'needs-you': `needs you (${status.value?.asks.length ?? 0})`,
        waiting: status.value?.waitReason ?? 'waiting',
        paused: 'paused'
      }[state.value]
  return `${props.familiar.name}, ${what}`
})

// ── Click: its thread (U13, U21) ─────────────────────────────────────────────

type ElRef = Element | ComponentPublicInstance | null
const tile = ref<HTMLElement | null>(null)
function setTile(el: ElRef, triggerRef: (el: ElRef) => void): void {
  triggerRef(el)
  tile.value =
    el instanceof HTMLElement ? el : ((el as ComponentPublicInstance | null)?.$el ?? null)
}

const threadOpen = ref(false)
const threadId = ref<string | null>(null)

async function onClick(): Promise<void> {
  // At the Hub the thread is right there.
  if (strip.atHub.value) {
    // openThread reports its own failures.
    await threads.openThread(props.familiar.id)
    return
  }
  if (threadOpen.value) {
    threadOpen.value = false
    return
  }
  try {
    threadId.value = await threads.ensureThread(props.familiar.id)
    threadOpen.value = true
  } catch (error) {
    notifyError({ title: `Couldn't open ${props.familiar.name}'s thread`, error })
  }
}

/** A click on the tile toggles the popover itself, rather than dismissing it first. */
function keepOnTileClick(e: Event): void {
  const target = (e as CustomEvent<{ originalEvent: Event }>).detail?.originalEvent?.target
  if (target instanceof Node && tile.value?.contains(target)) e.preventDefault()
}

// Going to the Hub or another space leaves it behind (Open thread in the Hub, Open job).
watch([() => strip.atHub.value, () => strip.currentId.value], () => {
  threadOpen.value = false
})

// ── Drop a card to hand it over (R9) ─────────────────────────────────────────

const over = ref(false)
let depth = 0
const carries = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)

function onDragenter(e: DragEvent): void {
  if (!carries(e)) return
  e.preventDefault()
  depth++
  over.value = true
}

function onDragover(e: DragEvent): void {
  if (!carries(e)) return
  e.preventDefault()
  e.dataTransfer!.dropEffect = 'move'
}

function onDragleave(): void {
  depth = Math.max(0, depth - 1)
  if (!depth) over.value = false
}

async function onDrop(e: DragEvent): Promise<void> {
  depth = 0
  over.value = false
  const raw = e.dataTransfer?.getData(KANBAN_CARD_MIME)
  if (!raw) return
  e.preventDefault()
  try {
    const payload = JSON.parse(raw) as KanbanCardDragPayload
    await squadBoard.assign(payload.taskIds ?? [payload.taskId], props.familiar.id)
  } catch (error) {
    notifyError({
      title: `Couldn't hand that card to ${props.familiar.name}`,
      error,
      description: 'Try the drop again, or move the card to Agent To Do to have it routed.'
    })
  }
}
</script>
