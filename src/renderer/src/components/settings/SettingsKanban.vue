<template>
  <SettingsSection section="kanban">
    <UCard>
      <div class="space-y-4">
        <p class="type-section-label text-muted">Kanban</p>
        <UFormField
          v-show="vis('kanban.enabled')"
          :label="label('kanban.enabled')"
          :description="desc('kanban.enabled')"
        >
          <template #hint>
            <SettingTierBadge setting-key="kanban.enabled" />
          </template>
          <USwitch v-model="kanbanEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('kanban.autoInitBoard')"
          :label="label('kanban.autoInitBoard')"
          :description="desc('kanban.autoInitBoard')"
        >
          <USwitch
            v-model="kanbanAutoInitBoard"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.defaultBoardStorage')"
          :label="label('kanban.defaultBoardStorage')"
          :description="desc('kanban.defaultBoardStorage')"
        >
          <USelect
            v-model="kanbanDefaultBoardStorage"
            :items="BOARD_STORAGE_ITEMS"
            value-key="value"
            :disabled="!kanbanEnabled"
            class="w-56"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.showTriageSection')"
          :label="label('kanban.showTriageSection')"
          :description="desc('kanban.showTriageSection')"
        >
          <USwitch
            v-model="kanbanShowTriageSection"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.triageAutoOpen')"
          :label="label('kanban.triageAutoOpen')"
          :description="desc('kanban.triageAutoOpen')"
        >
          <USwitch
            v-model="kanbanTriageAutoOpen"
            :disabled="!kanbanEnabled || !kanbanShowTriageSection"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.confirmCardDelete')"
          :label="label('kanban.confirmCardDelete')"
          :description="desc('kanban.confirmCardDelete')"
        >
          <USwitch
            v-model="kanbanConfirmCardDelete"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('archive.kanban')"
          :label="label('archive.kanban')"
          :description="desc('archive.kanban')"
        >
          <USwitch
            v-model="archiveKanban"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.moveToInProgressOnKickoff')"
          :label="label('kanban.moveToInProgressOnKickoff')"
          :description="desc('kanban.moveToInProgressOnKickoff')"
        >
          <USwitch
            v-model="kanbanMoveToInProgressOnKickoff"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.autoDoneOnMerge')"
          :label="label('kanban.autoDoneOnMerge')"
          :description="desc('kanban.autoDoneOnMerge')"
        >
          <USwitch
            v-model="kanbanAutoDoneOnMerge"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.suggestChecks')"
          :label="label('kanban.suggestChecks')"
          :description="desc('kanban.suggestChecks')"
        >
          <USwitch
            v-model="kanbanSuggestChecks"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.boardGroupBy')"
          :label="label('kanban.boardGroupBy')"
          :description="desc('kanban.boardGroupBy')"
        >
          <USelect
            v-model="kanbanBoardGroupBy"
            :items="BOARD_GROUP_BY_ITEMS"
            value-key="value"
            :disabled="!kanbanEnabled"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.listGroupBy')"
          :label="label('kanban.listGroupBy')"
          :description="desc('kanban.listGroupBy')"
        >
          <USelect
            v-model="kanbanListGroupBy"
            :items="LIST_GROUP_BY_ITEMS"
            value-key="value"
            :disabled="!kanbanEnabled"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.inspectorMode')"
          :label="label('kanban.inspectorMode')"
          :description="desc('kanban.inspectorMode')"
        >
          <USelect
            v-model="kanbanInspectorMode"
            :items="INSPECTOR_MODE_ITEMS"
            value-key="value"
            :disabled="!kanbanEnabled"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.cardProperties')"
          :label="label('kanban.cardProperties')"
          :description="desc('kanban.cardProperties')"
          class="settings-row-stacked"
        >
          <div class="space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <UFieldGroup size="xs">
                  <UButton
                    v-for="preset in CARD_PROPERTY_PRESET_ITEMS"
                    :key="preset.value"
                    :label="preset.label"
                    :icon="activeCardPreset === preset.value ? 'i-lucide-check' : undefined"
                    :variant="activeCardPreset === preset.value ? 'soft' : 'outline'"
                    :color="activeCardPreset === preset.value ? 'primary' : 'neutral'"
                    :disabled="!kanbanEnabled"
                    :aria-pressed="activeCardPreset === preset.value"
                    :data-card-property-preset="preset.value"
                    @click="applyCardPropertyPreset(preset.value)"
                  />
                </UFieldGroup>
                <UBadge
                  v-if="activeCardPreset === null"
                  label="Custom"
                  variant="subtle"
                  color="neutral"
                  size="sm"
                  data-card-property-custom
                />
              </div>
              <UBadge
                :label="`${enabledCardPropertyCount} of ${KANBAN_CARD_PROPERTIES.length} shown`"
                variant="subtle"
                color="neutral"
                size="sm"
                class="tabular-nums"
                data-card-property-count
              />
            </div>

            <div class="space-y-4">
              <div
                v-for="group in cardPropertyGroups"
                :key="group.id"
                :data-card-property-group="group.id"
              >
                <div class="flex items-center justify-between gap-2 mb-1.5">
                  <span class="text-xs font-medium text-muted">{{ group.label }}</span>
                  <span class="text-xs text-dimmed tabular-nums">
                    {{ group.enabledCount }}/{{ group.items.length }}
                  </span>
                </div>
                <div class="rounded-lg ring ring-default divide-y divide-default overflow-hidden">
                  <div
                    v-for="item in group.items"
                    :key="item.key"
                    class="flex items-center justify-between gap-4 px-3.5 py-2.5 transition-colors hover:bg-elevated/40"
                    :class="!kanbanEnabled && 'opacity-60'"
                    :data-card-property-row="item.key"
                  >
                    <div class="flex items-start gap-3 min-w-0">
                      <UIcon
                        :name="item.icon"
                        class="size-4 shrink-0 mt-0.5"
                        :class="cardProperties[item.key] ? 'text-primary' : 'text-dimmed'"
                      />
                      <div class="min-w-0">
                        <p class="text-sm font-medium text-highlighted leading-snug">
                          {{ item.label }}
                        </p>
                        <p class="text-xs text-muted leading-relaxed">
                          {{ item.description }}
                        </p>
                      </div>
                    </div>
                    <USwitch
                      :model-value="cardProperties[item.key]"
                      :disabled="!kanbanEnabled"
                      size="sm"
                      class="shrink-0"
                      :aria-label="item.label"
                      @update:model-value="setCardProperty(item.key, Boolean($event))"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </UFormField>
      </div>
    </UCard>

    <UCard class="mt-4">
      <div class="space-y-4">
        <p class="type-section-label text-muted">Workstreams</p>
        <UFormField
          v-show="vis('workstreams.enabled')"
          :label="label('workstreams.enabled')"
          :description="desc('workstreams.enabled')"
        >
          <template #hint>
            <SettingTierBadge setting-key="workstreams.enabled" />
          </template>
          <USwitch v-model="workstreamsEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('workstreams.typeName')"
          :label="label('workstreams.typeName')"
          :description="desc('workstreams.typeName')"
        >
          <UInput
            v-model="workstreamsTypeName"
            :disabled="!workstreamsEnabled"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('workstreams.typeInitial')"
          :label="label('workstreams.typeInitial')"
          :description="typeInitialDescription"
        >
          <div class="flex flex-wrap items-center gap-2">
            <UInput
              v-model="workstreamsTypeInitial"
              :placeholder="typeInitialPlaceholder"
              :disabled="!workstreamsEnabled"
              class="w-40"
            />
            <UButton
              v-if="!isAutoTypeInitial"
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-lucide-sparkles"
              label="Use auto"
              :disabled="!workstreamsEnabled"
              @click="workstreamsTypeInitial = ''"
            />
          </div>
        </UFormField>
        <UFormField
          v-show="vis('workstreams.numberingModel')"
          :label="label('workstreams.numberingModel')"
          :description="`How a workstream's tag suffix is generated — Alpha (${tagPrefix}A, ${tagPrefix}B … ${tagPrefix}AA), Integer (${tagPrefix}1, ${tagPrefix}2), or Decimal (auto major plus manual minor like ${tagPrefix}2.4).`"
        >
          <USelectMenu
            v-model="workstreamsNumberingModel"
            :items="numberingItems"
            value-key="value"
            :search-input="false"
            :disabled="!workstreamsEnabled"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('workstreams.forceAssignment')"
          :label="label('workstreams.forceAssignment')"
          :description="desc('workstreams.forceAssignment')"
        >
          <USwitch
            v-model="workstreamsForceAssignment"
            :disabled="!workstreamsEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('workstreams.allowProjectOverride')"
          :label="label('workstreams.allowProjectOverride')"
          :description="desc('workstreams.allowProjectOverride')"
        >
          <USwitch
            v-model="workstreamsAllowProjectOverride"
            :disabled="!workstreamsEnabled"
          />
        </UFormField>
        <SettingsWorkstreamProjectOverride
          v-if="workstreamsEnabled && workstreamsAllowProjectOverride && hasProject"
          v-show="
            anyVis(
              'workstreams.allowProjectOverride',
              'workstreams.typeName',
              'workstreams.typeInitial',
              'workstreams.numberingModel',
              'workstreams.forceAssignment'
            )
          "
        />
      </div>
    </UCard>

    <UCard
      v-show="
        anyVis(
          'trackers.enabled',
          'trackers.jira.authMode',
          'trackers.jira.baseUrl',
          'trackers.jira.email',
          'trackers.jira.token',
          'trackers.github.token',
          'trackers.linear.apiKey'
        )
      "
      class="mt-4"
    >
      <div class="space-y-4">
        <p class="type-section-label text-muted">External Trackers</p>
        <UFormField
          v-show="vis('trackers.enabled')"
          :label="label('trackers.enabled')"
          :description="desc('trackers.enabled')"
        >
          <template #hint>
            <SettingTierBadge setting-key="trackers.enabled" />
          </template>
          <USwitch v-model="trackersEnabled" />
        </UFormField>

        <USeparator
          v-show="
            anyVis(
              'trackers.jira.authMode',
              'trackers.jira.baseUrl',
              'trackers.jira.email',
              'trackers.jira.token'
            )
          "
        />

        <div
          v-show="
            anyVis(
              'trackers.jira.authMode',
              'trackers.jira.baseUrl',
              'trackers.jira.email',
              'trackers.jira.token'
            )
          "
          class="space-y-4"
        >
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs font-medium text-muted">Jira</p>
            <UButton
              size="xs"
              variant="soft"
              color="neutral"
              icon="i-lucide-plug-zap"
              label="Test connection"
              :loading="testing.jira"
              :disabled="!trackersEnabled"
              @click="testTracker('jira')"
            />
          </div>
          <p
            v-if="testResults.jira"
            class="flex items-center gap-1.5 text-xs"
            :class="testResults.jira.ok ? 'text-success' : 'text-error'"
          >
            <UIcon
              :name="testResults.jira.ok ? 'i-lucide-check-circle-2' : 'i-lucide-alert-circle'"
              class="size-3.5 shrink-0"
            />
            <span>{{ connectionResultText(testResults.jira) }}</span>
          </p>
          <UFormField
            v-show="vis('trackers.jira.authMode')"
            :label="label('trackers.jira.authMode')"
            :description="desc('trackers.jira.authMode')"
          >
            <USelect
              v-model="trackersJiraAuthMode"
              :items="JIRA_AUTH_MODE_ITEMS"
              value-key="value"
              :disabled="!trackersEnabled"
              class="w-64"
            />
          </UFormField>
          <UFormField
            v-show="vis('trackers.jira.baseUrl')"
            :label="label('trackers.jira.baseUrl')"
            :description="desc('trackers.jira.baseUrl')"
          >
            <UInput
              v-model="trackersJiraBaseUrl"
              :disabled="!trackersEnabled"
              :placeholder="JIRA_BASE_URL_PLACEHOLDER"
              class="w-full max-w-xl"
            />
          </UFormField>
          <UFormField
            v-show="vis('trackers.jira.email')"
            :label="label('trackers.jira.email')"
            :description="desc('trackers.jira.email')"
          >
            <UInput
              v-model="trackersJiraEmail"
              type="email"
              :disabled="!trackersEnabled || trackersJiraAuthMode !== 'cloud'"
              placeholder="you@company.com"
              class="w-full max-w-xl"
            />
          </UFormField>
          <UFormField
            v-show="vis('trackers.jira.token')"
            :label="label('trackers.jira.token')"
            :description="desc('trackers.jira.token')"
          >
            <SecretInput
              secret-key="trackers.jira.token"
              :disabled="!trackersEnabled"
              :placeholder="
                trackersJiraAuthMode === 'pat'
                  ? 'Paste Personal Access Token'
                  : 'Paste Jira Cloud API token'
              "
            />
          </UFormField>
        </div>

        <USeparator v-show="vis('trackers.github.token')" />

        <div
          v-show="vis('trackers.github.token')"
          class="space-y-4"
        >
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs font-medium text-muted">GitHub Issues</p>
            <UButton
              size="xs"
              variant="soft"
              color="neutral"
              icon="i-lucide-plug-zap"
              label="Test connection"
              :loading="testing.github"
              :disabled="!trackersEnabled"
              @click="testTracker('github')"
            />
          </div>
          <p
            v-if="testResults.github"
            class="flex items-center gap-1.5 text-xs"
            :class="testResults.github.ok ? 'text-success' : 'text-error'"
          >
            <UIcon
              :name="testResults.github.ok ? 'i-lucide-check-circle-2' : 'i-lucide-alert-circle'"
              class="size-3.5 shrink-0"
            />
            <span>{{ connectionResultText(testResults.github) }}</span>
          </p>
          <UFormField
            :label="label('trackers.github.token')"
            :description="desc('trackers.github.token')"
          >
            <SecretInput
              secret-key="trackers.github.token"
              :disabled="!trackersEnabled"
              placeholder="ghp_... (optional when gh CLI is signed in)"
            />
          </UFormField>
        </div>

        <USeparator v-show="vis('trackers.linear.apiKey')" />

        <div
          v-show="vis('trackers.linear.apiKey')"
          class="space-y-4"
        >
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs font-medium text-muted">Linear</p>
            <UButton
              size="xs"
              variant="soft"
              color="neutral"
              icon="i-lucide-plug-zap"
              label="Test connection"
              :loading="testing.linear"
              :disabled="!trackersEnabled"
              @click="testTracker('linear')"
            />
          </div>
          <p
            v-if="testResults.linear"
            class="flex items-center gap-1.5 text-xs"
            :class="testResults.linear.ok ? 'text-success' : 'text-error'"
          >
            <UIcon
              :name="testResults.linear.ok ? 'i-lucide-check-circle-2' : 'i-lucide-alert-circle'"
              class="size-3.5 shrink-0"
            />
            <span>{{ connectionResultText(testResults.linear) }}</span>
          </p>
          <UFormField
            :label="label('trackers.linear.apiKey')"
            :description="desc('trackers.linear.apiKey')"
          >
            <SecretInput
              secret-key="trackers.linear.apiKey"
              :disabled="!trackersEnabled"
              placeholder="lin_api_..."
            />
          </UFormField>
        </div>
      </div>
    </UCard>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, reactive } from 'vue'
import {
  KANBAN_CARD_PROPERTIES,
  KANBAN_CARD_PROPERTY_GROUPS,
  KANBAN_CARD_PROPERTY_META,
  KANBAN_CARD_PROPERTY_PRESETS,
  normalizeKanbanCardProperties,
  type KanbanCardProperties,
  type KanbanCardProperty,
  type KanbanCardPropertyPreset,
  type WorkstreamNumberingModel
} from '@shared/kanban'
import {
  DEFAULT_WORKSTREAM_FALLBACK_PREFIX,
  deriveWorkstreamPrefix
} from '@shared/workstreamConfig'
import type { SettingsSchema } from '@shared/settings'
import type { TrackerConnectionTestResult } from '@shared/trackers'
import { useAppStore } from '@renderer/stores/app'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { notifyError } from '@renderer/utils/notifyError'
import SecretInput from './SecretInput.vue'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import SettingsWorkstreamProjectOverride from './SettingsWorkstreamProjectOverride.vue'
import { numberingModelItems } from '@renderer/utils/workstreamLabel'

const BOARD_GROUP_BY_ITEMS = [
  { label: 'None (flat columns)', value: 'none' },
  { label: 'Workstream', value: 'workstream' }
]

const LIST_GROUP_BY_ITEMS = [
  { label: 'Status', value: 'status' },
  { label: 'Workstream', value: 'workstream' }
]

const INSPECTOR_MODE_ITEMS = [
  { label: 'Bottom split', value: 'bottom' },
  { label: 'Canvas push', value: 'push' }
]

const CARD_PROPERTY_PRESET_ITEMS: ReadonlyArray<{
  label: string
  value: KanbanCardPropertyPreset
}> = [
  { label: 'Minimal', value: 'minimal' },
  { label: 'Default', value: 'default' },
  { label: 'All', value: 'all' }
]

const BOARD_STORAGE_ITEMS = [
  { label: 'Local (.git/info/exclude)', value: 'exclude' },
  { label: 'Local (.gitignore)', value: 'gitignore' },
  { label: 'Tracked in git', value: 'tracked' }
]

const JIRA_BASE_URL_PLACEHOLDER = 'https://company.atlassian.net'

const JIRA_AUTH_MODE_ITEMS = [
  { label: 'Jira Cloud (Email + API Token)', value: 'cloud' },
  { label: 'Server / Data Center (PAT)', value: 'pat' }
]

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const kanban = useKanbanStore()
const app = useAppStore()
const hasProject = computed(() => !!app.currentProject)

type WorkstreamGlobalKey =
  | 'workstreams.typeName'
  | 'workstreams.typeInitial'
  | 'workstreams.numberingModel'
  | 'workstreams.forceAssignment'
  | 'workstreams.allowProjectOverride'

function setWorkstreamGlobal<K extends WorkstreamGlobalKey>(
  key: K,
  value: SettingsSchema[K]
): void {
  void settingsStore.set(key, value).then((ok) => {
    if (ok && app.currentProject) void kanban.loadWorkstreams()
  })
}

const kanbanEnabled = settingModel('kanban.enabled')
const kanbanAutoInitBoard = settingModel('kanban.autoInitBoard')
const kanbanDefaultBoardStorage = settingModel('kanban.defaultBoardStorage')
const kanbanShowTriageSection = settingModel('kanban.showTriageSection')
const kanbanTriageAutoOpen = settingModel('kanban.triageAutoOpen')
const archiveKanban = settingModel('archive.kanban')
const kanbanConfirmCardDelete = settingModel('kanban.confirmCardDelete')
const kanbanMoveToInProgressOnKickoff = settingModel('kanban.moveToInProgressOnKickoff')
const kanbanAutoDoneOnMerge = settingModel('kanban.autoDoneOnMerge')
const kanbanBoardGroupBy = settingModel('kanban.boardGroupBy')
const kanbanListGroupBy = settingModel('kanban.listGroupBy')
const kanbanInspectorMode = settingModel('kanban.inspectorMode')
const kanbanSuggestChecks = settingModel('kanban.suggestChecks')

const cardProperties = computed<KanbanCardProperties>(() =>
  normalizeKanbanCardProperties(settingsStore.get('kanban.cardProperties'))
)

const enabledCardPropertyCount = computed(
  () => KANBAN_CARD_PROPERTIES.filter((k) => cardProperties.value[k]).length
)

const cardPropertyGroups = computed(() =>
  KANBAN_CARD_PROPERTY_GROUPS.map((group) => {
    const items = KANBAN_CARD_PROPERTY_META.filter((item) => item.group === group.id)
    const enabledCount = items.filter((item) => cardProperties.value[item.key]).length
    return { ...group, items, enabledCount }
  })
)

const activeCardPreset = computed<KanbanCardPropertyPreset | null>(() => {
  const current = cardProperties.value
  for (const preset of ['minimal', 'default', 'all'] as const) {
    const target = KANBAN_CARD_PROPERTY_PRESETS[preset]
    if (KANBAN_CARD_PROPERTIES.every((k) => current[k] === target[k])) return preset
  }
  return null
})

function setCardProperty(key: KanbanCardProperty, value: boolean): void {
  void settingsStore.set('kanban.cardProperties', {
    ...cardProperties.value,
    [key]: value
  })
}

function applyCardPropertyPreset(preset: KanbanCardPropertyPreset): void {
  void settingsStore.set('kanban.cardProperties', {
    ...KANBAN_CARD_PROPERTY_PRESETS[preset]
  })
}
const workstreamsEnabled = settingModel('workstreams.enabled')
const trackersEnabled = settingModel('trackers.enabled')
const trackersJiraAuthMode = settingModel('trackers.jira.authMode')
const trackersJiraBaseUrl = settingModel('trackers.jira.baseUrl')
const trackersJiraEmail = settingModel('trackers.jira.email')

const workstreamsTypeName = computed({
  get: () => settingsStore.get('workstreams.typeName') as string,
  set: (v: string) => setWorkstreamGlobal('workstreams.typeName', v)
})

const workstreamsTypeInitial = computed({
  get: () => settingsStore.get('workstreams.typeInitial') as string,
  set: (v: string) => setWorkstreamGlobal('workstreams.typeInitial', v)
})

const workstreamsNumberingModel = computed({
  get: () => settingsStore.get('workstreams.numberingModel') as WorkstreamNumberingModel,
  set: (v: WorkstreamNumberingModel) => setWorkstreamGlobal('workstreams.numberingModel', v)
})

const workstreamsForceAssignment = computed({
  get: () => settingsStore.get('workstreams.forceAssignment') as boolean,
  set: (v: boolean) => setWorkstreamGlobal('workstreams.forceAssignment', v)
})

const workstreamsAllowProjectOverride = computed({
  get: () => settingsStore.get('workstreams.allowProjectOverride') as boolean,
  set: (v: boolean) => setWorkstreamGlobal('workstreams.allowProjectOverride', v)
})

const activeProjectName = computed(() => app.currentProject?.name ?? '')
const derivedPrefix = computed(() => deriveWorkstreamPrefix(activeProjectName.value))
const isAutoTypeInitial = computed(() => workstreamsTypeInitial.value.trim() === '')
const tagPrefix = computed(
  () =>
    workstreamsTypeInitial.value.trim() ||
    (hasProject.value ? derivedPrefix.value : DEFAULT_WORKSTREAM_FALLBACK_PREFIX)
)
const typeInitialPlaceholder = computed(() =>
  hasProject.value ? `Auto (${derivedPrefix.value})` : 'Auto (from project)'
)
const typeInitialDescription = computed(() => {
  if (isAutoTypeInitial.value) {
    if (hasProject.value) {
      return `Auto-derived from each project name (${activeProjectName.value} → '${derivedPrefix.value}', e.g. ${derivedPrefix.value}A, ${derivedPrefix.value}1). Leave blank for auto.`
    }
    return 'Leave blank to derive a 2–4 letter prefix from each project name (e.g. KS, MWA), or enter a fixed global prefix.'
  }
  return `Fixed global prefix '${tagPrefix.value}' (e.g. ${tagPrefix.value}A, ${tagPrefix.value}1). Clear to auto-derive from each project name.`
})
const numberingItems = computed(() => numberingModelItems(tagPrefix.value))

type TestableProvider = 'jira' | 'github' | 'linear'

const PROVIDER_DISPLAY: Record<TestableProvider, string> = {
  jira: 'Jira',
  github: 'GitHub',
  linear: 'Linear'
}

const testing = reactive<Record<TestableProvider, boolean>>({
  jira: false,
  github: false,
  linear: false
})

const testResults = reactive<Partial<Record<TestableProvider, TrackerConnectionTestResult>>>({})

function connectionResultText(result: TrackerConnectionTestResult): string {
  if (result.ok) {
    if (result.message) return result.message
    const auth = result.authMode ? ` (${result.authMode})` : ''
    return result.account ? `Connected as ${result.account}${auth}` : `Connected${auth}`
  }
  return result.message || 'Connection failed.'
}

async function testTracker(provider: TestableProvider): Promise<void> {
  if (testing[provider]) return
  testing[provider] = true
  delete testResults[provider]
  try {
    const result = await window.api.trackerTestConnection(provider)
    testResults[provider] = result
    if (!result.ok) {
      notifyError({
        title: `${PROVIDER_DISPLAY[provider]} connection failed`,
        error: result.message || 'Verify your settings and credentials.'
      })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    testResults[provider] = { ok: false, provider, message }
    notifyError({
      title: `${PROVIDER_DISPLAY[provider]} connection failed`,
      error
    })
  } finally {
    testing[provider] = false
  }
}
</script>
