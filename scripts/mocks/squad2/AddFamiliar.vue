<template>
  <div class="flex min-w-0 flex-1 gap-3 overflow-y-auto">
    <div class="flex min-w-0 flex-1 flex-col gap-3">
      <!-- The squad list: where Familiars are switched on, off, added and removed -->
      <UCard
        variant="outline"
        :ui="{ header: 'px-4 py-3 sm:px-4', body: 'p-0 sm:p-0' }"
      >
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon
              name="i-lucide-paw-print"
              class="size-4 text-muted"
            />
            <h2 class="type-item-title flex-1 text-highlighted">Your squad</h2>
            <span class="type-micro text-dimmed">2 of 10 on</span>
            <UDropdownMenu
              :items="[{ label: 'Restore removed built-ins', icon: 'i-lucide-rotate-ccw' }]"
            >
              <UButton
                icon="i-lucide-ellipsis"
                size="xs"
                color="neutral"
                variant="ghost"
                aria-label="Squad"
              />
            </UDropdownMenu>
            <UButton
              icon="i-lucide-plus"
              label="New Familiar"
              size="xs"
            />
          </div>
        </template>
        <ul class="divide-y divide-default">
          <li
            v-for="row in squad"
            :key="row.familiar.id"
            class="flex items-center gap-3 px-4 py-2.5"
            :class="!row.on && 'opacity-70'"
          >
            <FamiliarAvatar
              :look="row.familiar.look"
              :expression="row.on ? 'idle' : 'asleep'"
              :size="32"
              :badge="false"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <span class="text-sm font-semibold text-highlighted">{{ row.familiar.name }}</span>
                <UBadge
                  :label="row.familiar.domain"
                  color="neutral"
                  variant="outline"
                  size="sm"
                />
                <UBadge
                  v-if="row.shipped"
                  label="Built in"
                  color="neutral"
                  variant="soft"
                  size="sm"
                />
              </div>
              <p class="type-supporting truncate text-muted">{{ row.familiar.outcome }}</p>
            </div>
            <USwitch
              :model-value="row.on"
              :aria-label="`${row.familiar.name} on`"
            />
            <UDropdownMenu :items="rowMenu(row.shipped)">
              <UButton
                icon="i-lucide-ellipsis"
                color="neutral"
                variant="ghost"
                size="xs"
                :aria-label="row.familiar.name"
              />
            </UDropdownMenu>
          </li>
        </ul>
      </UCard>

      <!-- Step 1: describe it -->
      <UCard
        variant="outline"
        :ui="{ body: 'flex flex-col gap-3' }"
      >
        <div class="flex items-center gap-2">
          <UBadge
            label="1"
            color="primary"
            variant="soft"
            size="sm"
          />
          <h3 class="text-sm font-semibold text-highlighted">Describe what it should own</h3>
        </div>
        <UTextarea
          :model-value="sentence"
          :rows="2"
          class="w-full"
        />
        <div class="flex items-center gap-2">
          <span class="type-supporting flex-1 text-muted"
            >One or two sentences: an outcome, not a task list.</span
          >
          <UButton
            icon="i-lucide-sparkles"
            label="Draft it"
            size="sm"
          />
        </div>
      </UCard>

      <!-- Step 2: the draft to accept -->
      <UCard
        variant="outline"
        :ui="{ body: 'flex flex-col gap-4' }"
      >
        <div class="flex items-center gap-2">
          <UBadge
            label="2"
            color="primary"
            variant="soft"
            size="sm"
          />
          <h3 class="flex-1 text-sm font-semibold text-highlighted">Review the draft</h3>
          <span class="type-micro font-mono text-dimmed">~/.kleron/familiars/bram.md</span>
        </div>
        <div class="flex gap-4">
          <div class="flex flex-col items-center gap-2">
            <FamiliarAvatar
              :look="BRAM.look"
              expression="done"
              :size="72"
              :badge="false"
            />
            <UButton
              label="Change look"
              icon="i-lucide-palette"
              size="xs"
              color="neutral"
              variant="soft"
            />
          </div>
          <div class="grid min-w-0 flex-1 grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2.5">
            <span class="text-sm text-muted">Name</span>
            <UInput
              model-value="Bram"
              size="sm"
              class="max-w-48"
            />
            <span class="text-sm text-muted">Owns</span>
            <UInput
              :model-value="BRAM.outcome"
              size="sm"
            />
            <span class="text-sm text-muted">Notices</span>
            <div class="flex flex-wrap items-center gap-1">
              <UBadge
                v-for="t in triggers"
                :key="t.label"
                :label="t.label"
                :icon="t.icon"
                color="neutral"
                variant="subtle"
                size="sm"
                class="pe-1"
              >
                <template #trailing>
                  <UIcon
                    name="i-lucide-x"
                    class="size-3 text-dimmed"
                  />
                </template>
              </UBadge>
              <UDropdownMenu :items="triggerMenu">
                <UButton
                  icon="i-lucide-plus"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  aria-label="Add trigger"
                />
              </UDropdownMenu>
            </div>
          </div>
        </div>
        <UCollapsible>
          <UButton
            label="Playbook"
            color="neutral"
            variant="link"
            size="xs"
            trailing-icon="i-lucide-chevron-down"
            class="px-0 text-muted"
          />
          <template #content>
            <UTextarea
              :model-value="playbook"
              :rows="6"
              class="mt-2 w-full"
              :ui="{ base: 'font-mono text-xs' }"
            />
          </template>
        </UCollapsible>
        <div class="flex items-center gap-2 border-t border-default pt-3">
          <UButton
            label="Accept and switch on"
            icon="i-lucide-check"
            size="sm"
          />
          <UButton
            label="Accept, keep off"
            size="sm"
            color="neutral"
            variant="soft"
          />
          <span class="flex-1" />
          <UButton
            label="Discard"
            size="sm"
            color="neutral"
            variant="ghost"
          />
        </div>
      </UCard>

      <!-- The cap -->
      <UAlert
        color="warning"
        variant="subtle"
        icon="i-lucide-circle-alert"
        title="At the cap (10 by default)"
        description="The next switch is disabled with “Switch one off first, or raise the cap in Settings”. Accept and switch on becomes Accept, keep off."
      />
    </div>
    <QuestionsPanel
      :questions="questions"
      :decided="decided"
    />
  </div>
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { CID, VIVI } from '../squad/fixtures'
import { BRAM, CECIL, EIKO, RYDIA } from './fixtures2'
import QuestionsPanel from './QuestionsPanel.vue'

const squad = [
  { familiar: VIVI, on: true, shipped: true },
  { familiar: CID, on: true, shipped: true },
  { familiar: EIKO, on: false, shipped: true },
  { familiar: CECIL, on: false, shipped: true },
  { familiar: RYDIA, on: false, shipped: true }
]

const rowMenu = (shipped: boolean): DropdownMenuItem[][] => [
  [
    { label: 'Open thread', icon: 'i-lucide-message-circle' },
    { label: 'Edit domain file', icon: 'i-lucide-file-pen' },
    { label: 'Change look', icon: 'i-lucide-palette' }
  ],
  [
    ...(shipped ? [{ label: 'Reset to built-in', icon: 'i-lucide-rotate-ccw' }] : []),
    { label: 'Remove', icon: 'i-lucide-trash-2', color: 'error' as const }
  ]
]

const sentence = 'When a feature ships in Kleron, update the kleron-site feature pages to match.'

const triggers = [
  { label: 'Release tag · kleron', icon: 'i-lucide-tag' },
  { label: 'Agent To Do', icon: 'i-lucide-paw-print' }
]

const triggerMenu: DropdownMenuItem[] = [
  { label: 'CI failed', icon: 'i-lucide-circle-x' },
  { label: 'PR activity', icon: 'i-lucide-git-pull-request' },
  { label: 'Issue opened', icon: 'i-lucide-circle-dot' },
  { label: 'Board change', icon: 'i-lucide-square-kanban' },
  { label: 'Schedule…', icon: 'i-lucide-calendar-clock' }
]

const playbook = `# Playbook

On a Kleron release tag, read the merged PRs since the last tag. For each
user-facing feature, find its page in kleron-site and update the copy and
screenshots on a branch, then open one PR in kleron-site. New features with
no page get a draft page in the same PR.`

const decided = [
  'U7 · Opens from the Squad box cog and from a Squad tab in Settings.',
  'U19 · The app drafts via Smart Routing (writing), so your routing profile picks the model.',
  'U8/U20 · Eiko (violet rabbit), Cecil (white cat; pastel stone until the kit has white).',
  'U9 · Built-ins are removable; the list menu restores them.',
  'R7 · Domain cap defaults to 10 and can be raised in Settings.'
]

const questions: { t: string; d: string }[] = []
</script>
