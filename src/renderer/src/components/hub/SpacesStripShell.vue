<template>
  <SpacesStrip
    id="spaces-strip"
    :spaces="strip.spaces.value"
    :current-id="strip.currentId.value"
    :at-hub="!appStore.currentProject"
    @hub="strip.goHub"
    @close="strip.open.value = false"
    @select="strip.switchTo"
    @suspend="strip.suspend"
    @toggle-pin="strip.togglePin"
  >
    <template #bottom>
      <UDropdownMenu
        :items="proofItems"
        :content="{ side: 'right', align: 'end' }"
        size="sm"
      >
        <UButton
          icon="i-lucide-flask-conical"
          aria-label="Strip proof controls"
          color="neutral"
          variant="ghost"
          size="xs"
          class="text-dimmed"
        />
      </UDropdownMenu>
    </template>
  </SpacesStrip>
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import SpacesStrip from './SpacesStrip.vue'
import { useAppStore } from '@renderer/stores/app'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'

// WS35 strip proof: wires the mock strip state into the strip and adds a
// proof-only menu for exercising the H19 sort and the logo attention dot.

const appStore = useAppStore()
const strip = useSpacesStrip()

const proofItems: DropdownMenuItem[][] = [
  [{ label: 'Strip proof', type: 'label' }],
  [
    {
      label: 'Raise attention on a random space',
      icon: 'i-lucide-bell-plus',
      onSelect: () => strip.raiseAttention()
    },
    {
      label: 'Resolve all attention',
      icon: 'i-lucide-bell-off',
      onSelect: () => strip.resolveAll()
    },
    {
      label: 'Open another live space',
      icon: 'i-lucide-plus',
      onSelect: () => strip.addLiveSpace()
    }
  ],
  [{ label: 'Reset mock spaces', icon: 'i-lucide-rotate-ccw', onSelect: () => strip.reset() }]
]
</script>
