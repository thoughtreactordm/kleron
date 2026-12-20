<template>
  <UModal
    title="Restart Widget Backend"
    description="Restart a companion backend process for an enabled widget."
  >
    <template #body>
      <div class="space-y-3">
        <UAlert
          v-if="!allowBackends"
          color="warning"
          variant="subtle"
          icon="i-tabler-shield-off"
          title="Companion backends are disabled"
          description="Turn on “Allow widget backends” in Settings → Widgets before starting or restarting companion processes."
        />

        <UEmpty
          v-if="backendWidgets.length === 0"
          variant="naked"
          icon="i-tabler-terminal-2"
          title="No widget backends active"
          description="Approved, enabled v3 widgets that declare a companion backend appear here."
        />

        <div
          v-else
          class="divide-y divide-default"
        >
          <div
            v-for="item in backendWidgets"
            :key="item.id"
            class="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
          >
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="truncate font-medium text-sm">{{ item.name }}</span>
                <UBadge
                  :label="item.status.state"
                  :color="statusColor(item.status.state)"
                  variant="subtle"
                  size="xs"
                />
                <UBadge
                  :label="item.runtime === 'system-node' ? 'system-node' : 'node'"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                />
              </div>
              <p class="truncate text-xs text-muted">
                {{ item.entry }}
              </p>
              <p
                v-if="item.status.error"
                class="truncate text-xs text-error"
              >
                {{ item.status.error }}
              </p>
            </div>
            <UButton
              icon="i-tabler-rotate-clockwise"
              label="Restart"
              color="neutral"
              variant="outline"
              size="xs"
              :loading="restartingId === item.id"
              :disabled="!allowBackends || restartingId !== null"
              @click="restart(item.id)"
            />
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end">
        <UButton
          variant="ghost"
          color="neutral"
          label="Close"
          @click="emit('close', null)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { WidgetBackendState, WidgetBackendStatus } from '@shared/widgets'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWidgetStore } from '@renderer/stores/widgets'

const emit = defineEmits<{
  close: [restartedId: string | null]
}>()

const widgetStore = useWidgetStore()
const settings = useSettingsStore()
const restartingId = ref<string | null>(null)

const allowBackends = computed(() => settings.get('widgets.allowBackends') === true)

const backendWidgets = computed(() =>
  widgetStore.allWidgets
    .filter(
      (w) =>
        w.source === 'external' &&
        (w.manifest.apiVersion ?? 0) >= 3 &&
        !w.approval &&
        widgetStore.isWidgetEnabled(w.manifest.id) &&
        w.manifest.backend &&
        w.manifest.permissions?.['backend.process'] === true
    )
    .map((w) => ({
      id: w.manifest.id,
      name: w.manifest.name,
      entry: w.manifest.backend!.entry,
      runtime: w.manifest.backend!.runtime ?? 'node',
      status: (widgetStore.backendStatuses[w.manifest.id] ?? {
        state: 'stopped'
      }) satisfies WidgetBackendStatus
    }))
)

function statusColor(state: WidgetBackendState): 'success' | 'info' | 'error' | 'neutral' {
  switch (state) {
    case 'running':
      return 'success'
    case 'starting':
      return 'info'
    case 'crashed':
      return 'error'
    default:
      return 'neutral'
  }
}

onMounted(() => {
  for (const item of backendWidgets.value) {
    void widgetStore.refreshBackendStatus(item.id)
  }
})

async function restart(id: string): Promise<void> {
  restartingId.value = id
  try {
    const status = await widgetStore.restartWidgetBackend(id)
    if (status) emit('close', id)
  } finally {
    restartingId.value = null
  }
}
</script>
