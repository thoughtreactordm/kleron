<template>
  <!-- Parked jobs list & clear popover (spec-squad-hardening SH4): lists parked
       jobs (pause, quit, allowance, lost) with per-row Clear and Clear all. -->
  <UPopover v-model:open="open">
    <slot />
    <template #content>
      <div class="flex w-80 flex-col gap-2 p-3">
        <div class="flex items-center justify-between gap-2">
          <span class="type-panel-title text-highlighted"> Parked jobs ({{ jobs.length }}) </span>
          <UButton
            v-if="jobs.length > 0"
            :label="`Clear all (${jobs.length})`"
            size="xs"
            color="warning"
            variant="soft"
            :loading="clearingAll"
            :disabled="clearingId !== null"
            @click="clearAll"
          />
        </div>

        <ul
          v-if="jobs.length > 0"
          class="flex max-h-64 flex-col gap-1.5 overflow-y-auto"
        >
          <li
            v-for="job in jobs"
            :key="job.id"
            class="flex items-start gap-2 rounded-md border border-default bg-elevated/50 px-2 py-1.5"
          >
            <FamiliarAvatar
              :look="lookFor(job.familiar)"
              expression="idle"
              :size="20"
              :badge="false"
              class="mt-0.5 shrink-0"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="type-supporting min-w-0 flex-1 truncate text-default">
                  {{ job.title }}
                </span>
                <UBadge
                  :label="reasonBadge(job.parkedBy).label"
                  :color="reasonBadge(job.parkedBy).color"
                  variant="subtle"
                  size="xs"
                  class="shrink-0"
                />
              </div>
              <div class="type-micro truncate text-muted">
                <template v-if="!familiar">{{ nameFor(job.familiar) }} · </template>
                {{ spaceName(job) }} · {{ clock(job.createdAt) }}
              </div>
            </div>
            <UTooltip text="Clear parked job">
              <UButton
                icon="i-lucide-x"
                size="xs"
                color="neutral"
                variant="ghost"
                aria-label="Clear parked job"
                :loading="clearingId === job.id"
                :disabled="clearingAll"
                @click="clearOne(job.id)"
              />
            </UTooltip>
          </li>
        </ul>

        <p
          v-else
          class="type-supporting text-muted"
        >
          No parked jobs.
        </p>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { isHubJob, type FamiliarId, type Job, type JobParkedBy } from '@shared/familiar/squad'
import type { FamiliarLook } from '@renderer/components/panels/familiar/avatar/expression'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  familiar?: FamiliarId
}>()

const squad = useSquadStatusStore()
const threads = useSquadThreads()
const strip = useSpacesStrip()

const open = ref(false)
const clearingId = ref<string | null>(null)
const clearingAll = ref(false)

const jobs = computed(() => squad.parkedFor(props.familiar))

watch(
  () => jobs.value.length,
  (len) => {
    if (len === 0) open.value = false
  }
)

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

function clock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function reasonBadge(by: JobParkedBy | undefined): {
  label: string
  color: 'warning' | 'error' | 'neutral'
} {
  switch (by) {
    case 'pause':
      return { label: 'Paused', color: 'warning' }
    case 'allowance':
      return { label: 'Allowance', color: 'warning' }
    case 'lost':
      return { label: 'Lost', color: 'error' }
    case 'quit':
      return { label: 'Quit', color: 'neutral' }
    default:
      return { label: 'Parked', color: 'neutral' }
  }
}

async function clearOne(jobId: string): Promise<void> {
  clearingId.value = jobId
  try {
    await squad.cancelJob(jobId)
  } catch (error) {
    notifyError({ title: "Couldn't clear parked job", error })
  } finally {
    clearingId.value = null
  }
}

async function clearAll(): Promise<void> {
  clearingAll.value = true
  try {
    await squad.clearParked(props.familiar ? { familiar: props.familiar } : undefined)
    open.value = false
  } catch (error) {
    notifyError({ title: "Couldn't clear parked jobs", error })
  } finally {
    clearingAll.value = false
  }
}
</script>
