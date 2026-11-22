<template>
  <!-- SpacePeek's layout for a Familiar (spec-familiar-squad U1): who it is and
       its state, why it waits, what waits on you, the running job, what's next,
       a three-up tally, then Pause, Domain file and Switch off. -->
  <div class="flex flex-col gap-3 p-3">
    <div class="flex items-start justify-between gap-2">
      <div class="flex min-w-0 items-center gap-2">
        <FamiliarAvatar
          :look="squadLook(familiar)"
          :expression="expression"
          :size="28"
          :badge="false"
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

    <ul
      v-if="status?.asks.length"
      class="flex flex-col gap-1"
      aria-label="Needs you"
    >
      <li
        v-for="ask in status.asks"
        :key="ask.id"
        class="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 px-2 py-1.5"
      >
        <UIcon
          name="i-lucide-circle-alert"
          class="mt-0.5 size-3.5 shrink-0 text-warning"
        />
        <span class="type-supporting min-w-0 flex-1">{{ ask.label }}</span>
      </li>
    </ul>

    <div
      v-if="status?.job"
      class="flex items-center gap-2"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-3.5 shrink-0 animate-spin text-success motion-reduce:animate-none"
      />
      <span class="type-supporting min-w-0 flex-1 truncate">{{ status.job.title }}</span>
      <span class="type-micro max-w-1/2 shrink-0 truncate text-muted">{{ step }}</span>
    </div>

    <div
      v-for="title in status?.nextUp ?? []"
      :key="title"
      class="type-supporting flex items-center gap-2 text-toned"
    >
      <UIcon
        name="i-lucide-corner-down-right"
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
        class="flex flex-col rounded-md bg-elevated/50 px-2 py-1"
      >
        <span class="type-item-title tabular-nums">{{ t.count }}</span>
        <span class="type-micro truncate text-muted">{{ t.label }}</span>
      </div>
    </div>

    <div class="flex items-center justify-between gap-2 border-t border-default pt-2">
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
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { SquadFamiliarStatus, SquadRosterEntry } from '@shared/familiar/squadThread'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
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
const editor = useEditorPanel()
const strip = useSpacesStrip()

/**
 * Open its domain file in Kleron's editor. The editor is a space's panel, so
 * from the Hub this enters the space behind it first.
 */
async function openDomainFile(id: string): Promise<void> {
  const file = await squad.domainFile(id)
  if (strip.atHub.value) {
    const space = strip.currentId.value
    if (!space) throw new Error('Open a space first: the editor lives in a space.')
    // enterSpace reports its own failures.
    if (!(await strip.enterSpace(space))) return
  }
  await editor.openFile(file, { pin: true })
}

const badge = computed((): { label: string; color: 'success' | 'warning' | 'neutral' } => {
  if (props.done) return { label: 'Just finished', color: 'success' }
  switch (props.status?.state) {
    case 'working':
      return { label: 'Working', color: 'success' }
    case 'needs-you':
      return { label: 'Needs you', color: 'warning' }
    case 'waiting':
      return { label: 'Waiting', color: 'neutral' }
    case 'paused':
      return { label: 'Paused', color: 'neutral' }
    case 'off':
      return { label: 'Switched off', color: 'neutral' }
    default:
      return { label: 'Idle', color: 'neutral' }
  }
})

/** Why it isn't moving: switched off, paused, or held by a cap. */
const banner = computed((): { icon: string; text: string } | null => {
  const s = props.status
  if (!props.familiar.on) {
    return { icon: 'i-lucide-power', text: 'Switched off: it takes no new work.' }
  }
  if (s?.paused) return { icon: 'i-lucide-pause', text: 'Paused: nothing new starts.' }
  if (s?.squadPaused) return { icon: 'i-lucide-pause', text: 'The squad is paused.' }
  if (s?.waitReason) return { icon: 'i-lucide-clock', text: s.waitReason }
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

async function run(what: string, action: () => Promise<void>): Promise<void> {
  try {
    await action()
  } catch (error) {
    notifyError({ title: `Couldn't ${what} ${props.familiar.name}`, error })
  }
}

const actions = computed(() => {
  const id = props.familiar.id
  const paused = !!props.status?.paused
  return [
    ...(props.familiar.on
      ? [
          {
            label: paused ? 'Resume' : 'Pause',
            icon: paused ? 'i-lucide-play' : 'i-lucide-pause',
            run: () => run(paused ? 'resume' : 'pause', () => squad.setPaused(id, !paused))
          }
        ]
      : []),
    {
      label: 'Domain file',
      icon: 'i-lucide-file-pen',
      run: () => run('open the domain file of', () => openDomainFile(id))
    },
    {
      label: props.familiar.on ? 'Switch off' : 'Switch on',
      icon: 'i-lucide-power',
      run: () =>
        run(props.familiar.on ? 'switch off' : 'switch on', () =>
          squad.setOn(id, !props.familiar.on)
        )
    }
  ]
})
</script>
