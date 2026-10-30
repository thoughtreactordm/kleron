<template>
  <PanelEmpty
    v-if="!familiar.accesses.length"
    icon="i-lucide-scroll-text"
    title="No project access yet"
    :description="`A project access says which project ${familiar.name} may work and how much it may spend there. Its mandates say what to work on.`"
  >
    <template #action>
      <UButton
        label="New project access"
        icon="i-lucide-plus"
        size="sm"
        @click="familiar.editAccess('new')"
      />
    </template>
  </PanelEmpty>

  <div
    v-else
    class="p-3 space-y-3"
  >
    <div class="flex items-center gap-2">
      <p class="type-supporting text-muted flex-1">
        A project access is the ceiling. Its mandates can only narrow it, and all of them are live
        at once.
      </p>
      <UButton
        label="New project access"
        icon="i-lucide-plus"
        size="xs"
        @click="familiar.editAccess('new')"
      />
    </div>

    <UCard
      v-for="access in familiar.accesses"
      :key="access.id"
      variant="outline"
      :ui="CARD_UI"
    >
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon
            :name="access.kind === 'personal' ? 'i-lucide-user' : 'i-lucide-folder-git-2'"
            class="size-4 shrink-0 text-dimmed"
          />
          <p class="type-item-title text-highlighted truncate flex-1">{{ access.name }}</p>
          <UBadge
            :icon="MANDATE_STATUS_BADGE[access.status].icon"
            :label="MANDATE_STATUS_BADGE[access.status].label"
            :color="MANDATE_STATUS_BADGE[access.status].color"
            variant="subtle"
            size="sm"
          />
        </div>
      </template>

      <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt class="text-muted">Project</dt>
        <dd
          class="min-w-0 truncate font-mono text-xs leading-5 text-default"
          :title="access.projectRoot ?? ''"
        >
          {{ access.projectRoot ?? 'Personal' }}
        </dd>
        <dt class="text-muted">Allowance</dt>
        <dd class="min-w-0 text-default">{{ describeAllowance(access.allowance) }}</dd>
        <dt class="text-muted">Next run</dt>
        <dd class="min-w-0 truncate text-default">{{ nextRun(access.id) }}</dd>
        <dt class="text-muted">Routing</dt>
        <dd class="min-w-0 truncate text-default">{{ profileName(access.routingProfile) }}</dd>
        <dt class="text-muted">Overrides</dt>
        <dd class="min-w-0 flex flex-wrap gap-1">
          <UBadge
            v-for="[cls, tier] in overrides(access.tierOverrides)"
            :key="cls"
            :label="`${ACTION_CLASS_META[cls].label}: ${TIER_META[tier].label}`"
            :color="TIER_META[tier].color"
            variant="subtle"
            size="sm"
          />
          <span
            v-if="!overrides(access.tierOverrides).length"
            class="text-dimmed"
            >None</span
          >
        </dd>
        <dt class="text-muted">Approved</dt>
        <dd class="min-w-0 text-default">
          {{ access.approvedAt ? timeAgo(access.approvedAt) : 'Not yet' }}
        </dd>
      </dl>

      <USeparator
        label="Mandates"
        class="my-3"
        :ui="{ label: 'type-micro uppercase tracking-widest text-muted' }"
      />

      <ul class="flex flex-col gap-1">
        <li
          v-for="directive in directivesOf(access.id)"
          :key="directive.id"
          class="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-elevated/50"
        >
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <span class="truncate text-sm text-highlighted">{{ directive.name }}</span>
              <UBadge
                v-if="directive.isDefault"
                label="Default"
                icon="i-lucide-star"
                color="primary"
                variant="subtle"
                size="sm"
              />
              <UBadge
                v-if="directive.status !== 'live'"
                :icon="DIRECTIVE_STATUS_BADGE[directive.status].icon"
                :label="DIRECTIVE_STATUS_BADGE[directive.status].label"
                :color="DIRECTIVE_STATUS_BADGE[directive.status].color"
                variant="subtle"
                size="sm"
              />
            </div>
            <p class="type-supporting text-muted truncate">
              {{ directiveSummary(directive) }}
            </p>
          </div>
          <UButton
            v-if="directive.status === 'draft'"
            label="Approve"
            icon="i-lucide-check"
            size="xs"
            :loading="actions.isBusy(`directive:${directive.id}`)"
            @click="actions.approveDirective(directive)"
          />
          <UButton
            icon="i-lucide-pencil"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="`Edit ${directive.name}`"
            @click="familiar.editDirective(access.id, directive)"
          />
          <UDropdownMenu
            :items="directiveMenu(directive)"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-lucide-ellipsis"
              color="neutral"
              variant="ghost"
              size="xs"
              :aria-label="`More for ${directive.name}`"
              :loading="actions.isBusy(`directive:${directive.id}`)"
            />
          </UDropdownMenu>
        </li>
      </ul>

      <template #footer>
        <div class="flex flex-wrap items-center justify-end gap-2">
          <UButton
            label="New mandate"
            icon="i-lucide-plus"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="familiar.editDirective(access.id)"
          />
          <UButton
            v-if="access.kind === 'project'"
            label="Edit access"
            icon="i-lucide-shield-half"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="familiar.editAccess(access)"
          />
          <UButton
            v-if="access.status === 'active'"
            label="Pause"
            icon="i-lucide-pause"
            color="neutral"
            variant="outline"
            size="xs"
            :loading="actions.isBusy(`mandate:${access.id}`)"
            @click="actions.pauseMandate(access)"
          />
          <UButton
            v-else-if="access.status === 'paused'"
            label="Resume"
            icon="i-lucide-play"
            size="xs"
            :loading="actions.isBusy(`mandate:${access.id}`)"
            @click="actions.resumeMandate(access)"
          />
          <UButton
            v-else
            label="Approve"
            icon="i-lucide-check"
            size="xs"
            :loading="actions.isBusy(`mandate:${access.id}`)"
            @click="actions.approveMandate(access)"
          />
        </div>
      </template>
    </UCard>
  </div>
</template>

<script setup lang="ts">
/**
 * The Mandates tab (spec-familiar-sidekick SK5, open question 6): each project
 * access, the ceiling, with the mandates (directives) live under it. The
 * default mandate takes what filing sends nowhere else; it can't be deleted.
 */
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ActionClass, Directive, PolicyTier, TierOverrides } from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { timeAgo } from '@renderer/utils/timeAgo'
import { describeSlot } from '@shared/familiar/wallClock'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import {
  ACTION_CLASS_META,
  DIRECTIVE_STATUS_BADGE,
  describeAllowance,
  describeSchedule,
  MANDATE_STATUS_BADGE,
  TIER_META
} from './familiarFormat'
import { useRoutingProfiles } from './useRoutingProfiles'

const CARD_UI = {
  header: 'px-3 py-2 sm:px-3',
  body: 'p-3 sm:p-3',
  footer: 'px-3 py-2 sm:px-3'
}

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const { profileName } = useRoutingProfiles()

function nextRun(accessId: string): string {
  const next = familiar.status?.nextByMandate[accessId]
  return next ? `${describeSlot(next.at)} · ${next.label}` : 'None scheduled'
}

function overrides(tiers: TierOverrides): [ActionClass, PolicyTier][] {
  return Object.entries(tiers) as [ActionClass, PolicyTier][]
}

function directivesOf(accessId: string): Directive[] {
  return familiar.directives.filter((d) => d.accessId === accessId)
}

/** Its purpose, else its schedule, so a row always says something. */
function directiveSummary(d: Directive): string {
  if (d.purpose) return d.purpose
  return d.schedule?.jobs.length ? `Scheduled · ${describeSchedule(d.schedule)}` : 'Manual goals'
}

function directiveMenu(d: Directive): DropdownMenuItem[] {
  return [
    {
      label: `Tell ${familiar.name}…`,
      icon: 'i-lucide-message-square-text',
      onSelect: () => familiar.tellFamiliar({ directiveId: d.id })
    },
    {
      label: 'Make default',
      icon: 'i-lucide-star',
      disabled: d.isDefault || d.status !== 'live',
      onSelect: () => void actions.setDefaultDirective(d)
    },
    {
      label: 'Delete',
      icon: 'i-lucide-trash-2',
      color: 'error',
      disabled: d.isDefault,
      onSelect: () => void actions.deleteDirective(d)
    }
  ]
}
</script>
