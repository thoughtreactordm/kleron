<template>
  <!-- Resume confirmation modal (spec-squad-hardening SH4): shown whenever
       resuming Squad or a Familiar that has >= 1 pause-parked job. -->
  <UModal
    v-model:open="open"
    :title="title"
    :description="description"
    :ui="{ content: 'sm:max-w-lg' }"
  >
    <template #body>
      <ul class="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
        <li
          v-for="job in jobs"
          :key="job.id"
          class="flex items-start gap-2.5 rounded-md border border-default bg-elevated/50 px-2.5 py-2"
        >
          <FamiliarAvatar
            :look="lookFor(job.familiar)"
            expression="idle"
            :size="24"
            :badge="false"
            class="mt-0.5 shrink-0"
          />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="type-supporting min-w-0 flex-1 truncate text-default">
                {{ job.title }}
              </span>
              <UBadge
                :label="job.startedAt !== undefined ? 'Mid-run' : 'Not started'"
                :color="job.startedAt !== undefined ? 'warning' : 'neutral'"
                variant="subtle"
                size="xs"
                class="shrink-0"
              />
            </div>
            <div class="type-micro truncate text-muted">
              <template v-if="!familiarId">{{ nameFor(job.familiar) }} · </template>
              {{ spaceName(job) }}
            </div>
          </div>
        </li>
      </ul>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          :disabled="busy !== null"
          @click="open = false"
        />
        <UButton
          label="Clear parked & resume"
          icon="i-lucide-trash-2"
          color="warning"
          variant="soft"
          :loading="busy === 'clear'"
          :disabled="busy !== null"
          @click="clearAndResume"
        />
        <UButton
          :label="`Resume & run (${jobs.length})`"
          icon="i-lucide-play"
          color="primary"
          :loading="busy === 'run'"
          :disabled="busy !== null"
          @click="resumeAndRun"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { isHubJob, type FamiliarId, type Job } from '@shared/familiar/squad'
import type { FamiliarLook } from '@renderer/components/panels/familiar/avatar/expression'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

const squad = useSquadStatusStore()
const threads = useSquadThreads()
const strip = useSpacesStrip()

const busy = ref<'clear' | 'run' | null>(null)

const open = computed({
  get: () => squad.pendingResume !== null,
  set: (v: boolean) => {
    if (!v && busy.value === null) squad.cancelPendingResume()
  }
})

const familiarId = computed(() => squad.pendingResume?.familiar)
const jobs = computed(() => squad.pauseParkedFor(familiarId.value))

const title = computed(() =>
  familiarId.value ? `Resume ${nameFor(familiarId.value)}` : 'Resume squad'
)

const description = computed(() => {
  const n = jobs.value.length
  const noun = n === 1 ? '1 parked job is' : `${n} parked jobs are`
  return `${noun} waiting from while paused. Run them on resume, or clear them first.`
})

const FALLBACK_LOOK: FamiliarLook = { species: 'cat', color: 'stone', eye: 'ink', tone: 'soft' }

function lookFor(id: FamiliarId): FamiliarLook {
  const f = threads.roster.value.find((r) => r.id === id)
  return f ? squadLook(f) : FALLBACK_LOOK
}

function nameFor(id: FamiliarId): string {
  return threads.roster.value.find((r) => r.id === id)?.name ?? id
}

function spaceName(job: Job): string {
  if (isHubJob(job)) return 'Hub'
  return strip.spaces.value.find((s) => s.id === job.spaceId)?.name ?? job.spaceId
}

async function clearAndResume(): Promise<void> {
  const target = familiarId.value
  busy.value = 'clear'
  try {
    await squad.clearParked({
      ...(target ? { familiar: target } : {}),
      reasons: ['pause']
    })
    if (target) await squad.setPaused(target, false)
    else await squad.setSquadPaused(false)
    squad.cancelPendingResume()
  } catch (error) {
    notifyError({
      title: `Couldn't clear parked jobs and resume ${target ? nameFor(target) : 'the squad'}`,
      error
    })
  } finally {
    busy.value = null
  }
}

async function resumeAndRun(): Promise<void> {
  const target = familiarId.value
  busy.value = 'run'
  try {
    if (target) await squad.setPaused(target, false)
    else await squad.setSquadPaused(false)
    squad.cancelPendingResume()
  } catch (error) {
    notifyError({
      title: `Couldn't resume ${target ? nameFor(target) : 'the squad'}`,
      error
    })
  } finally {
    busy.value = null
  }
}
</script>
