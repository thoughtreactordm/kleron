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
        >Mock 1 v5 (round 3) · real Nuxt UI, the app's default theme</span
      >
    </div>
    <div class="flex min-h-0 flex-1">
      <MockStrip
        :at-hub="view === 'hub'"
        :highlight-squad="view === 'states'"
      >
        <MockFamiliarTile
          :familiar="VIVI"
          state="working"
          :selected="view === 'hub'"
          detail="WS9-4 · Dock tabs, in Kleron"
        />
        <MockFamiliarTile
          :familiar="CID"
          :state="view === 'hub' ? 'idle' : 'needs'"
        />
      </MockStrip>
      <div class="flex min-w-0 flex-1 gap-2 p-2 ps-0">
        <template v-if="view === 'hub'">
          <MockThread />
          <div class="flex w-80 shrink-0 flex-col gap-2">
            <MockNeedsYou />
            <MockSquadBox />
          </div>
        </template>
        <MockBoard v-else-if="view === 'board'" />
        <MockStates v-else />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import MockStrip from './MockStrip.vue'
import MockFamiliarTile from './MockFamiliarTile.vue'
import MockThread from './MockThread.vue'
import MockNeedsYou from './MockNeedsYou.vue'
import MockSquadBox from './MockSquadBox.vue'
import MockBoard from './MockBoard.vue'
import MockStates from './MockStates.vue'
import { CID, VIVI } from './fixtures'

const view = ref(import.meta.env.VITE_MOCK_VIEW || 'hub')
const tabs: TabsItem[] = [
  { label: "Hub · Vivi's thread", value: 'hub', icon: 'i-lucide-message-circle' },
  { label: 'Board · Agent To Do', value: 'board', icon: 'i-lucide-square-kanban' },
  { label: 'Familiar tiles (reference)', value: 'states', icon: 'i-lucide-book-open' }
]
</script>
