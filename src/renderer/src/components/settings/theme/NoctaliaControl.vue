<template>
  <div class="ml-auto w-80 max-w-full space-y-2 text-right">
    <div class="flex flex-wrap items-center justify-end gap-2">
      <USelect
        v-model="source"
        :items="sourceItems"
        value-key="value"
        class="w-48"
        aria-label="Color source"
      />
      <span
        v-if="source !== 'kleron'"
        class="text-xs text-muted"
        role="status"
      >
        {{ statusLabel }}
      </span>
    </div>
    <template v-if="source !== 'kleron'">
      <SettingsBanner
        :show="noctaliaStatus?.state === 'error'"
        tone="error"
        placement="inline"
        :description="noctaliaStatus?.state === 'error' ? noctaliaStatus.message : undefined"
        retry
        retry-label="Retry sync"
        :retry-loading="retrying"
        class="text-left"
        @retry="retry"
      />
      <UCollapsible
        class="flex w-full flex-col items-end gap-2"
        :ui="{ content: 'w-full' }"
      >
        <UButton
          :label="needsTemplate ? 'Setup' : 'Sync'"
          trailing-icon="i-tabler-chevron-down"
          color="neutral"
          variant="link"
          size="sm"
        />
        <template #content>
          <div class="space-y-2">
            <div class="flex flex-wrap items-center justify-end gap-2">
              <USelect
                v-if="source === 'noctalia'"
                v-model="version"
                :items="versionItems"
                value-key="value"
                aria-label="Noctalia version for setup"
                class="w-48"
                size="sm"
              />
              <UButton
                v-if="needsTemplate"
                :loading="installing"
                size="sm"
                @click="setup"
              >
                Set up {{ sourceLabel }}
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
              {{ setupMessage || HINTS[source] }}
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
import SettingsBanner from '../SettingsBanner.vue'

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
const sourceItems: { label: string; value: ThemeColorSource }[] = [
  { label: 'Kleron', value: 'kleron' },
  { label: 'Noctalia', value: 'noctalia' },
  { label: 'matugen', value: 'matugen' },
  { label: 'KDE Plasma', value: 'kde' },
  { label: 'Omarchy', value: 'omarchy' }
]
const HINTS: Record<ThemeColorSource, string> = {
  kleron: '',
  noctalia: 'Install the template, then apply a Noctalia color scheme.',
  matugen: 'Install the template, then run matugen to generate colors.',
  kde: 'Reads your Plasma color scheme from kdeglobals.',
  omarchy: 'Reads colors.toml from the current Omarchy theme.'
}
const versionItems = [
  { label: 'Detect automatically', value: 'auto' },
  { label: 'Quickshell v4', value: 'v4' },
  { label: 'Noctalia v5+', value: 'v5' }
]
const source = computed({
  get: () => settings.get('theme.colorSource'),
  set: (value: ThemeColorSource) => {
    setupMessage.value = ''
    settings
      .set('theme.colorSource', value)
      .catch((error) => notifyError({ title: 'Could not change color source', error }))
  }
})
// KDE and Omarchy are read in place; Noctalia and matugen write through a template.
const needsTemplate = computed(() => source.value === 'noctalia' || source.value === 'matugen')
const sourceLabel = computed(
  () => sourceItems.find((item) => item.value === source.value)?.label ?? ''
)

async function setup(): Promise<void> {
  installing.value = true
  try {
    if (source.value === 'matugen') {
      await window.api.matugenSetup()
      setupMessage.value =
        'Run matugen (for example `matugen image <wallpaper>`) to generate colors.'
      return
    }
    const result = await window.api.noctaliaSetup(version.value)
    setupMessage.value =
      result.version === 'v4'
        ? 'Enable User templates in Noctalia → Color Scheme → Templates, then apply a color scheme.'
        : 'Reload Noctalia’s configuration, then apply a color scheme.'
    version.value = result.version
  } catch (error) {
    notifyError({ title: `Could not set up ${sourceLabel.value}`, error })
  } finally {
    installing.value = false
  }
}

async function retry(): Promise<void> {
  retrying.value = true
  try {
    await window.api.noctaliaRetry()
  } catch (error) {
    notifyError({ title: `Could not retry ${sourceLabel.value} sync`, error })
  } finally {
    retrying.value = false
  }
}
</script>
