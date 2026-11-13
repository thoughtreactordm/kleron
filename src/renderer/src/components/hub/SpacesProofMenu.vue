<template>
  <!-- WS35 proof only: drives the mock attention feed and spaces. -->
  <UDropdownMenu
    :items="items"
    :content="{ side: 'right', align: 'end' }"
    size="sm"
  >
    <UButton
      icon="i-lucide-flask-conical"
      aria-label="Spaces proof controls"
      color="neutral"
      variant="ghost"
      size="xs"
      class="text-dimmed"
    />
  </UDropdownMenu>
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'

const strip = useSpacesStrip()

const items: DropdownMenuItem[][] = [
  [{ label: 'Spaces proof', type: 'label' }],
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
