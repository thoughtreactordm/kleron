<template>
  <div class="flex min-w-0 flex-1 gap-3 overflow-y-auto">
    <div
      class="flex min-w-0 flex-1 flex-col items-center gap-4 overflow-y-auto rounded-xl border border-default bg-default/60 p-6"
    >
      <!-- When Familiars are off: the Hub's Squad box offers the same flow as a modal -->
      <div class="flex w-full max-w-3xl items-start gap-4">
        <span class="type-micro w-24 shrink-0 pt-3 text-dimmed">Hub, Familiars off</span>
        <UCard
          variant="outline"
          class="w-80"
          :ui="{ body: 'flex flex-col gap-2 p-3 sm:p-3' }"
        >
          <div class="flex items-center gap-2">
            <UIcon
              name="i-tabler-paw"
              class="size-4 text-muted"
            />
            <h3 class="flex-1 text-sm font-semibold text-highlighted">Squad</h3>
          </div>
          <p class="type-supporting text-muted">
            Familiars notice work in their domain and do it while you're busy.
          </p>
          <UButton
            label="Activate Familiars"
            icon="i-tabler-player-play"
            size="sm"
            class="self-start"
          />
        </UCard>
      </div>
      <span class="type-micro w-full max-w-3xl text-dimmed"
        >Onboarding step (replaces the Familiar step); the same card opens as a modal from Activate
        Familiars</span
      >
      <UCard
        variant="outline"
        class="w-full max-w-3xl shadow-lg"
        :ui="{
          header: 'px-5 py-4 sm:px-5',
          body: 'flex flex-col gap-5 p-5 sm:p-5',
          footer: 'px-5 py-3 sm:px-5'
        }"
      >
        <template #header>
          <h2 class="text-lg font-semibold text-highlighted">Meet your squad</h2>
          <p class="type-supporting text-muted">
            Familiars work on their own, each in its domain. They notice work, do it in a worktree,
            open a PR and tell you. You merge.
          </p>
        </template>

        <div class="grid grid-cols-2 gap-3">
          <UCard
            v-for="f in starters"
            :key="f.familiar.id"
            variant="subtle"
            :ui="{ body: 'flex flex-col gap-2' }"
          >
            <div class="flex items-center gap-3">
              <FamiliarAvatar
                :look="f.familiar.look"
                expression="idle"
                :size="52"
                :badge="false"
              />
              <div class="min-w-0 flex-1">
                <div class="text-sm font-semibold text-highlighted">{{ f.familiar.name }}</div>
                <div class="type-supporting text-muted">{{ f.familiar.domain }}</div>
              </div>
              <USwitch
                :model-value="true"
                :aria-label="`${f.familiar.name} on`"
              />
            </div>
            <p class="text-sm text-default">{{ f.familiar.outcome }}</p>
            <div class="flex flex-wrap gap-1">
              <UBadge
                v-for="w in f.watches"
                :key="w"
                :label="w"
                color="neutral"
                variant="outline"
                size="sm"
              />
            </div>
          </UCard>
        </div>

        <div class="flex items-center gap-2">
          <span class="type-supporting text-muted">Also available, off for now:</span>
          <UBadge
            v-for="f in [EIKO, CECIL, RYDIA]"
            :key="f.id"
            :label="`${f.name} · ${f.domain}`"
            color="neutral"
            variant="soft"
            size="sm"
          >
            <template #leading>
              <FamiliarAvatar
                :look="f.look"
                expression="asleep"
                :size="16"
              />
            </template>
          </UBadge>
        </div>

        <div class="grid grid-cols-2 gap-5">
          <div class="flex flex-col gap-1.5">
            <h3 class="type-section-label text-highlighted">They never</h3>
            <div
              v-for="r in nevers"
              :key="r"
              class="flex items-start gap-2 text-sm text-default"
            >
              <UIcon
                name="i-tabler-shield-check"
                class="mt-0.5 size-4 shrink-0 text-success"
              />
              <span>{{ r }}</span>
            </div>
          </div>
          <div class="flex flex-col gap-1.5">
            <h3 class="type-section-label text-highlighted">They wait for you to</h3>
            <div
              v-for="r in waits"
              :key="r"
              class="flex items-start gap-2 text-sm text-default"
            >
              <UIcon
                name="i-tabler-hand-stop"
                class="mt-0.5 size-4 shrink-0 text-warning"
              />
              <span>{{ r }}</span>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-3">
          <span class="text-sm text-default">Weekly allowance</span>
          <UInputNumber
            :model-value="20"
            :format-options="{ style: 'currency', currency: 'USD', maximumFractionDigits: 0 }"
            size="sm"
            class="w-32"
          />
          <span class="type-supporting text-muted"
            >for API-billed agents. Subscriptions stop at 80% of any window.</span
          >
        </div>

        <template #footer>
          <div class="flex items-center gap-2">
            <UButton
              label="Start the squad"
              icon="i-tabler-player-play"
            />
            <UButton
              label="Not now"
              color="neutral"
              variant="ghost"
            />
            <span class="type-micro ms-auto text-dimmed"
              >Change any of this later from the Squad box.</span
            >
          </div>
        </template>
      </UCard>
    </div>
    <QuestionsPanel
      :questions="questions"
      :decided="decided"
    />
  </div>
</template>

<script setup lang="ts">
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { CID, VIVI } from '../squad/fixtures'
import { CECIL, EIKO, RYDIA } from './fixtures2'
import QuestionsPanel from './QuestionsPanel.vue'

const starters = [
  {
    familiar: VIVI,
    watches: ['CI on main', 'Your open PRs', 'Agent To Do (code)', 'Mondays: deps and branches']
  },
  {
    familiar: CID,
    watches: ['Mornings: the brief', 'Board changes', 'Ready specs', 'Agent To Do (PM)']
  }
]

const nevers = ['Push to main', 'Change their own rules or Kleron’s settings']
const waits = [
  'Merge any PR',
  'Post as you (comments, issues, messages)',
  'Spend money past the allowance',
  'Delete branches, cards or docs'
]

const decided = [
  'U10 · Replaces the onboarding Familiar step; Activate Familiars in the Hub opens it as a modal.',
  'U11 · Old Familiar data is dropped; Familiars start fresh.',
  'U12 · Not now leaves them off, with Activate Familiars in the Squad box.',
  'U13 · The Familiar panel goes; a tile click opens an expanded popover (tab E).'
]

const questions: { t: string; d: string }[] = []
</script>
