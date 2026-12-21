<template>
  <section
    class="flex shrink-0 flex-col gap-3 rounded-xl border border-default bg-default px-3 py-2.5"
  >
    <div class="flex items-center gap-2">
      <UIcon
        name="i-tabler-paw"
        class="size-4 text-muted"
      />
      <h2 class="flex-1 text-sm font-semibold text-highlighted">Squad</h2>
      <span class="type-micro text-dimmed">2 of 10 on · 1 of 2 working</span>
    </div>

    <!-- The roster, one line per Familiar -->
    <ul class="flex flex-col gap-1.5">
      <li
        v-for="r in roster"
        :key="r.familiar.id"
        class="flex items-center gap-2"
      >
        <FamiliarAvatar
          :look="r.familiar.look"
          :expression="r.expression"
          :size="20"
        />
        <span class="text-sm font-medium text-highlighted">{{ r.familiar.name }}</span>
        <span class="type-supporting min-w-0 flex-1 truncate text-muted">{{ r.doing }}</span>
      </li>
    </ul>

    <!-- What's scheduled next -->
    <div class="type-supporting flex items-center gap-2 text-toned">
      <UIcon
        name="i-tabler-calendar-clock"
        class="size-3.5 shrink-0 text-dimmed"
      />
      <span class="min-w-0 truncate">Next: Cid's morning pass, tomorrow 09:00</span>
    </div>

    <!-- The meters from round 1 -->
    <div class="flex flex-col gap-1 text-sm">
      <div class="flex justify-between">
        <span class="text-muted">Allowance this week</span
        ><span class="text-default">$6.20 of $20</span>
      </div>
      <UProgress
        :model-value="31"
        size="xs"
      />
    </div>
    <div class="flex flex-col gap-1 text-sm">
      <div class="flex justify-between">
        <span class="text-muted">Claude 5-hour window</span
        ><span class="text-default">41% · stops at 80%</span>
      </div>
      <UProgress
        :model-value="41"
        size="xs"
        color="neutral"
      />
    </div>

    <!-- One switch to stop everything -->
    <div class="flex items-center gap-1.5 border-t border-default pt-2">
      <UButton
        icon="i-tabler-player-pause"
        label="Pause squad"
        size="xs"
        color="warning"
        variant="soft"
      />
      <span class="type-micro flex-1 text-dimmed">Running jobs park; nothing new starts</span>
      <UTooltip text="Squad settings">
        <UButton
          icon="i-tabler-settings"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Squad settings"
        />
      </UTooltip>
    </div>
  </section>
</template>

<script setup lang="ts">
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { CID, VIVI } from './fixtures'

const roster = [
  { familiar: VIVI, expression: 'working', doing: 'WS9-4 · Dock tabs, in Kleron' },
  { familiar: CID, expression: 'idle', doing: 'Idle · 1 card next up' }
] as const
</script>
