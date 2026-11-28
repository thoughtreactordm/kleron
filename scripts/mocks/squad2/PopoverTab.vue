<template>
  <div class="flex min-w-0 flex-1 gap-3">
    <div class="relative flex min-w-0 flex-1 rounded-xl border border-default bg-default/60">
      <span class="type-micro absolute top-3 right-4 text-dimmed"
        >Your space stays behind the popover</span
      >
      <!-- Anchored near the tile at the bottom of the strip -->
      <div class="absolute bottom-3 left-2">
        <MockFamiliarPopover
          :familiar="VIVI"
          status="Working"
          status-color="success"
          expression="working"
        >
          <div class="flex gap-2">
            <FamiliarAvatar
              :look="VIVI.look"
              expression="idle"
              :size="22"
            />
            <div class="rounded-lg bg-elevated px-2.5 py-1.5 text-sm text-default">
              Main was red from a stale useToast import. Fixed; you merged it at 08:40.
            </div>
          </div>
          <div
            v-for="j in jobs"
            :key="j.text"
            class="ms-7 flex items-center gap-2 rounded-md border border-default bg-muted px-2 py-1.5"
          >
            <UIcon
              :name="j.icon"
              class="size-3.5 shrink-0"
              :class="j.cls"
            />
            <span class="type-supporting min-w-0 flex-1 truncate text-default">{{ j.text }}</span>
            <ULink class="type-micro text-primary">{{ j.link }}</ULink>
          </div>
          <div class="max-w-xs self-end rounded-lg bg-accented px-2.5 py-1.5 text-sm text-default">
            Also keep the width when a tab is popped out and back.
          </div>
          <div class="type-micro ms-7 flex items-center gap-1.5 text-muted">
            <UIcon
              name="i-lucide-corner-down-right"
              class="size-3"
            />
            Steered WS9-4 · Vivi reads it at its next step
          </div>
        </MockFamiliarPopover>
      </div>
    </div>
    <QuestionsPanel
      :questions="questions"
      :decided="decided"
    />
  </div>
</template>

<script setup lang="ts">
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { VIVI } from '../squad/fixtures'
import MockFamiliarPopover from './MockFamiliarPopover.vue'
import QuestionsPanel from './QuestionsPanel.vue'

const jobs = [
  {
    icon: 'i-lucide-circle-check',
    cls: 'text-success',
    text: 'Fixed typecheck:web on main · PR #412 merged',
    link: 'Job chat'
  },
  {
    icon: 'i-lucide-loader-circle',
    cls: 'text-success animate-spin',
    text: 'WS9-4 · Dock tabs keep their width · 14m',
    link: 'Open job'
  },
  {
    icon: 'i-lucide-hand',
    cls: 'text-warning',
    text: 'Reply on PR #409 waits for you',
    link: 'Needs you'
  }
]

const decided = [
  'U13 · Hover shows the peek; a click opens this popover, anchored to the tile.',
  'U21 · Closes on Escape or a click outside; header and job-line jumps as shown.'
]

const questions: { t: string; d: string }[] = []
</script>
