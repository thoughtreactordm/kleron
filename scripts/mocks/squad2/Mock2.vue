<template>
  <div class="flex h-screen flex-col">
    <div class="flex items-center gap-3 border-b border-default px-3 py-1.5">
      <UTabs
        v-model="view"
        :items="tabs"
        :content="false"
        variant="link"
        size="sm"
      />
      <span class="type-micro ms-auto text-dimmed"
        >Mock 2 v2 · six rounds · real Nuxt UI, the app's default theme</span
      >
    </div>
    <div class="flex min-h-0 flex-1">
      <MockStrip :at-hub="view === 'add' || view === 'first'">
        <UTooltip
          v-if="view === 'pause'"
          text="Squad paused · click to resume"
          :content="{ side: 'right' }"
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
          :familiar="VIVI"
          :state="view === 'pause' ? 'paused' : 'working'"
        />
        <MockFamiliarTile
          :familiar="CID"
          :state="view === 'pause' ? 'paused' : view === 'first' ? 'idle' : 'idle'"
        />
      </MockStrip>
      <div class="flex min-w-0 flex-1 p-2 ps-0">
        <AddFamiliar v-if="view === 'add'" />
        <FirstRun v-else-if="view === 'first'" />
        <JobChat v-else-if="view === 'job'" />
        <PauseStates v-else-if="view === 'pause'" />
        <PopoverTab v-else-if="view === 'popover'" />
        <ProfessorTab v-else />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import MockStrip from '../squad/MockStrip.vue'
import MockFamiliarTile from '../squad/MockFamiliarTile.vue'
import { CID, VIVI } from '../squad/fixtures'
import AddFamiliar from './AddFamiliar.vue'
import FirstRun from './FirstRun.vue'
import JobChat from './JobChat.vue'
import PauseStates from './PauseStates.vue'
import PopoverTab from './PopoverTab.vue'
import ProfessorTab from './ProfessorTab.vue'

const view = ref(import.meta.env.VITE_MOCK_VIEW || 'add')
const tabs: TabsItem[] = [
  { label: 'A · Adding a Familiar', value: 'add', icon: 'i-tabler-plus' },
  { label: 'B · First run', value: 'first', icon: 'i-tabler-sparkles' },
  { label: 'C · Inside a job', value: 'job', icon: 'i-tabler-message-2-code' },
  { label: 'D · Pause and waiting', value: 'pause', icon: 'i-tabler-player-pause' },
  { label: 'E · Tile click', value: 'popover', icon: 'i-tabler-layout-bottombar-expand' },
  { label: 'F · Professor', value: 'professor', icon: 'i-tabler-school' }
]
</script>
