<template>
  <!-- A Familiar's strip tile (spec-familiar-squad R24, U6), shaped like a
       SpaceTile: a success dot while it works, a warning count when it needs
       you, dimmed and asleep while it waits or is paused or off, and a brief
       happy face when a job finishes. Hover peeks (U1). A click opens its
       thread: over your space in a popover (U13), or in the Hub when you're
       there. A dropped card is handed to it (R9). -->
  <UChip
    :show="!sheetOpen && (state === 'working' || state === 'needs-you')"
    :text="state === 'needs-you' ? askCount : undefined"
    :color="state === 'needs-you' ? 'warning' : 'success'"
    :size="state === 'needs-you' ? 'xl' : 'sm'"
    position="top-right"
    inset
    :ui="{ base: 'ring-0 forced-color-adjust-none' }"
  >
    <PeekPopover
      v-model:pinned="threadOpen"
      :disabled="over"
      :side="side"
      :align="side === 'top' ? 'start' : 'end'"
      @peek="onPeek"
    >
      <template #default="{ triggerRef, tabClass }">
        <UButton
          :ref="triggerRef"
          :aria-label="label"
          color="neutral"
          variant="ghost"
          class="fx-raised size-12 justify-center rounded-xl p-0 transition-[box-shadow,background-color,opacity] hover:bg-default active:bg-default hover:ring hover:ring-default"
          :class="[
            tabClass,
            asleep && !sheetOpen && 'opacity-50 hover:opacity-100 focus-visible:opacity-100',
            over && 'bg-primary/10 ring-2 ring-primary/50'
          ]"
          @click="onClick"
          @dragenter="onDragenter"
          @dragover="onDragover"
          @dragleave="onDragleave"
          @drop="onDrop"
        >
          <FamiliarAvatar
            :look="look"
            :expression="expression"
            :size="44"
            :badge="false"
            :gaze="160"
            :seed="familiar.id"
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

      <template #pinned>
        <FamiliarThreadPopover
          v-if="threadId"
          :familiar="familiar"
          :status="status"
          :expression="expression"
          :done="done"
          :thread-id="threadId"
          :side="side"
          @close="threadOpen = false"
        />
      </template>
    </PeekPopover>
  </UChip>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import PeekPopover from './PeekPopover.vue'
import FamiliarPeek from './FamiliarPeek.vue'
import FamiliarThreadPopover from './FamiliarThreadPopover.vue'
import { useFamiliarDrop } from '@renderer/composables/useFamiliarDrop'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { squadExpression, squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

/** How long the happy face shows after a job finishes. */
const DONE_MS = 4000

const props = defineProps<{
  familiar: SquadRosterEntry
  /** Where its sheets open: `right` off the strip (the default), `top` off a row. */
  side?: 'top' | 'right'
}>()
const emit = defineEmits<{ peek: [open: boolean] }>()

const threads = useSquadThreads()
const strip = useSpacesStrip()
const squadStatus = useSquadStatusStore()

const status = computed(() => squadStatus.statusFor(props.familiar.id))
// One object per Familiar: the avatar rebuilds its SVG on a new look, and a
// rebuild under the pointer between pointerdown and pointerup eats the click.
const look = computed(() => squadLook(props.familiar))
const state = computed(() => (props.familiar.on ? (status.value?.state ?? 'idle') : 'off'))
const askCount = computed(() => {
  const n = status.value?.asks.length ?? 0
  return n > 9 ? '9+' : n
})

/** The hover peek is open. */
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

const expression = computed((): FamiliarExpression => squadExpression(state.value, done.value))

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

const threadOpen = ref(false)
/** Either sheet hangs off the tile, which turns into its tab. */
const sheetOpen = computed(() => open.value || threadOpen.value)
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

// Going to the Hub or another space leaves it behind (Open thread in the Hub, Open job).
watch([() => strip.atHub.value, () => strip.currentId.value], () => {
  threadOpen.value = false
})

// ── Drop a card to hand it over (R9) ─────────────────────────────────────────

const { over, onDragenter, onDragover, onDragleave, onDrop } = useFamiliarDrop(() => props.familiar)
</script>
