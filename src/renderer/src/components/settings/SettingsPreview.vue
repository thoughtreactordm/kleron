<template>
  <SettingsSection
    label="Preview"
    description="Named build configurations for the preview dev server."
  >
    <div class="space-y-8">
      <UFormField
        v-show="vis('builder.maxConcurrentPreviews')"
        label="Max Concurrent Previews"
        description="Maximum number of live preview sessions. Opening more will transparently sleep the least-recently-active session."
      >
        <UInput
          v-model.number="maxConcurrentPreviews"
          type="number"
          :min="1"
          :max="10"
          class="w-32"
        />
      </UFormField>

      <div v-show="vis('preview.activeConfig')">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
          Active Configuration
        </p>
        <div class="space-y-4">
          <UFormField
            label="Active Config"
            description="Select which build configuration to use in the Preview panel"
          >
            <USelect
              v-model="previewActiveConfig"
              :items="previewConfigs.map((c) => c.name)"
              class="w-48"
            />
          </UFormField>
        </div>
      </div>

      <div v-show="vis('preview.captureScreenshots')">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Inspection</p>
        <div class="space-y-4">
          <UFormField
            label="Capture Screenshots"
            description="Automatically capture an element screenshot when picking in the preview. Can also be toggled from the preview toolbar."
          >
            <USwitch v-model="previewCaptureScreenshots" />
          </UFormField>
        </div>
      </div>

      <div v-show="vis('preview.configs')">
        <div class="flex items-center justify-between mb-4">
          <p class="text-xs font-semibold uppercase tracking-widest text-muted">
            Build Configurations
          </p>
          <UButton
            size="xs"
            variant="soft"
            icon="i-lucide-plus"
            @click="addPreviewConfig"
          >
            Add Config
          </UButton>
        </div>
        <div class="space-y-6">
          <div
            v-for="(config, idx) in previewConfigs"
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
                  @update:model-value="updatePreviewConfig(idx, 'name', $event)"
                />
              </UFormField>
              <UButton
                v-if="previewConfigs.length > 1"
                size="xs"
                color="error"
                variant="ghost"
                icon="i-lucide-x"
                @click="removePreviewConfig(idx)"
              />
            </div>
            <UFormField
              label="Command"
              description="Shell command to run (e.g. npm run dev, npm run storybook)"
            >
              <UInput
                :model-value="config.command"
                class="w-full font-mono"
                @update:model-value="updatePreviewConfig(idx, 'command', $event)"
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
                @update:model-value="updatePreviewConfig(idx, 'cwd', $event || undefined)"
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
import type { PreviewBuildConfig } from '@shared/previewConfig'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const settingsStore = useSettingsStore()

const maxConcurrentPreviews = computed({
  get: () => settingsStore.get('builder.maxConcurrentPreviews') as number,
  set: (v: number) => settingsStore.set('builder.maxConcurrentPreviews', v)
})

const previewConfigs = computed({
  get: () => settingsStore.get('preview.configs') as PreviewBuildConfig[],
  set: (v: PreviewBuildConfig[]) => settingsStore.set('preview.configs', v)
})

const previewActiveConfig = computed({
  get: () => settingsStore.get('preview.activeConfig') as string,
  set: (v: string) => settingsStore.set('preview.activeConfig', v)
})

const previewCaptureScreenshots = computed({
  get: () => settingsStore.get('preview.captureScreenshots') as boolean,
  set: (v: boolean) => settingsStore.set('preview.captureScreenshots', v)
})

function addPreviewConfig(): void {
  const configs = [...previewConfigs.value]
  configs.push({ name: `Config ${configs.length + 1}`, command: '' })
  previewConfigs.value = configs
}

function removePreviewConfig(idx: number): void {
  const configs = [...previewConfigs.value]
  const removed = configs.splice(idx, 1)[0]
  previewConfigs.value = configs
  if (previewActiveConfig.value === removed.name && configs.length > 0) {
    previewActiveConfig.value = configs[0].name
  }
}

function updatePreviewConfig(
  idx: number,
  field: keyof PreviewBuildConfig,
  value: string | undefined
): void {
  const configs = [...previewConfigs.value]
  configs[idx] = { ...configs[idx], [field]: value }
  previewConfigs.value = configs
}
</script>
