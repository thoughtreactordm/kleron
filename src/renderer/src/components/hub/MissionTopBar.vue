<template>
  <!-- Floating centered Mission card: header capsule and incorporated milestones drawer share one
       unified surface that unfolds downward over the thread with zero layout shift. -->
  <div
    data-mission-top-bar
    class="relative z-20 shrink-0 px-6 pt-3 pb-1"
  >
    <div
      ref="cardRef"
      class="relative mx-auto w-fit max-w-full"
    >
      <div
        class="fx-card flex flex-col overflow-hidden border border-default bg-default/95 backdrop-blur-md transition-[border-radius,box-shadow] duration-150"
        :class="
          milestonesOpen
            ? 'rounded-t-2xl rounded-b-none border-b-default/60 shadow-lg'
            : 'rounded-2xl shadow-sm'
        "
      >
        <div class="flex min-w-0 items-center gap-3 px-3.5 py-2">
          <div class="flex min-w-0 items-center gap-2">
            <slot name="leading" />

            <button
              v-if="mission"
              type="button"
              :aria-expanded="milestonesOpen"
              data-mission-milestones-trigger
              class="flex min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 py-0.5 text-left transition-colors hover:bg-elevated/70 focus-visible:outline-2 focus-visible:outline-primary"
              @click="milestonesOpen = !milestonesOpen"
            >
              <UIcon
                name="i-tabler-target-arrow"
                class="size-4 shrink-0 text-primary"
              />
              <span class="type-item-title max-w-xs truncate text-highlighted sm:max-w-md">
                {{ mission.title }}
              </span>
              <span
                class="shrink-0 text-xs tabular-nums text-muted"
                data-mission-progress
              >
                · {{ doneCount }} of {{ totalCount }} complete
              </span>
              <UIcon
                name="i-tabler-chevron-down"
                class="size-3.5 shrink-0 text-muted transition-transform duration-150"
                :class="milestonesOpen && 'rotate-180'"
              />
            </button>

            <div
              v-else-if="pendingDraft"
              class="flex min-w-0 items-center gap-2 px-1"
              data-mission-draft-header
            >
              <UIcon
                name="i-tabler-target-arrow"
                class="size-4 shrink-0 text-primary"
              />
              <span class="type-item-title max-w-xs truncate text-highlighted sm:max-w-md">
                {{ draftTitle }}
              </span>
              <UBadge
                label="Draft"
                color="primary"
                variant="subtle"
                size="xs"
              />
            </div>
          </div>

          <template v-if="mission">
            <div
              class="h-4 w-px shrink-0 bg-accented/70"
              aria-hidden="true"
            />
            <div
              class="flex shrink-0 items-center gap-2 pe-0.5"
              data-mission-auto-resume
            >
              <span class="text-xs text-muted select-none">Auto-resume</span>
              <USwitch
                :model-value="mission.autoResume"
                size="xs"
                aria-label="Auto-resume"
                :disabled="togglingAutoResume"
                data-mission-auto-resume-switch
                @update:model-value="onToggleAutoResume"
              />
            </div>
          </template>
        </div>

        <div
          v-if="showPauseBanner && mission"
          data-mission-pause-banner
          class="flex items-center justify-between gap-3 border-t border-warning/25 bg-warning/10 px-3.5 py-2 text-xs"
        >
          <div class="flex min-w-0 items-center gap-2 text-default">
            <UIcon
              name="i-tabler-alert-triangle"
              class="size-4 shrink-0 text-warning"
            />
            <span class="truncate">{{ pauseBannerText }}</span>
          </div>
          <UButton
            label="Resume Mission"
            icon="i-tabler-player-play"
            size="xs"
            color="primary"
            variant="solid"
            class="shrink-0"
            :loading="resuming"
            data-mission-resume-btn
            @click="onResumeMission"
          />
        </div>
      </div>

      <!-- Incorporated milestones panel: matches the card width seamlessly and floats over the chat
           with zero layout shift. -->
      <div
        v-if="mission && milestonesOpen"
        data-mission-milestones-overlay
        class="fx-card absolute inset-x-0 top-full z-30 -mt-px overflow-hidden rounded-b-2xl border border-t-0 border-default bg-default/95 shadow-2xl backdrop-blur-md"
      >
        <div class="flex flex-col gap-2 border-b border-default/60 bg-elevated/35 px-4 py-2.5">
          <div class="flex items-center justify-between gap-3">
            <span class="type-section-label text-muted">Milestones</span>
            <span class="text-xs font-medium tabular-nums text-toned">
              {{ doneCount }} / {{ totalCount }} complete
            </span>
          </div>
          <UProgress
            v-if="totalCount > 0"
            :model-value="progressPct"
            size="xs"
            color="primary"
          />
        </div>

        <div
          v-if="mission.milestones.length === 0"
          class="px-4 py-6 text-center text-sm text-muted"
        >
          No milestones yet — they will appear here once planned.
        </div>

        <ul
          v-else
          class="max-h-96 divide-y divide-default/70 overflow-y-auto"
        >
          <li
            v-for="ms in mission.milestones"
            :key="ms.id"
            class="group flex items-start gap-3 px-4 py-3 transition-colors hover:bg-elevated/60"
            :data-mission-overlay-milestone="ms.id"
          >
            <button
              type="button"
              class="flex min-w-0 flex-1 cursor-pointer items-start gap-3 text-left"
              @click="openMilestoneTarget(ms)"
            >
              <UIcon
                :name="milestoneStatusMeta(ms.status).icon"
                class="mt-0.5 size-4.5 shrink-0"
                :class="milestoneStatusMeta(ms.status).tone"
              />
              <div class="min-w-0 flex-1 space-y-1">
                <p
                  class="type-item-title leading-snug"
                  :class="ms.status === 'done' ? 'text-toned' : 'text-highlighted'"
                >
                  {{ ms.title }}
                </p>
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                  <span class="inline-flex items-center gap-1 font-medium text-toned">
                    <UIcon
                      :name="ms.targetKind === 'familiar' ? 'i-tabler-paw' : 'i-tabler-folder'"
                      class="size-3.5 shrink-0 text-dimmed"
                    />
                    {{ targetLabel(ms) }}
                  </span>
                  <span
                    v-if="ms.branchName"
                    class="inline-flex items-center gap-1 font-mono text-dimmed"
                  >
                    <UIcon
                      name="i-tabler-git-branch"
                      class="size-3 shrink-0"
                    />
                    <span class="max-w-52 truncate">{{ ms.branchName }}</span>
                  </span>
                </div>
              </div>
              <UIcon
                name="i-tabler-arrow-up-right"
                class="mt-0.5 size-4 shrink-0 text-dimmed opacity-0 transition-opacity group-hover:opacity-100"
                aria-hidden="true"
              />
            </button>

            <div
              v-if="ms.worktreePath || ms.settlementStatus"
              class="shrink-0 self-center"
              @click.stop
            >
              <MissionSettlementBadge
                :status="ms.settlementStatus"
                :has-worktree="Boolean(ms.worktreePath)"
                :show-actions="ms.status === 'done' && Boolean(ms.worktreePath)"
                :busy-mode="missionsStore.settlingByMilestone[ms.id] ?? null"
                @settle="onSettle(ms, $event)"
              />
            </div>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onClickOutside, onKeyStroke } from '@vueuse/core'
import type {
  MilestoneStatus,
  MissionMilestoneRecord,
  MissionSettlementMode,
  MissionWithMilestones
} from '@shared/missions'
import MissionSettlementBadge from './MissionSettlementBadge.vue'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import {
  deriveMissionTitle,
  useMissionsStore,
  type PendingMissionDraft
} from '@renderer/stores/missions'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  mission: MissionWithMilestones | null
  pendingDraft?: PendingMissionDraft | null
}>()

const missionsStore = useMissionsStore()
const sideChat = useHubSideChat()
const strip = useSpacesStrip()
const squadThreads = useSquadThreads()

const cardRef = ref<HTMLElement | null>(null)
const milestonesOpen = ref(false)
const togglingAutoResume = ref(false)
const resuming = ref(false)

onClickOutside(cardRef, () => {
  if (milestonesOpen.value) milestonesOpen.value = false
})
onKeyStroke('Escape', (e) => {
  if (!milestonesOpen.value) return
  e.preventDefault()
  milestonesOpen.value = false
})

const doneCount = computed(
  () => props.mission?.milestones.filter((m) => m.status === 'done').length ?? 0
)
const totalCount = computed(() => props.mission?.milestones.length ?? 0)
const progressPct = computed(() =>
  totalCount.value > 0 ? Math.round((doneCount.value / totalCount.value) * 100) : 0
)
const draftTitle = computed(() =>
  props.pendingDraft ? deriveMissionTitle(props.pendingDraft.goal) : ''
)

const showPauseBanner = computed(() => {
  const m = props.mission
  if (!m) return false
  return m.status === 'interrupted' || (m.status === 'paused' && Boolean(m.pauseReason))
})

const pauseBannerText = computed(() => {
  const m = props.mission
  if (!m) return ''
  if (m.pauseReason === 'app-restart' || (m.status === 'interrupted' && !m.pauseReason)) {
    return 'App restarted — unfinished runs were marked interrupted.'
  }
  if (m.pauseReason === 'child-failed') {
    return 'A milestone failed — auto-resume paused.'
  }
  if (m.pauseReason === 'max-auto-turns') {
    return 'Reached automatic turn limit — review before continuing.'
  }
  return 'Mission paused — review before continuing.'
})

function milestoneStatusMeta(status: MilestoneStatus): { icon: string; tone: string } {
  switch (status) {
    case 'done':
      return { icon: 'i-tabler-circle-check-filled', tone: 'text-success' }
    case 'needs-you':
      return { icon: 'i-tabler-alert-circle', tone: 'text-warning' }
    case 'running':
      return { icon: 'i-tabler-loader-2', tone: 'animate-spin text-primary' }
    case 'failed':
      return { icon: 'i-tabler-circle-x', tone: 'text-error' }
    case 'interrupted':
      return { icon: 'i-tabler-alert-triangle', tone: 'text-warning' }
    case 'queued':
    default:
      return { icon: 'i-tabler-clock', tone: 'text-dimmed' }
  }
}

function targetLabel(ms: MissionMilestoneRecord): string {
  if (ms.targetKind === 'familiar' && ms.familiarId) {
    return squadThreads.nameOf(ms.familiarId)
  }
  if (ms.spaceId) {
    return strip.registry.entries.value.find((e) => e.id === ms.spaceId)?.name ?? ms.spaceId
  }
  return 'Hub'
}

function openMilestoneTarget(ms: MissionMilestoneRecord): void {
  milestonesOpen.value = false
  if (ms.targetKind === 'familiar' && ms.familiarId) {
    sideChat.openFamiliar(ms.familiarId, ms.childChatId)
    return
  }
  if (ms.spaceId) {
    sideChat.openSpace(ms.spaceId, ms.childChatId)
  }
}

async function onToggleAutoResume(value: boolean): Promise<void> {
  const m = props.mission
  if (!m || togglingAutoResume.value) return
  togglingAutoResume.value = true
  try {
    await missionsStore.toggleAutoResume(m.id, value)
  } catch (err) {
    notifyError({ title: "Couldn't update Auto-resume", error: err })
  } finally {
    togglingAutoResume.value = false
  }
}

async function onResumeMission(): Promise<void> {
  const m = props.mission
  if (!m || resuming.value) return
  resuming.value = true
  try {
    await missionsStore.resumeMission(m.id)
  } catch (err) {
    notifyError({ title: "Couldn't resume the Mission", error: err })
  } finally {
    resuming.value = false
  }
}

async function onSettle(ms: MissionMilestoneRecord, mode: MissionSettlementMode): Promise<void> {
  if (!props.mission) return
  try {
    const res = await missionsStore.settleMilestone({
      missionId: props.mission.id,
      milestoneId: ms.id,
      mode
    })
    if (res && !res.ok && res.error) {
      notifyError({ title: `Couldn't settle "${ms.title}"`, description: res.error })
    }
  } catch (err) {
    notifyError({ title: `Couldn't settle "${ms.title}"`, error: err })
  }
}
</script>
