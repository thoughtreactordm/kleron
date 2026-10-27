<template>
  <PanelEmpty
    v-if="!familiar.mandates.length"
    icon="i-lucide-scroll-text"
    title="No mandates yet"
    :description="`A mandate says which project ${familiar.name} may work, what it is after, and how much it may spend.`"
  >
    <template #action>
      <UButton
        label="New mandate"
        icon="i-lucide-plus"
        size="sm"
        @click="familiar.editMandate('new')"
      />
    </template>
  </PanelEmpty>

  <div
    v-else
    class="p-3 space-y-3"
  >
    <div class="flex items-center gap-2">
      <p class="type-supporting text-muted flex-1">
        Changing a mandate's project, schedule, allowance or tiers needs your approval again.
      </p>
      <UButton
        label="New mandate"
        icon="i-lucide-plus"
        size="xs"
        @click="familiar.editMandate('new')"
      />
    </div>

    <UCard
      v-for="mandate in familiar.mandates"
      :key="mandate.id"
      variant="outline"
      :ui="CARD_UI"
    >
      <div class="flex items-center gap-2 mb-2">
        <p class="type-item-title text-highlighted truncate flex-1">{{ mandate.name }}</p>
        <UBadge
          :icon="MANDATE_STATUS_BADGE[mandate.status].icon"
          :label="MANDATE_STATUS_BADGE[mandate.status].label"
          :color="MANDATE_STATUS_BADGE[mandate.status].color"
          variant="subtle"
          size="sm"
        />
      </div>
      <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt class="text-muted">Project</dt>
        <dd
          class="min-w-0 truncate font-mono text-xs leading-5 text-default"
          :title="mandate.projectRoot ?? ''"
        >
          {{ mandate.projectRoot ?? 'Personal' }}
        </dd>
        <dt class="text-muted">Allowance</dt>
        <dd class="min-w-0 text-default">{{ describeAllowance(mandate.allowance) }}</dd>
        <dt class="text-muted">Schedule</dt>
        <dd class="min-w-0 text-default">{{ describeSchedule(mandate.schedule) }}</dd>
        <dt class="text-muted">Next run</dt>
        <dd class="min-w-0 truncate text-default">{{ nextRun(mandate) }}</dd>
        <dt class="text-muted">Routing</dt>
        <dd class="min-w-0 truncate text-default">{{ profileName(mandate.routingProfile) }}</dd>
        <dt class="text-muted">Overrides</dt>
        <dd class="min-w-0 flex flex-wrap gap-1">
          <UBadge
            v-for="[cls, tier] in overrides(mandate)"
            :key="cls"
            :label="`${ACTION_CLASS_META[cls].label}: ${TIER_META[tier].label}`"
            :color="TIER_META[tier].color"
            variant="subtle"
            size="sm"
          />
          <span
            v-if="!overrides(mandate).length"
            class="text-dimmed"
            >None</span
          >
        </dd>
        <dt class="text-muted">Approved</dt>
        <dd class="min-w-0 text-default">
          {{ mandate.approvedAt ? timeAgo(mandate.approvedAt) : 'Not yet' }}
        </dd>
      </dl>

      <template #footer>
        <div class="flex flex-wrap items-center justify-end gap-2">
          <UButton
            label="Edit"
            icon="i-lucide-pencil"
            color="neutral"
            variant="ghost"
            size="xs"
            :disabled="mandate.kind !== 'project'"
            @click="familiar.editMandate(mandate)"
          />
          <UButton
            v-if="mandate.status === 'active'"
            label="Pause"
            icon="i-lucide-pause"
            color="neutral"
            variant="outline"
            size="xs"
            :loading="actions.isBusy(`mandate:${mandate.id}`)"
            @click="actions.pauseMandate(mandate)"
          />
          <UButton
            v-else-if="mandate.status === 'paused'"
            label="Resume"
            icon="i-lucide-play"
            size="xs"
            :loading="actions.isBusy(`mandate:${mandate.id}`)"
            @click="actions.resumeMandate(mandate)"
          />
          <UButton
            v-else
            label="Approve"
            icon="i-lucide-check"
            size="xs"
            :loading="actions.isBusy(`mandate:${mandate.id}`)"
            @click="actions.approveMandate(mandate)"
          />
        </div>
      </template>
    </UCard>
  </div>
</template>

<script setup lang="ts">
import type { ActionClass, Mandate, PolicyTier } from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { timeAgo } from '@renderer/utils/timeAgo'
import { describeSlot } from '@shared/familiar/wallClock'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import {
  ACTION_CLASS_META,
  describeAllowance,
  describeSchedule,
  MANDATE_STATUS_BADGE,
  TIER_META
} from './familiarFormat'
import { useRoutingProfiles } from './useRoutingProfiles'

const CARD_UI = { body: 'p-3 sm:p-3', footer: 'px-3 py-2 sm:px-3' }

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const { profileName } = useRoutingProfiles()

function nextRun(mandate: Mandate): string {
  const next = familiar.status?.nextByMandate[mandate.id]
  return next ? `${describeSlot(next.at)} · ${next.label}` : 'None scheduled'
}

function overrides(mandate: Mandate): [ActionClass, PolicyTier][] {
  return Object.entries(mandate.tierOverrides) as [ActionClass, PolicyTier][]
}
</script>
