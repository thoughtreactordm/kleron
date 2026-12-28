<template>
  <SettingsSection section="preview">
    <div class="space-y-8">
      <!-- Global settings first; the per-project build configs come last. -->
      <UFormField
        v-show="vis('preview.defaultCwd')"
        :label="label('preview.defaultCwd')"
        :description="desc('preview.defaultCwd')"
      >
        <SettingControl
          setting-key="preview.defaultCwd"
          :items="WORKING_DIR_ITEMS"
        />
      </UFormField>

      <UFormField
        v-show="vis('preview.autoStartOnProjectOpen')"
        :label="label('preview.autoStartOnProjectOpen')"
        :description="desc('preview.autoStartOnProjectOpen')"
      >
        <USwitch v-model="previewAutoStart" />
      </UFormField>

      <UFormField
        v-show="vis('preview.defaultZoom')"
        :label="label('preview.defaultZoom')"
        :description="desc('preview.defaultZoom')"
      >
        <SettingControl
          v-model="previewDefaultZoom"
          setting-key="preview.defaultZoom"
          :items="ZOOM_ITEMS"
        />
      </UFormField>

      <div
        v-show="
          anyVis(
            'preview.captureScreenshots',
            'browser.disableCache',
            'insights.defaultTab',
            'browser.insightsDefaultDock',
            'browser.maxWarmTabs',
            'browser.microRecordingFps',
            'browser.microRecordingMaxSeconds'
          )
        "
      >
        <p class="type-section-label text-muted mb-4">Inspection</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('preview.captureScreenshots')"
            :label="label('preview.captureScreenshots')"
            :description="desc('preview.captureScreenshots')"
          >
            <USwitch v-model="previewCaptureScreenshots" />
          </UFormField>
          <UFormField
            v-show="vis('browser.disableCache')"
            :label="label('browser.disableCache')"
            :description="desc('browser.disableCache')"
          >
            <USwitch v-model="browserDisableCache" />
          </UFormField>
          <UFormField
            v-show="vis('insights.defaultTab')"
            :label="label('insights.defaultTab')"
            :description="desc('insights.defaultTab')"
          >
            <SettingControl
              setting-key="insights.defaultTab"
              :items="INSIGHTS_TAB_ITEMS"
            />
          </UFormField>
          <UFormField
            v-show="vis('browser.insightsDefaultDock')"
            :label="label('browser.insightsDefaultDock')"
            :description="desc('browser.insightsDefaultDock')"
          >
            <SettingControl
              setting-key="browser.insightsDefaultDock"
              :items="INSIGHTS_DOCK_ITEMS"
            />
          </UFormField>
          <UFormField
            v-show="vis('browser.maxWarmTabs')"
            :label="label('browser.maxWarmTabs')"
            :description="desc('browser.maxWarmTabs')"
          >
            <SettingControl setting-key="browser.maxWarmTabs" />
          </UFormField>
          <UFormField
            v-show="vis('browser.microRecordingFps')"
            :label="label('browser.microRecordingFps')"
            :description="desc('browser.microRecordingFps')"
          >
            <SettingControl
              setting-key="browser.microRecordingFps"
              :items="MICRO_RECORDING_FPS_ITEMS"
            />
          </UFormField>
          <UFormField
            v-show="vis('browser.microRecordingMaxSeconds')"
            :label="label('browser.microRecordingMaxSeconds')"
            :description="desc('browser.microRecordingMaxSeconds')"
          >
            <SettingControl setting-key="browser.microRecordingMaxSeconds" />
          </UFormField>
        </div>
      </div>

      <InventoryList
        v-show="vis('preview.buildConfigs')"
        ref="listRef"
        title="Build configs"
        description="Saved for this project only. The star marks the one Browser runs."
        :groups="groups"
        :columns="columns"
        :expandable="() => true"
        :search-text="(c) => `${c.name} ${c.command}`"
        :loading="store.loading"
        :empty="{
          icon: 'i-tabler-folder-open',
          title: 'Open a project',
          description: 'Build configs are saved per project. Open one to add and edit them.'
        }"
      >
        <template #toolbar>
          <UBadge
            v-if="store.hasProject && folderName"
            :label="folderName"
            icon="i-tabler-folder"
            variant="subtle"
            color="neutral"
            size="sm"
          />
          <UButton
            v-if="store.hasProject"
            icon="i-tabler-plus"
            label="Add config"
            variant="ghost"
            color="neutral"
            size="sm"
            @click="addConfig"
          />
        </template>

        <template #active-cell="{ row }">
          <UTooltip :text="isActive(row.original) ? 'Browser runs this config' : 'Run this one'">
            <UButton
              icon="i-tabler-star"
              size="xs"
              variant="ghost"
              :color="isActive(row.original) ? 'primary' : 'neutral'"
              :class="
                isActive(row.original) ? '[&_svg]:fill-current' : 'text-dimmed hover:text-default'
              "
              :aria-label="isActive(row.original) ? 'Active config' : 'Make active'"
              :aria-pressed="isActive(row.original)"
              @click.stop="store.setActive(row.original.id)"
            />
          </UTooltip>
        </template>

        <template #name-cell="{ row }">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="truncate font-medium">{{ row.original.name || 'Untitled' }}</span>
            <UTooltip
              v-if="nameError(row.original)"
              :text="nameError(row.original)!"
            >
              <UIcon
                name="i-tabler-alert-triangle"
                class="size-3.5 shrink-0 text-warning"
              />
            </UTooltip>
          </div>
        </template>

        <template #summary-cell="{ row }">
          <div class="flex items-center justify-end gap-1.5 min-w-0">
            <span
              v-if="row.original.command"
              class="truncate max-w-56 font-mono text-xs text-muted"
              >{{ row.original.command }}</span
            >
            <span
              v-else
              class="text-xs text-dimmed italic"
              >No command</span
            >
            <UBadge
              v-if="row.original.cwd"
              :label="row.original.cwd"
              variant="outline"
              color="neutral"
              size="sm"
              class="font-mono max-w-32 truncate"
            />
            <UBadge
              v-if="envCount(row.original)"
              :label="`${envCount(row.original)} env`"
              variant="subtle"
              color="neutral"
              size="sm"
            />
          </div>
        </template>

        <template #panel="{ item }">
          <div class="space-y-1">
            <UFormField
              label="Name"
              :error="nameError(item) ?? false"
            >
              <UInput
                :model-value="item.name"
                class="w-56"
                @update:model-value="store.updateConfig(item.id, { name: String($event) })"
              />
            </UFormField>
            <UFormField
              label="Command"
              description="The shell command that starts the dev server, e.g. npm run dev."
              class="settings-row-stacked"
            >
              <UInput
                :model-value="item.command"
                class="w-full"
                :ui="{ base: 'font-mono' }"
                @update:model-value="store.updateConfig(item.id, { command: String($event) })"
              />
            </UFormField>
            <UFormField
              label="Working directory"
              description="Where the command runs, relative to the project. Useful in monorepos."
              class="settings-row-stacked"
            >
              <UInput
                :model-value="item.cwd ?? ''"
                placeholder="(project root)"
                class="w-full"
                :ui="{ base: 'font-mono' }"
                @update:model-value="
                  store.updateConfig(item.id, { cwd: String($event) || undefined })
                "
              />
            </UFormField>
            <UFormField
              label="Environment"
              description="Variables added to the dev server's environment."
              class="settings-row-stacked"
            >
              <PreviewEnvEditor
                :model-value="item.env"
                @update:model-value="store.updateConfig(item.id, { env: $event })"
              />
            </UFormField>
            <div class="flex justify-end gap-2 px-4 pt-2">
              <UButton
                label="Duplicate"
                icon="i-tabler-copy"
                variant="outline"
                color="neutral"
                size="sm"
                @click="duplicateConfig(item.id)"
              />
              <UTooltip
                text="A project needs at least one build config"
                :disabled="store.configs.length > 1"
              >
                <UButton
                  label="Delete"
                  icon="i-tabler-trash"
                  variant="ghost"
                  color="error"
                  size="sm"
                  :disabled="store.configs.length <= 1"
                  @click="deleteConfig(item.id)"
                />
              </UTooltip>
            </div>
          </div>
        </template>
      </InventoryList>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { useSettingsStore } from '@renderer/stores/settings'
import { usePreviewConfigStore } from '@renderer/stores/previewConfig'
import type { PreviewBuildConfig } from '@shared/previewConfig'
import { PREVIEW_ZOOM_PRESETS, clampPreviewZoom, formatPreviewZoom } from '@shared/preview/preview'
import type { InsightsTab } from '@renderer/stores/insightsFeed'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { useSettingsItemTarget } from '@renderer/composables/useSettingsItems'
import SettingsSection from './SettingsSection.vue'
import SettingControl from './SettingControl.vue'
import InventoryList from './InventoryList.vue'
import PreviewEnvEditor from './PreviewEnvEditor.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const store = usePreviewConfigStore()
const toast = useToast()

const WORKING_DIR_ITEMS = [
  { label: 'Active repo', value: 'activeRepo' },
  { label: 'PM root', value: 'pmRoot' }
]

const previewAutoStart = settingModel('preview.autoStartOnProjectOpen')
const previewCaptureScreenshots = settingModel('preview.captureScreenshots')
const browserDisableCache = settingModel('browser.disableCache')

const ZOOM_ITEMS = PREVIEW_ZOOM_PRESETS.map((value) => ({
  label: formatPreviewZoom(value),
  value
}))

const previewDefaultZoom = computed({
  get: () => settingsStore.get('preview.defaultZoom') as number,
  set: (v: string | number) => settingsStore.set('preview.defaultZoom', clampPreviewZoom(Number(v)))
})

const INSIGHTS_TAB_ITEMS: Array<{ label: string; value: InsightsTab }> = [
  { label: 'Console', value: 'console' },
  { label: 'Network', value: 'network' },
  { label: 'Storage', value: 'storage' },
  { label: 'Accessibility', value: 'a11y' }
]

const INSIGHTS_DOCK_ITEMS: Array<{ label: string; value: 'bottom' | 'right' }> = [
  { label: 'Bottom', value: 'bottom' },
  { label: 'Right', value: 'right' }
]

const MICRO_RECORDING_FPS_ITEMS: Array<{ label: string; value: 10 | 15 }> = [
  { label: '10 Hz', value: 10 },
  { label: '15 Hz', value: 15 }
]

// No project: one empty state in place of the list; loading shows the skeleton.
const groups = computed(() => [{ id: 'configs', items: store.hasProject ? store.configs : [] }])

const folderName = computed(() => store.targetPath?.split(/[\\/]/).filter(Boolean).pop() ?? '')

const columns: TableColumn<PreviewBuildConfig>[] = [
  { id: 'active', meta: { class: { td: 'w-10 pr-0' } } },
  { id: 'name' },
  { id: 'summary', meta: { class: { td: 'text-right' } } }
]

const isActive = (c: PreviewBuildConfig): boolean => c.id === store.activeConfigObj?.id
const envCount = (c: PreviewBuildConfig): number => Object.keys(c.env ?? {}).length

function nameError(c: PreviewBuildConfig): string | null {
  const name = c.name.trim()
  if (!name) return 'Give this config a name.'
  const clash = store.configs.some((o) => o.id !== c.id && o.name.trim() === name)
  return clash ? 'Another config has this name.' : null
}

const listRef = ref<{ open: (id: string) => void } | null>(null)
useSettingsItemTarget('preview', {
  filter: () => props.filter,
  open: (id) => listRef.value?.open(id)
})

async function expand(id: string | null): Promise<void> {
  if (!id) return
  await nextTick()
  listRef.value?.open(id)
}

// Add and Duplicate append or insert, then expand the new row.
async function addConfig(): Promise<void> {
  await expand(await store.addConfig())
}

async function duplicateConfig(id: string): Promise<void> {
  await expand(await store.duplicateConfig(id))
}

// Delete: straight away, with Undo restoring it in place (and as active, if it was).
async function deleteConfig(id: string): Promise<void> {
  const removed = await store.removeConfig(id)
  if (!removed) return
  toast.add({
    title: `Deleted ${removed.config.name || 'config'}`,
    icon: 'i-tabler-trash',
    color: 'neutral',
    actions: [
      {
        label: 'Undo',
        color: 'neutral',
        variant: 'outline',
        onClick: () => {
          void store.restoreConfig(removed.config, removed.index, removed.wasActive)
        }
      }
    ]
  })
}
</script>
