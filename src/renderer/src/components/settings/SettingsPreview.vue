<template>
  <SettingsSection section="preview">
    <div class="space-y-8">
      <div v-show="vis('preview.buildConfigs')">
        <p class="type-section-label text-muted mb-4">Active Configuration</p>
        <div class="space-y-4">
          <UFormField
            label="Active Config"
            description="Select which build configuration to use in the Preview panel"
          >
            <template v-if="previewConfigStore.hasProject">
              <USelect
                :model-value="previewConfigStore.activeConfig"
                :items="previewConfigStore.configNames"
                class="w-48"
                @update:model-value="previewConfigStore.setActive($event)"
              />
            </template>
            <p
              v-else
              class="text-sm text-muted italic"
            >
              Open a project to configure build settings.
            </p>
          </UFormField>
        </div>
      </div>

      <UFormField
        v-show="vis('preview.defaultCwd')"
        :label="label('preview.defaultCwd')"
        description="Which folder the dev server runs in. Active repo follows the Picker (each workspace folder previews its own app); PM root is always the opened project."
      >
        <USelect
          v-model="previewDefaultCwd"
          :items="WORKING_DIR_ITEMS"
          value-key="value"
          class="w-48"
        />
      </UFormField>

      <UFormField
        v-show="vis('preview.autoStartOnProjectOpen')"
        :label="label('preview.autoStartOnProjectOpen')"
        description="Automatically start the preview dev server when a project is opened."
      >
        <USwitch v-model="previewAutoStart" />
      </UFormField>

      <UFormField
        v-show="vis('preview.defaultZoom')"
        :label="label('preview.defaultZoom')"
        description="Page zoom new preview sessions start at. Adjust a running session from the preview toolbar or with Ctrl+Alt + / - / 0."
      >
        <USelect
          v-model="previewDefaultZoom"
          :items="ZOOM_ITEMS"
          value-key="value"
          class="w-48"
        />
      </UFormField>

      <div v-show="anyVis('preview.captureScreenshots', 'insights.defaultTab')">
        <p class="type-section-label text-muted mb-4">Inspection</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('preview.captureScreenshots')"
            :label="label('preview.captureScreenshots')"
            description="Automatically capture an element screenshot when picking in the preview. Can also be toggled from the preview toolbar."
          >
            <USwitch v-model="previewCaptureScreenshots" />
          </UFormField>
          <UFormField
            v-show="vis('insights.defaultTab')"
            :label="label('insights.defaultTab')"
            description="Which tab opens by default in the Insights dev-tools panel."
          >
            <USelect
              v-model="insightsDefaultTab"
              :items="INSIGHTS_TAB_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>
        </div>
      </div>

      <div v-show="vis('preview.buildConfigs')">
        <div class="flex items-center justify-between mb-4">
          <p class="type-section-label text-muted">Build Configurations</p>
          <UButton
            size="xs"
            variant="soft"
            icon="i-lucide-plus"
            :disabled="!previewConfigStore.hasProject"
            @click="previewConfigStore.addConfig()"
          >
            Add Config
          </UButton>
        </div>
        <div
          v-if="!previewConfigStore.hasProject"
          class="text-sm text-muted italic"
        >
          Open a project to configure build settings.
        </div>
        <div
          v-else
          class="space-y-6"
        >
          <div
            v-for="(config, idx) in previewConfigStore.configs"
            :key="idx"
            class="rounded-lg border border-default p-4 space-y-3"
          >
            <div class="flex items-center justify-between">
              <UFormField
                label="Name"
                class="flex-1 mr-3"
              >
                <UInput
                  :model-value="config.name"
                  class="w-full"
                  @update:model-value="previewConfigStore.updateConfig(idx, 'name', $event)"
                />
              </UFormField>
              <UButton
                v-if="previewConfigStore.configs.length > 1"
                size="xs"
                color="error"
                variant="ghost"
                icon="i-lucide-x"
                @click="previewConfigStore.removeConfig(idx)"
              />
            </div>
            <UFormField
              label="Command"
              description="Shell command to run (e.g. npm run dev, npm run storybook)"
            >
              <UInput
                :model-value="config.command"
                class="w-full font-mono"
                @update:model-value="previewConfigStore.updateConfig(idx, 'command', $event)"
              />
            </UFormField>
            <UFormField
              label="Working Directory"
              description="Optional cwd override (for monorepos)"
            >
              <UInput
                :model-value="config.cwd || ''"
                class="w-full font-mono"
                placeholder="(project root)"
                @update:model-value="
                  previewConfigStore.updateConfig(idx, 'cwd', $event || undefined)
                "
              />
            </UFormField>
          </div>
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { usePreviewConfigStore } from '@renderer/stores/previewConfig'
import type { SettingsSchema } from '@shared/settings/schema'
import { PREVIEW_ZOOM_PRESETS, clampPreviewZoom, formatPreviewZoom } from '@shared/preview/preview'
import type { InsightsTab } from '@renderer/stores/insightsFeed'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const previewConfigStore = usePreviewConfigStore()

const WORKING_DIR_ITEMS = [
  { label: 'Active repo', value: 'activeRepo' },
  { label: 'PM root', value: 'pmRoot' }
]

const previewDefaultCwd = computed({
  get: () => settingsStore.get('preview.defaultCwd'),
  set: (v: string) =>
    settingsStore.set('preview.defaultCwd', v as SettingsSchema['preview.defaultCwd'])
})

const previewAutoStart = computed({
  get: () => settingsStore.get('preview.autoStartOnProjectOpen') as boolean,
  set: (v: boolean) => settingsStore.set('preview.autoStartOnProjectOpen', v)
})

const previewCaptureScreenshots = computed({
  get: () => settingsStore.get('preview.captureScreenshots') as boolean,
  set: (v: boolean) => settingsStore.set('preview.captureScreenshots', v)
})

const ZOOM_ITEMS = PREVIEW_ZOOM_PRESETS.map((value) => ({
  label: formatPreviewZoom(value),
  value
}))

const previewDefaultZoom = computed({
  get: () => settingsStore.get('preview.defaultZoom') as number,
  set: (v: number) => settingsStore.set('preview.defaultZoom', clampPreviewZoom(v))
})

const INSIGHTS_TAB_ITEMS: Array<{ label: string; value: InsightsTab }> = [
  { label: 'Console', value: 'console' },
  { label: 'Network', value: 'network' },
  { label: 'Storage', value: 'storage' }
]

const insightsDefaultTab = computed({
  get: () => settingsStore.get('insights.defaultTab') as InsightsTab,
  set: (v: InsightsTab) => settingsStore.set('insights.defaultTab', v)
})
</script>
