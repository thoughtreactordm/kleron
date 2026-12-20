<template>
  <!-- The squad in the Hub's right column, under Needs you (spec-familiar-squad
       U3): today's brief pinned (U36), what each Familiar is doing, the next
       schedule, the allowance and quota meters, and Pause squad. Tallies stay
       in the peek (U1). -->
  <!-- data-peek-container: the rows' peeks hang off the box's edge. -->
  <section
    class="fx-card flex shrink-0 flex-col gap-3 rounded-xl border border-default bg-default px-3 py-2.5"
    aria-label="Squad"
    data-peek-container
  >
    <div class="flex items-center gap-2">
      <UIcon
        name="i-tabler-paw"
        class="size-4 shrink-0 text-muted"
      />
      <h2 class="flex-1 type-panel-title text-highlighted">Squad</h2>
      <UTooltip text="Your squad">
        <UButton
          icon="i-tabler-settings"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Your squad"
          @click="openSettingsAt({ section: 'squad' })"
        />
      </UTooltip>
      <UTooltip text="Collapse">
        <UButton
          icon="i-tabler-chevrons-right"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Collapse the column"
          @click="emit('collapse')"
        />
      </UTooltip>
    </div>

    <!-- Off (U10, U12): Activate Familiars opens the first-run card. -->
    <div
      v-if="!enabled"
      class="flex flex-col items-start gap-2"
    >
      <p class="type-supporting text-muted">
        Familiars notice work in their domain and do it while you're busy.
      </p>
      <UButton
        icon="i-tabler-player-play"
        label="Activate Familiars"
        size="sm"
        color="primary"
        variant="soft"
        @click="activateOpen = true"
      />
      <SquadActivateModal v-model:open="activateOpen" />
    </div>

    <template v-else>
      <!-- Why work isn't moving: your pause, the allowance, the quota reserve (U18). -->
      <div
        v-if="banner"
        class="flex items-center gap-2 rounded-md border px-2 py-1.5"
        :class="banner.warning ? 'border-warning/30 bg-warning/5' : 'border-default bg-elevated'"
      >
        <UIcon
          :name="banner.icon"
          class="size-3.5 shrink-0"
          :class="banner.warning ? 'text-warning' : 'text-muted'"
        />
        <span class="type-supporting min-w-0 flex-1 text-default">{{ banner.text }}</span>
        <ParkedJobsPopover v-if="banner.parked && parkedCount > 0">
          <UButton
            :label="`${plural(parkedCount, 'job')} parked`"
            size="xs"
            color="warning"
            variant="soft"
          />
        </ParkedJobsPopover>
        <RaiseAllowancePopover v-if="banner.raise">
          <UButton
            label="Raise"
            size="xs"
            color="warning"
            variant="soft"
          />
        </RaiseAllowancePopover>
      </div>

      <!-- Stranded parked jobs (lost, allowance, quit) when the squad itself isn't paused (SH4). -->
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

      <!-- Today's brief (R22, U36): the same text as the thread's line and Discord. -->
      <UCollapsible
        v-if="brief"
        v-model:open="briefOpen"
        class="flex flex-col gap-1.5 rounded-md border border-default bg-elevated px-2 py-1.5"
      >
        <div class="flex items-center gap-2">
          <UIcon
            name="i-tabler-pin"
            class="size-3.5 shrink-0 text-muted"
          />
          <span class="type-supporting min-w-0 flex-1 truncate text-default">
            {{ nameOf(brief.familiar) }}'s brief · {{ clock(brief.at) }}
          </span>
          <UIcon
            :name="briefOpen ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
            class="size-3.5 shrink-0 text-dimmed"
          />
        </div>
        <template #content>
          <!-- eslint-disable vue/no-v-html -- renderMarkdown, as the thread renders the brief -->
          <div
            class="chat-markdown max-h-80 max-w-none overflow-y-auto text-sm text-default"
            v-html="briefHtml"
          />
          <!-- eslint-enable vue/no-v-html -->
          <UButton
            v-if="brief.chatId"
            label="Open job chat"
            variant="link"
            color="primary"
            size="xs"
            class="mt-1 p-0"
            @click="threads.openJobChat(HUB_JOB_SPACE, brief.chatId)"
          />
        </template>
      </UCollapsible>

      <!-- Pulled out by the rows' padding, so faces line up with the icons above. -->
      <ul
        v-if="onFamiliars.length"
        class="-mx-1.5 flex flex-col gap-0.5"
      >
        <HubSquadRow
          v-for="familiar in onFamiliars"
          :key="familiar.id"
          :familiar="familiar"
        />
      </ul>
      <p
        v-else
        class="type-supporting text-muted"
      >
        Every Familiar is switched off. Switch one on from the cog.
      </p>

      <div
        v-if="next"
        class="type-supporting flex items-center gap-2 text-toned"
      >
        <UIcon
          name="i-tabler-calendar-clock"
          class="size-3.5 shrink-0 text-dimmed"
        />
        <span class="min-w-0 truncate">{{ next }}</span>
      </div>

      <!-- The live spaces automatic runs skip, so a quiet space is explained here too. -->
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

      <div
        v-for="meter in meters"
        :key="meter.label"
        class="flex flex-col gap-1 text-sm"
      >
        <div class="flex justify-between gap-2">
          <span class="truncate text-muted">{{ meter.label }}</span>
          <span class="shrink-0 text-default tabular-nums">{{ meter.value }}</span>
        </div>
        <UProgress
          :model-value="meter.percent"
          size="xs"
          :color="meter.color"
        />
      </div>

      <div class="flex flex-col gap-2">
        <USeparator />
        <div class="flex items-center gap-1.5">
          <UButton
            :icon="paused ? 'i-tabler-player-play' : 'i-tabler-player-pause'"
            :label="paused ? 'Resume squad' : 'Pause squad'"
            size="xs"
            :color="paused ? 'primary' : 'warning'"
            variant="soft"
            :loading="pausing"
            @click="togglePause"
          />
          <span class="type-micro min-w-0 flex-1 truncate text-dimmed">{{
            paused
              ? 'Parked jobs pick up where they stopped'
              : 'Running jobs park; nothing new starts'
          }}</span>
        </div>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { AGENT_BRAND_LABELS } from '@shared/agentBrands'
import type { AgentBrand } from '@shared/adapters/types'
import { HUB_JOB_SPACE } from '@shared/familiar/squad'
import { describeSlot } from '@shared/familiar/wallClock'
import { renderMarkdown } from '@renderer/utils/markdown'
import HubSquadRow from './HubSquadRow.vue'
import ParkedJobsPopover from './ParkedJobsPopover.vue'
import RaiseAllowancePopover from './RaiseAllowancePopover.vue'
import SquadActivateModal from './SquadActivateModal.vue'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

const emit = defineEmits<{ collapse: [] }>()

const settings = useSettingsStore()
const squad = useSquadStatusStore()
const threads = useSquadThreads()
const strip = useSpacesStrip()

const enabled = computed(() => !!settings.get('familiar.enabled'))
watch(
  enabled,
  (on) => {
    if (on) squad.ensureLoaded()
  },
  { immediate: true }
)

const summary = computed(() => squad.summary)
const paused = computed(() => !!summary.value?.paused)
const parkedCount = computed(() => squad.parkedJobs.length)

const nameOf = (id: string): string => threads.roster.value.find((f) => f.id === id)?.name ?? id
const brandName = (brand: string): string => AGENT_BRAND_LABELS[brand as AgentBrand] ?? brand
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`
const clock = (at: number): string =>
  new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

/** One row per switched-on Familiar: its face and what it's doing. */
const onFamiliars = computed(() => threads.roster.value.filter((f) => f.on))

/** Live spaces Familiars don't run in on their own (switched off, no git). */
const skipped = computed(() =>
  strip.spaces.value.flatMap((s) =>
    s.live && s.familiarsSkip
      ? [{ name: s.name, why: s.familiarsSkip === 'off' ? 'switched off' : 'not a git repo' }]
      : []
  )
)

/** Today's brief, pinned; open until you fold it. */
const brief = computed(() => summary.value?.brief ?? null)
const briefOpen = ref(true)
const briefHtml = computed(() => (brief.value ? renderMarkdown(brief.value.body) : ''))

const next = computed(() => {
  const n = summary.value?.next
  return n ? `Next: ${nameOf(n.familiar)}'s schedule, ${describeSlot(n.at)}` : null
})

/** The one reason that matters most: your pause, then the allowance, then the quota. */
const banner = computed(
  (): {
    icon: string
    text: string
    warning: boolean
    raise?: boolean
    parked?: boolean
  } | null => {
    const s = summary.value
    if (!s) return null
    if (s.paused) {
      return {
        icon: 'i-tabler-player-pause',
        text: `Paused since ${clock(s.paused.since)}`,
        warning: true,
        parked: true
      }
    }
    if (s.allowance.holding) {
      const day = new Date(s.allowance.resetsAt).toLocaleDateString(undefined, { weekday: 'long' })
      return {
        icon: 'i-tabler-wallet',
        text: `Allowance spent · ${plural(s.allowance.holding, 'job')} waiting · resets ${day}`,
        warning: true,
        raise: true
      }
    }
    const q = s.quota
    if (q?.waiting.length) {
      const who = q.waiting.map(nameOf).join(' and ')
      const resets = q.resetsAt ? ` (resets ${describeSlot(q.resetsAt)})` : ''
      return {
        icon: 'i-tabler-hourglass',
        text: `${who} waiting for the ${brandName(q.brand)} ${q.label}${resets}`,
        warning: false
      }
    }
    return null
  }
)

const meters = computed(() => {
  const s = summary.value
  if (!s) return []
  const { spentUsd, capUsd } = s.allowance
  const spentPct = capUsd > 0 ? Math.min(100, (spentUsd / capUsd) * 100) : spentUsd > 0 ? 100 : 0
  const out: {
    label: string
    value: string
    percent: number
    color: 'primary' | 'warning' | 'neutral'
  }[] = [
    {
      label: 'Allowance this week',
      value: `$${spentUsd.toFixed(2)} of $${capUsd}`,
      percent: spentPct,
      color: spentPct >= 100 ? 'warning' : 'primary'
    }
  ]
  const q = s.quota
  if (q) {
    out.push({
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
    notifyError({ title: `Couldn't ${to ? 'pause' : 'resume'} the squad`, error })
  } finally {
    pausing.value = false
  }
}

const activateOpen = ref(false)
</script>
