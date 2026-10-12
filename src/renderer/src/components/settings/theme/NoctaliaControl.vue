<template>
  <div class="ml-auto w-80 max-w-full space-y-2 text-right">
    <div class="flex flex-wrap items-center justify-end gap-2">
      <USelect
        v-model="source"
        :items="sourceItems"
        class="w-48"
        aria-label="Color source"
      />
      <span
        v-if="source === 'noctalia'"
        class="text-xs text-muted"
        role="status"
      >
        {{ statusLabel }}
      </span>
    </div>
    <template v-if="source === 'noctalia'">
      <p
        v-if="noctaliaStatus?.state === 'error'"
        class="text-sm text-error"
        role="alert"
      >
        {{ noctaliaStatus.message }}
      </p>
      <UCollapsible
        class="flex w-full flex-col items-end gap-2"
        :ui="{ content: 'w-full' }"
      >
        <UButton
          label="Setup"
          trailing-icon="i-lucide-chevron-down"
          color="neutral"
          variant="link"
          size="sm"
        />
        <template #content>
          <div class="space-y-2">
            <div class="flex flex-wrap items-center justify-end gap-2">
              <USelect
                v-model="version"
                :items="versionItems"
                aria-label="Noctalia version for setup"
                class="w-48"
                size="sm"
              />
              <UButton
                :loading="installing"
                size="sm"
                @click="setup"
              >
                Set up Noctalia
              </UButton>
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                :loading="retrying"
                @click="retry"
              >
                Retry sync
              </UButton>
            </div>
            <p
              v-if="!synced"
              class="text-xs text-muted"
            >
              {{ setupMessage || 'Install the template, then apply a Noctalia color scheme.' }}
            </p>
          </div>
        </template>
      </UCollapsible>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { NoctaliaVersion, ThemeColorSource } from '@shared/theme/noctalia'
import { useSettingsStore } from '@renderer/stores/settings'
import { noctaliaStatus } from '@renderer/composables/useThemeSync'
import { notifyError } from '@renderer/utils/notifyError'

const settings = useSettingsStore()
const version = ref<NoctaliaVersion>('auto')
const installing = ref(false)
const retrying = ref(false)
const setupMessage = ref('')
const synced = computed(() => noctaliaStatus.value?.state === 'synced')
const statusLabel = computed(() => {
  switch (noctaliaStatus.value?.state) {
    case 'synced':
      return 'Synced'
    case 'error':
      return 'Sync failed'
    case 'waiting':
      return 'Waiting for palette'
    default:
      return 'Connecting…'
  }
})
const sourceItems = [
  { label: 'Kleron', value: 'kleron' },
  { label: 'Noctalia', value: 'noctalia' }
]
const versionItems = [
  { label: 'Detect automatically', value: 'auto' },
  { label: 'Quickshell v4', value: 'v4' },
  { label: 'Noctalia v5+', value: 'v5' }
]
const source = computed({
  get: () => settings.get('theme.colorSource'),
  set: (value: ThemeColorSource) => {
    settings
      .set('theme.colorSource', value)
      .catch((error) => notifyError({ title: 'Could not change color source', error }))
  }
})

async function setup(): Promise<void> {
  installing.value = true
  try {
    const result = await window.api.noctaliaSetup(version.value)
    setupMessage.value =
      result.version === 'v4'
        ? 'Enable User templates in Noctalia → Color Scheme → Templates, then apply a color scheme.'
        : 'Reload Noctalia’s configuration, then apply a color scheme.'
    version.value = result.version
  } catch (error) {
    notifyError({ title: 'Could not set up Noctalia', error })
  } finally {
    installing.value = false
  }
}

async function retry(): Promise<void> {
  retrying.value = true
  try {
    await window.api.noctaliaRetry()
  } catch (error) {
    notifyError({ title: 'Could not retry Noctalia sync', error })
  } finally {
    retrying.value = false
  }
}
</script>
