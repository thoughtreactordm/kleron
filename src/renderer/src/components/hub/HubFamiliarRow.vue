<template>
  <!-- Tactile Familiar card in the expanded Hub Left Strip: 46px live FamiliarAvatar with wide
       cursor gaze, wrapped with a warning UChip when asks > 0, name, and 1-line status from
       presentFamiliarStatus. Uses fx-card + bg-default + ring so TabJoinSeam peeks align cleanly. -->
  <li>
    <PeekPopover
      side="right"
      align="end"
      :disabled="over"
    >
      <template #default="{ triggerRef, tabClass, open: peeking, dismiss }">
        <UButton
          :ref="triggerRef"
          :aria-label="`${familiar.name}, ${presented.label}`"
          color="neutral"
          variant="ghost"
          class="fx-card w-full justify-start gap-3 rounded-xl ring bg-default px-2.5 py-2 text-start transition-[color,background-color,border-color,border-radius,box-shadow,opacity] hover:bg-[color-mix(in_oklab,var(--ui-bg-elevated)_35%,var(--ui-bg))]"
          :class="[
            peeking
              ? ''
              : active
                ? 'ring-primary/50'
                : presented.hasAsks
                  ? 'ring-warning/40'
                  : 'ring-default hover:ring-accented',
            tabClass,
            presented.expression === 'asleep' && !peeking && 'opacity-70',
            over && 'bg-primary/10 ring-2 ring-primary/50'
          ]"
          :data-familiar-row="familiar.id"
          @click="onClick(dismiss)"
          @dragenter="onDragenter"
          @dragover="onDragover"
          @dragleave="onDragleave"
          @drop="onDrop"
        >
          <UChip
            :show="presented.hasAsks"
            :text="askBadge"
            color="warning"
            size="md"
            position="top-right"
            inset
            :ui="{ base: 'ring-0 forced-color-adjust-none' }"
          >
            <FamiliarAvatar
              :look="look"
              :expression="presented.expression"
              :size="46"
              :badge="false"
              :gaze="440"
              :seed="familiar.id"
            />
          </UChip>
          <span class="min-w-0 flex-1">
            <span class="block truncate type-item-title text-highlighted">
              {{ familiar.name }}
            </span>
            <span
              class="block truncate text-xs"
              :class="toneClass"
              :data-familiar-row-status="familiar.id"
            >
              {{ presented.label }}
            </span>
          </span>
        </UButton>
      </template>

      <template #body>
        <FamiliarPeek
          :familiar="familiar"
          :status="status"
          :expression="presented.expression"
          :done="done"
        />
      </template>
    </PeekPopover>
  </li>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import PeekPopover from './PeekPopover.vue'
import FamiliarPeek from './FamiliarPeek.vue'
import {
  familiarToneTextClass,
  presentFamiliarStatus
} from '@renderer/composables/presentFamiliarStatus'
import { useFamiliarDrop } from '@renderer/composables/useFamiliarDrop'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'

const DONE_MS = 4000

const props = defineProps<{ familiar: SquadRosterEntry }>()

const sideChat = useHubSideChat()
const squadStatus = useSquadStatusStore()

const status = computed(() => squadStatus.statusFor(props.familiar.id))
const look = computed(() => squadLook(props.familiar))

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

const toneClass = computed(() => familiarToneTextClass(presented.value.tone))

const askBadge = computed(() => {
  const n = status.value?.asks.length ?? 0
  return n > 9 ? '9+' : n > 0 ? String(n) : undefined
})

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
