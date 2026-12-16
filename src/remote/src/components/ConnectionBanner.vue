<template>
  <Transition
    enter-active-class="transition duration-150"
    enter-from-class="opacity-0 -translate-y-1"
    leave-active-class="transition duration-150"
    leave-to-class="opacity-0 -translate-y-1"
  >
    <div
      v-if="visible"
      class="shrink-0 px-3 pt-2"
    >
      <UAlert
        :icon="status.state === 'connecting' ? 'i-lucide-loader-circle' : 'i-lucide-cloud-off'"
        :color="status.state === 'connecting' ? 'neutral' : 'warning'"
        variant="subtle"
        size="sm"
        :description="message"
        :ui="{ icon: status.state === 'connecting' ? 'animate-spin' : '' }"
      />
    </div>
  </Transition>
</template>

<script setup lang="ts">
/**
 * One line saying whether the phone can reach the desktop.
 *
 * Silent while things work: a banner that is always there stops being read, and
 * the point is to answer "is what I'm looking at current?" the moment it isn't.
 */
import { computed } from 'vue'
import type { RemoteConnectionStatus } from '../shim/types'

const props = defineProps<{ status: RemoteConnectionStatus }>()

const visible = computed(() => props.status.state !== 'live')

const message = computed(() =>
  props.status.state === 'connecting'
    ? 'Reconnecting to the desktop…'
    : (props.status.error ?? 'Not connected to the desktop')
)
</script>
