<template>
  <div class="flex min-w-0 flex-1 gap-3">
    <div class="grid min-w-0 flex-1 grid-cols-3 gap-3 overflow-y-auto">
      <section
        v-for="c in cases"
        :key="c.title"
        class="flex flex-col gap-3 rounded-xl border border-default bg-default p-3"
      >
        <div>
          <h2 class="type-item-title text-highlighted">{{ c.title }}</h2>
          <p class="type-supporting text-muted">{{ c.what }}</p>
        </div>

        <div class="flex items-center gap-3">
          <span class="type-micro w-12 text-dimmed">Strip</span>
          <div class="flex flex-col items-center gap-1.5 rounded-xl bg-canvas p-1.5">
            <UTooltip
              v-if="c.stripPause"
              text="Squad paused · click to resume"
            >
              <UButton
                icon="i-tabler-player-pause"
                size="xs"
                color="warning"
                variant="soft"
                aria-label="Resume squad"
              />
            </UTooltip>
            <MockFamiliarTile
              v-for="t in c.tiles"
              :key="t.familiar.id"
              :familiar="t.familiar"
              :state="t.state"
              :peek="false"
            />
          </div>
        </div>

        <div class="flex flex-col gap-1">
          <span class="type-micro text-dimmed">Peek</span>
          <UCard
            variant="outline"
            :ui="{ body: 'p-0 sm:p-0' }"
          >
            <MockFamiliarPeek
              :familiar="c.peekFamiliar"
              :data="c.peek"
            />
          </UCard>
        </div>

        <div class="flex flex-col gap-1">
          <span class="type-micro text-dimmed">Squad box</span>
          <UCard
            variant="outline"
            :ui="{ body: 'flex flex-col gap-2 p-3 sm:p-3' }"
          >
            <div
              v-if="c.box.banner"
              class="flex items-center gap-2 rounded-md border px-2 py-1.5"
              :class="
                c.box.tone === 'warning'
                  ? 'border-warning/30 bg-warning/5'
                  : 'border-default bg-elevated'
              "
            >
              <UIcon
                :name="c.box.icon"
                class="size-3.5 shrink-0"
                :class="c.box.tone === 'warning' ? 'text-warning' : 'text-muted'"
              />
              <span class="type-supporting min-w-0 flex-1 text-default">{{ c.box.banner }}</span>
              <UButton
                :label="c.box.action"
                size="xs"
                :color="c.box.tone === 'warning' ? 'warning' : 'neutral'"
                variant="soft"
              />
            </div>
            <div class="flex flex-col gap-1 text-sm">
              <div class="flex justify-between">
                <span class="text-muted">{{ c.box.meter.label }}</span><span class="text-default">{{
                  c.box.meter.value
                }}</span>
              </div>
              <UProgress
                :model-value="c.box.meter.pct"
                size="xs"
                :color="c.box.meter.pct >= 80 ? 'warning' : 'primary'"
              />
            </div>
          </UCard>
        </div>

        <div
          v-if="c.ask"
          class="flex flex-col gap-1"
        >
          <span class="type-micro text-dimmed">Needs you</span>
          <UCard
            variant="outline"
            :ui="{ body: 'flex flex-col gap-1.5 p-3 sm:p-3' }"
          >
            <span class="text-sm text-default">{{ c.ask.text }}</span>
            <span class="type-micro text-muted">{{ c.ask.context }}</span>
            <div class="flex gap-1.5">
              <UButton
                v-for="a in c.ask.actions"
                :key="a"
                :label="a"
                size="xs"
                :color="a === c.ask.actions[0] ? 'primary' : 'neutral'"
                variant="soft"
              />
            </div>
          </UCard>
        </div>
      </section>
    </div>
    <QuestionsPanel
      :questions="questions"
      :decided="decided"
    />
  </div>
</template>

<script setup lang="ts">
import MockFamiliarTile from '../squad/MockFamiliarTile.vue'
import MockFamiliarPeek from '../squad/MockFamiliarPeek.vue'
import { CID, VIVI, type PeekData } from '../squad/fixtures'
import QuestionsPanel from './QuestionsPanel.vue'

const base = (over: Partial<PeekData>): PeekData => ({
  status: 'Idle',
  statusColor: 'neutral',
  attention: [],
  nextUp: [],
  tally: [
    { label: 'done today', count: 2 },
    { label: 'in review', count: 1 },
    { label: 'next up', count: 1 }
  ],
  note: '',
  ...over
})

const cases = [
  {
    title: 'You paused the squad',
    what: 'From the Squad box or the strip. Running jobs park at their next step; nothing new starts until you resume.',
    stripPause: true,
    tiles: [
      { familiar: VIVI, state: 'paused' },
      { familiar: CID, state: 'paused' }
    ],
    peekFamiliar: VIVI,
    peek: base({
      status: 'Paused',
      statusColor: 'warning',
      banner: {
        tone: 'warning',
        icon: 'i-tabler-player-pause',
        text: 'Squad paused by you, 10:42. WS9-4 is parked.',
        action: 'Resume'
      },
      nextUp: ['WS9-4 · Dock tabs keep their width (parked)'],
      note: 'Resuming picks WS9-4 back up where it stopped.'
    }),
    box: {
      banner: 'Paused since 10:42 · 1 job parked',
      tone: 'warning',
      icon: 'i-tabler-player-pause',
      action: 'Resume squad',
      meter: { label: 'Allowance this week', value: '$6.20 of $20', pct: 31 }
    }
  },
  {
    title: 'Quota reserve reached',
    what: 'Vivi runs on your Claude subscription, and the 5-hour window passed 80%. Its next job waits; Cid runs on another agent, so it carries on.',
    stripPause: false,
    tiles: [
      { familiar: VIVI, state: 'waiting' },
      { familiar: CID, state: 'working' }
    ],
    peekFamiliar: VIVI,
    peek: base({
      status: 'Waiting',
      statusColor: 'neutral',
      banner: {
        tone: 'neutral',
        icon: 'i-tabler-hourglass',
        text: 'Claude window at 82%. Resumes when it resets at 14:10.'
      },
      nextUp: ['WS9-7 · Folder tabs: overflow menu'],
      note: 'The job in progress finished; only new ones wait.'
    }),
    box: {
      banner: 'Vivi waiting for the Claude window (resets 14:10)',
      tone: 'neutral',
      icon: 'i-tabler-hourglass',
      action: 'Details',
      meter: { label: 'Claude 5-hour window', value: '82% · stops at 80%', pct: 82 }
    }
  },
  {
    title: 'Allowance spent',
    what: 'API-billed work used this week’s $20. Everything that would spend waits; you can allow one job or raise the allowance.',
    stripPause: false,
    tiles: [
      { familiar: VIVI, state: 'waiting' },
      { familiar: CID, state: 'needs' }
    ],
    peekFamiliar: CID,
    peek: base({
      status: 'Waiting',
      statusColor: 'neutral',
      banner: {
        tone: 'warning',
        icon: 'i-tabler-wallet',
        text: 'This week’s allowance is spent ($20 of $20).',
        action: 'Raise'
      },
      attention: ['Allow one job past the allowance?'],
      nextUp: ['WS30-12 · Board: stale In Progress nudge copy'],
      note: 'Resets Monday 00:00.'
    }),
    box: {
      banner: 'Allowance spent · resets Monday',
      tone: 'warning',
      icon: 'i-tabler-wallet',
      action: 'Raise',
      meter: { label: 'Allowance this week', value: '$20.00 of $20', pct: 100 }
    },
    ask: {
      text: 'Cid wants to run WS30-12 past the allowance (about $0.40).',
      context: 'Cid · Kleron · spend',
      actions: ['Allow once', 'Raise allowance', 'Wait']
    }
  }
] as const

const decided = [
  'U18 · A pause button above the tiles is the strip signal.',
  'U18 · Squad pause and per-Familiar pause.',
  'U18 · Pausing parks a running job at its next step.',
  'U18 · Each job that would spend raises its own “Allow once”.'
]

const questions: { t: string; d: string }[] = []
</script>
