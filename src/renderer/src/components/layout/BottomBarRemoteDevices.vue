<template>
  <!-- Shown only while a device is actually connected: a paired phone in a
       pocket is not news, a phone that can see this desk right now is (R1-1). -->
  <UPopover v-if="remote.connectedCount > 0">
    <UTooltip :text="title">
      <button
        type="button"
        class="flex items-center gap-1.5 rounded px-1.5 hover:bg-elevated transition-colors cursor-pointer"
        :aria-label="`${label} — paired devices`"
      >
        <UIcon
          name="i-tabler-device-mobile"
          class="size-3.5"
        />
        <span class="tabular-nums font-medium">{{ label }}</span>
      </button>
    </UTooltip>
    <template #content>
      <div class="w-72 space-y-2 p-3 text-xs">
        <div
          v-for="device in remote.devices"
          :key="device.id"
          class="flex items-center gap-2"
        >
          <span
            class="size-2 shrink-0 rounded-full"
            :class="remote.connectedIds.has(device.id) ? 'bg-success' : 'bg-muted'"
          />
          <div class="min-w-0 flex-1">
            <div class="truncate font-medium">{{ device.name }}</div>
            <div class="truncate text-muted">
              {{ device.scope === 'read' ? 'Can watch' : 'Can send' }} ·
              {{ remote.connectedIds.has(device.id) ? 'Connected' : remote.lastSeen(device) }}
            </div>
          </div>
          <UButton
            label="Revoke"
            size="xs"
            color="error"
            variant="subtle"
            @click="revoke(device)"
          />
        </div>
        <div class="flex items-center gap-2 border-t border-default pt-2">
          <UButton
            label="Disconnect all"
            size="xs"
            color="error"
            variant="link"
            @click="disconnectAll"
          />
          <UButton
            label="Remote settings"
            size="xs"
            variant="link"
            color="neutral"
            trailing-icon="i-tabler-arrow-right"
            class="ml-auto"
            @click="openSettingsAt({ section: 'remote' })"
          />
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import type { RemoteDeviceSummary } from '@shared/remote/types'
import { useRemoteStore } from '@renderer/stores/remote'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'

const remote = useRemoteStore()
let release: (() => void) | null = null

onMounted(() => {
  release = remote.hydrate()
})
onBeforeUnmount(() => release?.())

const label = computed(() =>
  remote.connectedCount === 1 ? '1 device' : `${remote.connectedCount} devices`
)
const title = computed(() => {
  const names = remote.devices
    .filter((d) => remote.connectedIds.has(d.id))
    .map((d) => d.name)
    .join(', ')
  return names ? `${names} connected — click to manage` : 'Paired devices'
})

function revoke(device: RemoteDeviceSummary): void {
  void remote.revoke(device)
}
function disconnectAll(): void {
  void remote.disconnectAll()
}
</script>
