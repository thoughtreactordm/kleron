<template>
  <!-- A Familiar's folded strip tile: pure FamiliarAvatar with UChip warning badge when asks > 0
       (or success dot while working), hover FamiliarPeek, and click routing to HubSideChat
       (docked on Hub, floating inside a Space). Dropped cards go to it. -->
  <UChip
    :show="!open && (presented.hasAsks || presented.expression === 'working')"
    :text="presented.hasAsks ? askCount : undefined"
    :color="presented.hasAsks ? 'warning' : 'success'"
    :size="presented.hasAsks ? 'xl' : 'sm'"
    position="top-right"
    inset
    :ui="{ base: 'ring-0 forced-color-adjust-none' }"
  >
    <PeekPopover
      :disabled="over"
      :side="side"
      :align="side === 'top' ? 'start' : 'end'"
      @peek="onPeek"
    >
      <template #default="{ triggerRef, tabClass, open: peeking, dismiss }">
        <UButton
          :ref="triggerRef"
          :aria-label="label"
          color="neutral"
          variant="ghost"
          class="fx-raised size-12 justify-center rounded-xl ring bg-default p-0 transition-[color,background-color,border-color,border-radius,box-shadow,opacity] hover:bg-[color-mix(in_oklab,var(--ui-bg-elevated)_35%,var(--ui-bg))]"
          :class="[
            peeking
              ? ''
              : active
                ? 'ring-primary/50'
                : presented.hasAsks
                  ? 'ring-warning/40'
                  : 'ring-default hover:ring-accented',
            tabClass,
            asleep && !peeking && 'opacity-50',
            over && 'bg-primary/10 ring-2 ring-primary/50'
          ]"
          :data-familiar-tile="familiar.id"
          @click="onClick(dismiss)"
          @dragenter="onDragenter"
          @dragover="onDragover"
          @dragleave="onDragleave"
          @drop="onDrop"
        >
          <FamiliarAvatar
            :look="look"
            :expression="expression"
            :size="46"
            :badge="false"
            :gaze="440"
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
import { presentFamiliarStatus } from '@renderer/composables/presentFamiliarStatus'
import { useFamiliarDrop } from '@renderer/composables/useFamiliarDrop'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'

/** How long the happy face shows after a job finishes. */
const DONE_MS = 4000

const props = defineProps<{
  familiar: SquadRosterEntry
  /** Where its hover peek opens: `right` off the strip (the default), `top` off a row. */
  side?: 'top' | 'right'
}>()
const emit = defineEmits<{ peek: [open: boolean] }>()

const sideChat = useHubSideChat()
const squadStatus = useSquadStatusStore()

const status = computed(() => squadStatus.statusFor(props.familiar.id))
// One object per Familiar: the avatar rebuilds its SVG on a new look, and a
// rebuild under the pointer between pointerdown and pointerup eats the click.
const look = computed(() => squadLook(props.familiar))
const askCount = computed(() => {
  const n = status.value?.asks.length ?? 0
  return n > 9 ? '9+' : n > 0 ? String(n) : undefined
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

const presented = computed(() =>
  presentFamiliarStatus({
    status: status.value,
    on: props.familiar.on,
    allPaused: Boolean(squadStatus.summary?.paused),
    done: done.value
  })
)

const expression = computed<FamiliarExpression>(() => presented.value.expression)
const asleep = computed(() => presented.value.expression === 'asleep')
const label = computed(() => `${props.familiar.name}, ${presented.value.label}`)

const active = computed(
  () =>
    sideChat.target.value?.kind === 'familiar' &&
    sideChat.target.value.familiarId === props.familiar.id
)

function onClick(dismiss: () => void): void {
  dismiss()
  if (active.value) {
    sideChat.close()
    return
  }
  sideChat.openFamiliar(props.familiar.id)
}

const { over, onDragenter, onDragover, onDragleave, onDrop } = useFamiliarDrop(() => props.familiar)
</script>
