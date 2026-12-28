<template>
  <!-- The Familiar peek's layout, as SpacePeek lays out a space: who it is and its state, why it
       waits, what waits on you, the running job, what's next, a three-up tally, then Pause, Domain
       file and Switch off. -->
  <div class="flex flex-col gap-3 p-3">
    <div class="flex items-start justify-between gap-2">
      <div class="flex min-w-0 items-center gap-2">
        <FamiliarAvatar
          :look="squadLook(familiar)"
          :expression="expression"
          :size="44"
          :badge="false"
          :gaze="170"
          :seed="familiar.id"
        />
        <div class="min-w-0">
          <div class="type-item-title truncate">{{ familiar.name }}</div>
          <div class="type-supporting truncate text-muted">{{ familiar.outcome }}</div>
        </div>
      </div>
      <UBadge
        :label="badge.label"
        :color="badge.color"
        variant="soft"
        size="sm"
        class="shrink-0"
      />
    </div>

    <div
      v-if="banner"
      class="flex items-center gap-2 rounded-md border border-default bg-elevated px-2 py-1.5 text-muted"
    >
      <UIcon
        :name="banner.icon"
        class="size-3.5 shrink-0"
      />
      <span class="type-supporting min-w-0 flex-1 text-default">{{ banner.text }}</span>
    </div>

    <div
      v-if="parkedCount > 0"
      class="flex items-center gap-2 rounded-md border border-warning/30 bg-warning/5 px-2 py-1.5"
    >
      <UIcon
        name="i-tabler-circle-pause"
        class="size-3.5 shrink-0 text-warning"
      />
      <span class="type-supporting min-w-0 flex-1 text-default">
        {{ parkedCount === 1 ? '1 job parked' : `${parkedCount} jobs parked` }}
      </span>
      <UButton
        label="Clear"
        size="xs"
        color="warning"
        variant="soft"
        :loading="clearingParked"
        @click="clearParked"
      />
    </div>

    <ul
      v-if="visibleAskRows.length"
      class="flex flex-col gap-1"
      aria-label="Needs you"
    >
      <li
        v-for="row in visibleAskRows"
        :key="row.key"
        class="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 px-2 py-1.5"
      >
        <UIcon
          name="i-tabler-alert-circle"
          class="mt-0.5 size-3.5 shrink-0 text-warning"
        />
        <span class="type-supporting min-w-0 flex-1">{{ row.label }}</span>
      </li>
      <li
        v-if="overflowAskCount > 0"
        class="type-micro px-2 text-muted"
      >
        +{{ overflowAskCount }} more in Needs you
      </li>
    </ul>

    <div
      v-if="status?.job"
      class="flex items-center gap-2"
    >
      <UIcon
        name="i-tabler-loader-2"
        class="size-3.5 shrink-0 animate-spin text-success motion-reduce:animate-none"
      />
      <span class="type-supporting min-w-0 flex-1 truncate">{{ status.job.title }}</span>
      <span class="type-micro max-w-1/2 shrink-0 truncate text-muted">{{ step }}</span>
    </div>

    <div
      v-for="(title, index) in status?.nextUp ?? []"
      :key="index"
      class="type-supporting flex items-center gap-2 text-toned"
    >
      <UIcon
        name="i-tabler-corner-down-right"
        class="size-3.5 shrink-0 text-dimmed"
      />
      <span class="min-w-0 truncate">Next: {{ title }}</span>
    </div>

    <div
      class="grid grid-cols-3 gap-1.5"
      aria-label="Tally"
    >
      <div
        v-for="t in tally"
        :key="t.label"
        class="fx-well flex flex-col rounded-md bg-elevated/50 px-2 py-1"
      >
        <span class="type-item-title tabular-nums">{{ t.count }}</span>
        <span class="type-micro truncate text-muted">{{ t.label }}</span>
      </div>
    </div>

    <div
      v-if="libraryCount > 0"
      class="flex items-center"
    >
      <UBadge
        :label="`Library · ${libraryCount} ${libraryCount === 1 ? 'doc' : 'docs'}`"
        icon="i-tabler-bookmark"
        color="neutral"
        variant="soft"
        size="sm"
        data-familiar-library-pill
      />
    </div>

    <div class="flex flex-col gap-2">
      <USeparator />
      <div class="flex items-center justify-between gap-2">
        <span class="type-micro text-dimmed">Click the tile to open the thread</span>
        <div class="flex items-center gap-1">
          <UTooltip
            v-for="action in actions"
            :key="action.label"
            :text="action.label"
          >
            <UButton
              :icon="action.icon"
              :aria-label="action.label"
              color="neutral"
              variant="ghost"
              size="xs"
              @click="action.run"
            />
          </UTooltip>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { swallowTransient } from '@shared/errorStrategy'
import type { FamiliarLibraryItem } from '@shared/familiar/library'
import { batchSummary, groupAsks } from '@shared/familiar/squadAskBatch'
import type { SquadFamiliarStatus, SquadRosterEntry } from '@shared/familiar/squadThread'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import { useFamiliarControls } from '@renderer/composables/useFamiliarControls'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useChatStore } from '@renderer/stores/chat'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  familiar: SquadRosterEntry
  status: SquadFamiliarStatus | undefined
  expression: FamiliarExpression
  /** Its latest job just finished (the tile's happy face). */
  done: boolean
}>()

const chat = useChatStore()
const squad = useSquadStatusStore()
const parkedCount = computed(() => squad.parkedFor(props.familiar.id).length)
const clearingParked = ref(false)
const libraryCount = ref(0)

let librarySeq = 0
async function refreshLibraryCount(): Promise<void> {
  const seq = ++librarySeq
  const items = await window.api
    .squadLibraryList({ familiarId: props.familiar.id })
    .catch(swallowTransient([] as FamiliarLibraryItem[], 'familiar peek: library'))
  if (seq === librarySeq) libraryCount.value = items.length
}

watch(
  () => props.familiar.id,
  () => void refreshLibraryCount()
)
useIpcListener(window.api.onSquadChanged, () => void refreshLibraryCount())
onMounted(() => void refreshLibraryCount())

/** Max ask summary rows shown in the hover peek before "+N more in Needs you". */
const MAX_PEEK_ASKS = 3

const groupedAskRows = computed((): { key: string; label: string }[] => {
  const views = squad.asks.filter((a) => a.familiar?.id === props.familiar.id)
  if (views.length) {
    return groupAsks(views, (a) => ({
      familiar: a.familiar?.id ?? null,
      ask: a.ask,
      jobState: a.job?.state ?? null
    })).map((entry) =>
      entry.kind === 'batch'
        ? {
            key: entry.key,
            label: batchSummary(entry.askKind, entry.subKind, entry.items.length)
          }
        : { key: entry.item.id, label: entry.item.label }
    )
  }
  return (props.status?.asks ?? []).map((a) => ({ key: a.id, label: a.label }))
})

const visibleAskRows = computed(() => groupedAskRows.value.slice(0, MAX_PEEK_ASKS))
const overflowAskCount = computed(() =>
  Math.max(0, groupedAskRows.value.length - visibleAskRows.value.length)
)

async function clearParked(): Promise<void> {
  clearingParked.value = true
  try {
    await squad.clearParked({ familiar: props.familiar.id })
  } catch (error) {
    notifyError({ title: `Couldn't clear ${props.familiar.name}'s parked jobs`, error })
  } finally {
    clearingParked.value = false
  }
}
const controls = useFamiliarControls(
  () => props.familiar,
  () => props.status,
  () => props.done
)
const badge = controls.badge

/** Why it isn't moving: switched off, paused, or held by a cap. */
const banner = computed((): { icon: string; text: string } | null => {
  const s = props.status
  if (!props.familiar.on) {
    return { icon: 'i-tabler-power', text: 'Switched off: it takes no new work.' }
  }
  if (s?.paused) return { icon: 'i-tabler-player-pause', text: 'Paused: nothing new starts.' }
  if (s?.squadPaused) return { icon: 'i-tabler-player-pause', text: 'The squad is paused.' }
  if (s?.waitReason) return { icon: 'i-tabler-clock', text: s.waitReason }
  return null
})

/** The running job's current step, read from its chat when this window has it loaded. */
const step = computed(() => {
  const job = props.status?.job
  if (!job?.chatId) return ''
  return chat.runningTurnsIn(job.spaceId).find((t) => t.id === job.chatId)?.step ?? ''
})

const tally = computed(() => {
  const t = props.status?.tally
  return [
    { label: 'Done today', count: t?.doneToday ?? 0 },
    { label: 'In review', count: t?.inReview ?? 0 },
    { label: 'Next up', count: t?.nextUp ?? 0 }
  ]
})

const actions = computed(() => [
  ...(controls.pause.value ? [controls.pause.value] : []),
  controls.domainFile.value,
  controls.switchOnOff.value,
  controls.settings.value
])
</script>
