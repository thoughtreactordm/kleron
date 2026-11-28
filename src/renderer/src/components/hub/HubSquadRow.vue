<template>
  <!-- A Familiar's line in the Squad box (spec-familiar-squad U3), working like
       its strip tile: hover peeks (U1), a click shows its thread in the Hub,
       and a dropped card is handed to it (R9). The row turns into the peek's
       tab, reaching out to a sheet hung clear of the Squad box's left edge. -->
  <li>
    <PeekPopover
      side="left"
      :disabled="over"
    >
      <template #default="{ triggerRef, tabClass }">
        <UButton
          :ref="triggerRef"
          :aria-label="`Open ${familiar.name}'s thread, ${doing}`"
          color="neutral"
          variant="ghost"
          class="w-full gap-2 rounded-md px-1.5 py-1 text-start"
          :class="[tabClass, over && 'bg-primary/10 ring-2 ring-primary/50']"
          @click="threads.openThread(familiar.id)"
          @dragenter="onDragenter"
          @dragover="onDragover"
          @dragleave="onDragleave"
          @drop="onDrop"
        >
          <FamiliarAvatar
            :look="look"
            :expression="expression"
            :size="20"
            :badge="false"
          />
          <span class="text-sm font-medium text-highlighted">{{ familiar.name }}</span>
          <span class="type-supporting min-w-0 flex-1 truncate text-muted">{{ doing }}</span>
        </UButton>
      </template>

      <template #body>
        <FamiliarPeek
          :familiar="familiar"
          :status="status"
          :expression="expression"
          :done="false"
        />
      </template>
    </PeekPopover>
  </li>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import PeekPopover from './PeekPopover.vue'
import FamiliarPeek from './FamiliarPeek.vue'
import { useFamiliarDrop } from '@renderer/composables/useFamiliarDrop'
import { squadExpression, squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'

const props = defineProps<{ familiar: SquadRosterEntry }>()

const threads = useSquadThreads()
const squad = useSquadStatusStore()

const status = computed(() => squad.statusFor(props.familiar.id))
const state = computed(() => status.value?.state ?? 'idle')
// squadLook is memoized: a fresh look per render would rebuild the avatar.
const look = computed(() => squadLook(props.familiar))
const expression = computed(() => squadExpression(state.value))

const doing = computed(() => {
  const s = status.value
  const nextUp = s?.tally.nextUp ?? 0
  switch (state.value) {
    case 'working':
      return s?.job?.title ?? 'Working'
    case 'needs-you':
      return `Needs you (${s?.asks.length ?? 0})`
    case 'paused':
      return 'Paused'
    case 'waiting':
      return s?.waitReason ?? 'Waiting'
    default:
      return nextUp ? `Idle · ${nextUp} next up` : 'Idle'
  }
})

const { over, onDragenter, onDragover, onDragleave, onDrop } = useFamiliarDrop(() => props.familiar)
</script>
