<template>
  <div class="flex-1 overflow-y-auto rounded-xl border border-default bg-default p-6">
    <UAlert
      color="info"
      variant="subtle"
      icon="i-tabler-info-circle"
      class="mb-5 max-w-3xl"
      title="A reference sheet, not a screen"
      description="Familiar tiles live in the Spaces strip on the far left, at the bottom (highlighted now). Hover a tile for its peek; click it for its thread. Try hovering Vivi or Cid in the strip."
    />

    <h2 class="type-item-title text-highlighted">The states of a Familiar's tile</h2>
    <p class="type-supporting mb-4 max-w-2xl text-muted">
      Same size, chip and colours as a space tile. The avatar's own expression carries the rest.
    </p>
    <div class="mb-8 grid grid-cols-5 gap-3">
      <UCard
        v-for="s in states"
        :key="s.state"
        variant="subtle"
        :ui="{ body: 'flex flex-col items-center gap-2 text-center' }"
      >
        <MockFamiliarTile
          :familiar="s.familiar"
          :state="s.state"
          :count="2"
          :detail="s.detail"
          :peek="false"
        />
        <span class="text-sm font-semibold text-highlighted">{{ s.label }}</span>
        <span class="type-supporting text-muted">{{ s.tip }}</span>
      </UCard>
    </div>

    <div class="mb-8 flex flex-wrap items-start gap-8">
      <div>
        <h2 class="type-item-title text-highlighted">The peek (on hover)</h2>
        <p class="type-supporting mb-3 max-w-sm text-muted">
          SpacePeek's layout for a Familiar: status, what waits on you, the running job, what's
          next, a three-up tally, then actions.
        </p>
        <div class="flex gap-3">
          <UCard
            v-for="f in [VIVI, CID]"
            :key="f.id"
            variant="outline"
            :ui="{ body: 'p-0 sm:p-0' }"
            class="w-72"
          >
            <MockFamiliarPeek :familiar="f" />
          </UCard>
        </div>
      </div>
      <div>
        <h2 class="type-item-title text-highlighted">Cid's colour</h2>
        <p class="type-supporting mb-3 max-w-xs text-muted">
          The theme's primary is amber. Slate keeps Cid clear of it.
        </p>
        <div class="flex gap-3">
          <UCard
            v-for="c in cidColours"
            :key="c.label"
            variant="subtle"
            :ui="{ body: 'flex flex-col items-center gap-2' }"
          >
            <FamiliarAvatar
              :look="c.familiar.look"
              expression="idle"
              :size="64"
              :badge="false"
            />
            <div class="flex items-center gap-2">
              <MockFamiliarTile
                :familiar="c.familiar"
                state="needs"
                :count="1"
                :peek="false"
              />
              <UBadge
                :label="`Cid · next up`"
                color="neutral"
                variant="soft"
                size="sm"
              >
                <template #leading>
                  <FamiliarAvatar
                    :look="c.familiar.look"
                    expression="idle"
                    :size="16"
                  />
                </template>
              </UBadge>
            </div>
            <span class="text-sm font-semibold text-highlighted">{{ c.label }}</span>
          </UCard>
        </div>
      </div>
    </div>

    <h2 class="type-item-title mb-2 text-highlighted">Open question</h2>
    <div class="flex max-w-3xl flex-col gap-2">
      <UAlert
        v-for="(q, i) in questions"
        :key="i"
        color="neutral"
        variant="subtle"
        :title="`${i + 1}. ${q.t}`"
        :description="q.d"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import MockFamiliarTile from './MockFamiliarTile.vue'
import MockFamiliarPeek from './MockFamiliarPeek.vue'
import { CID, CID_AMBER, VIVI } from './fixtures'

const states = [
  { state: 'idle', familiar: CID, label: 'Idle', tip: 'No dot' },
  {
    state: 'working',
    familiar: VIVI,
    label: 'Working',
    detail: 'WS9-4 in Kleron',
    tip: 'Green dot, like a running space'
  },
  {
    state: 'needs',
    familiar: CID,
    label: 'Needs you',
    tip: 'Amber count, like a space that needs you'
  },
  {
    state: 'waiting',
    familiar: VIVI,
    label: 'Waiting',
    detail: 'waiting: quota at 80%',
    tip: 'Dimmed and asleep; the peek says why'
  },
  {
    state: 'done',
    familiar: VIVI,
    label: 'Just finished',
    tip: 'Happy for a few seconds, then idle'
  }
] as const

const cidColours = [
  { label: 'Amber (round 1)', familiar: CID_AMBER },
  { label: 'Slate', familiar: CID }
]

const questions = [
  {
    t: 'Round 3: coordination between Familiars',
    d: 'See the chat. On the Board tab, "Acceptance criteria for dock tab overflow" is a card Vivi filed while working WS9-4. It was routed to Cid like any other card, and shows where it came from.'
  }
]
</script>
