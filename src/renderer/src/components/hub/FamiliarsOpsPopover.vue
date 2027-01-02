<template>
  <!-- Single Ops Popover for Familiars: Today's Brief, allowance & quota meters, next check-in,
       global Pause/Resume all, and Familiars Settings. -->
  <UPopover
    v-model:open="open"
    :content="{ side: 'right', align: 'end', sideOffset: 8 }"
  >
    <UButton
      :label="paused ? 'Paused' : 'Brief'"
      :icon="paused ? 'i-tabler-player-pause' : 'i-tabler-notes'"
      :color="paused ? 'warning' : 'neutral'"
      variant="ghost"
      size="xs"
      data-familiars-brief-trigger
    />

    <template #content>
      <div
        class="flex w-80 flex-col gap-3 p-3"
        data-familiars-ops-popover
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <UIcon
              name="i-tabler-paw"
              class="size-4 shrink-0 text-muted"
            />
            <span class="type-panel-title text-highlighted">Familiars</span>
          </div>
          <UButton
            label="Settings"
            icon="i-tabler-settings"
            color="neutral"
            variant="ghost"
            size="xs"
            data-familiars-ops-settings
            @click="openSettings"
          />
        </div>

        <div
          v-if="opsBanner"
          class="flex items-center gap-2 rounded-md border px-2 py-1.5"
          :class="
            opsBanner.warning ? 'border-warning/30 bg-warning/5' : 'border-default bg-elevated'
          "
          data-familiars-ops-banner
        >
          <UIcon
            :name="opsBanner.icon"
            class="size-3.5 shrink-0"
            :class="opsBanner.warning ? 'text-warning' : 'text-muted'"
          />
          <span class="type-supporting min-w-0 flex-1 text-default">{{ opsBanner.text }}</span>
          <ParkedJobsPopover v-if="opsBanner.parked && parkedCount > 0">
            <UButton
              :label="`${plural(parkedCount, 'job')} parked`"
              size="xs"
              color="warning"
              variant="soft"
            />
          </ParkedJobsPopover>
          <RaiseAllowancePopover v-if="opsBanner.raise">
            <UButton
              label="Raise"
              size="xs"
              color="warning"
              variant="soft"
            />
          </RaiseAllowancePopover>
        </div>

        <div
          v-if="!paused && parkedCount > 0"
          class="flex items-center gap-2 rounded-md border border-warning/30 bg-warning/5 px-2 py-1.5"
        >
          <UIcon
            name="i-tabler-circle-pause"
            class="size-3.5 shrink-0 text-warning"
          />
          <span class="type-supporting min-w-0 flex-1 text-default">
            {{ plural(parkedCount, 'job') }} parked
          </span>
          <ParkedJobsPopover>
            <UButton
              :label="`Parked (${parkedCount})`"
              size="xs"
              color="warning"
              variant="soft"
            />
          </ParkedJobsPopover>
        </div>

        <div class="flex flex-col gap-1.5 rounded-md border border-default bg-elevated px-2.5 py-2">
          <div class="flex items-center justify-between gap-2">
            <span class="type-section-label text-muted">Today's brief</span>
            <span
              v-if="brief"
              class="type-micro truncate text-dimmed"
            >
              {{ nameOf(brief.familiar) }} · {{ clock(brief.at) }}
            </span>
          </div>
          <template v-if="brief">
            <!-- eslint-disable vue/no-v-html -- renderMarkdown, as the thread renders the brief -->
            <div
              class="chat-markdown chat-table-no-fold max-h-48 max-w-none overflow-y-auto text-sm text-default"
              data-familiars-brief-body
              v-html="briefHtml"
            />
            <!-- eslint-enable vue/no-v-html -->
            <UButton
              v-if="brief.chatId"
              label="Open job chat"
              variant="link"
              color="primary"
              size="xs"
              class="self-start p-0"
              @click="openBriefChat"
            />
          </template>
          <p
            v-else
            class="type-supporting text-muted"
            data-familiars-brief-empty
          >
            No brief yet today.
          </p>
        </div>

        <div
          v-if="meters.length"
          class="flex flex-col gap-2"
          data-familiars-ops-meters
        >
          <div
            v-for="meter in meters"
            :key="meter.id"
            class="flex flex-col gap-1 text-xs"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="truncate text-muted">{{ meter.label }}</span>
              <div class="flex shrink-0 items-center gap-1.5">
                <span class="text-default tabular-nums">{{ meter.value }}</span>
                <RaiseAllowancePopover v-if="meter.raisable">
                  <UButton
                    label="Raise"
                    size="xs"
                    color="neutral"
                    variant="link"
                    class="p-0"
                  />
                </RaiseAllowancePopover>
              </div>
            </div>
            <UProgress
              :model-value="meter.percent"
              size="xs"
              :color="meter.color"
            />
          </div>
        </div>

        <div
          v-if="next"
          class="type-supporting flex items-center gap-2 text-toned"
          data-familiars-ops-next
        >
          <UIcon
            name="i-tabler-calendar-clock"
            class="size-3.5 shrink-0 text-dimmed"
          />
          <span class="min-w-0 truncate">{{ next }}</span>
        </div>

        <UTooltip
          v-if="skipped.length"
          :text="skipped.map((s) => `${s.name}: ${s.why}`).join(' · ')"
        >
          <div class="type-supporting flex items-center gap-2 text-toned">
            <UIcon
              name="i-tabler-ban"
              class="size-3.5 shrink-0 text-dimmed"
            />
            <span class="min-w-0 truncate">Skips {{ skipped.map((s) => s.name).join(', ') }}</span>
          </div>
        </UTooltip>

        <USeparator />

        <div class="flex items-center gap-2">
          <UButton
            :icon="paused ? 'i-tabler-player-play' : 'i-tabler-player-pause'"
            :label="paused ? 'Resume all' : 'Pause all'"
            size="xs"
            :color="paused ? 'primary' : 'warning'"
            variant="soft"
            :loading="pausing"
            data-familiars-pause-all
            @click="togglePause"
          />
          <span class="type-micro min-w-0 flex-1 truncate text-dimmed">
            {{
              paused
                ? 'Parked jobs pick up where they stopped'
                : 'Running jobs park; nothing new starts'
            }}
          </span>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { AGENT_BRAND_LABELS } from '@shared/agentBrands'
import type { AgentBrand } from '@shared/adapters/types'
import { HUB_JOB_SPACE } from '@shared/familiar/squad'
import { describeSlot } from '@shared/familiar/wallClock'
import { renderMarkdown } from '@renderer/utils/markdown'
import ParkedJobsPopover from './ParkedJobsPopover.vue'
import RaiseAllowancePopover from './RaiseAllowancePopover.vue'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { presentFamiliarsOpsBanner } from '@renderer/composables/presentFamiliarStatus'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

const squad = useSquadStatusStore()
const threads = useSquadThreads()
const strip = useSpacesStrip()

const open = ref(false)

watch(
  () => squad.briefOpenPending,
  (pending) => {
    if (!pending) return
    squad.consumeOpenBrief()
    void nextTick(() => {
      open.value = true
    })
  },
  { immediate: true }
)

const summary = computed(() => squad.summary)
const paused = computed(() => Boolean(summary.value?.paused))
const parkedCount = computed(() => squad.parkedJobs.length)

const nameOf = (id: string): string => threads.roster.value.find((f) => f.id === id)?.name ?? id
const brandName = (brand: string): string => AGENT_BRAND_LABELS[brand as AgentBrand] ?? brand
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`
const clock = (at: number): string =>
  new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

const opsBanner = computed(() =>
  presentFamiliarsOpsBanner(summary.value, { nameOf, brandName, formatClock: clock })
)

const brief = computed(() => summary.value?.brief ?? null)
const briefHtml = computed(() => (brief.value ? renderMarkdown(brief.value.body) : ''))

const next = computed(() => {
  const n = summary.value?.next
  return n ? `Next: ${nameOf(n.familiar)}, ${describeSlot(n.at)}` : null
})

const skipped = computed(() =>
  strip.spaces.value.flatMap((s) =>
    s.live && s.familiarsSkip
      ? [{ name: s.name, why: s.familiarsSkip === 'off' ? 'switched off' : 'not a git repo' }]
      : []
  )
)

const meters = computed(() => {
  const s = summary.value
  if (!s) return []
  const { spentUsd, capUsd } = s.allowance
  const spentPct = capUsd > 0 ? Math.min(100, (spentUsd / capUsd) * 100) : spentUsd > 0 ? 100 : 0
  const out: {
    id: string
    label: string
    value: string
    percent: number
    color: 'primary' | 'warning' | 'neutral'
    raisable?: boolean
  }[] = [
    {
      id: 'allowance',
      label: 'Allowance this week',
      value: `$${spentUsd.toFixed(2)} of $${capUsd}`,
      percent: spentPct,
      color: spentPct >= 100 ? 'warning' : 'primary',
      raisable: true
    }
  ]
  const q = s.quota
  if (q) {
    out.push({
      id: 'quota',
      label: `${brandName(q.brand)} ${q.label}`,
      value: `${Math.round(q.percentUsed)}% · stops at ${q.reservePercent}%`,
      percent: q.percentUsed,
      color: q.percentUsed >= q.reservePercent ? 'warning' : 'neutral'
    })
  }
  return out
})

const pausing = ref(false)
async function togglePause(): Promise<void> {
  const to = !paused.value
  pausing.value = true
  try {
    if (to) await squad.setSquadPaused(true)
    else await squad.requestResume()
  } catch (error) {
    notifyError({ title: `Couldn't ${to ? 'pause' : 'resume'} Familiars`, error })
  } finally {
    pausing.value = false
  }
}

function openSettings(): void {
  open.value = false
  openSettingsAt({ section: 'squad' })
}

function openBriefChat(): void {
  const chatId = brief.value?.chatId
  if (!chatId) return
  open.value = false
  void threads.openJobChat(HUB_JOB_SPACE, chatId)
}
</script>
