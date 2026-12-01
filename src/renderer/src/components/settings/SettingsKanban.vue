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
          v-show="vis('kanban.cardDensity')"
          :label="label('kanban.cardDensity')"
          :description="desc('kanban.cardDensity')"
        >
          <USelect
            v-model="kanbanCardDensity"
            :items="CARD_DENSITY_ITEMS"
            value-key="value"
            :disabled="!kanbanEnabled"
            class="w-48"
          />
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
          :description="`Letter(s) prepended to each workstream's generated tag — e.g. '${tagPrefix}' yields ${tagPrefix}A, ${tagPrefix}B or ${tagPrefix}1, ${tagPrefix}2.`"
        >
          <UInput
            v-model="workstreamsTypeInitial"
            :disabled="!workstreamsEnabled"
            class="w-24"
          />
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
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { KanbanCardDensity, WorkstreamNumberingModel } from '@shared/kanban'
import type { SettingsSchema } from '@shared/settings'
import { useAppStore } from '@renderer/stores/app'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import SettingsWorkstreamProjectOverride from './SettingsWorkstreamProjectOverride.vue'
import { numberingModelItems } from '@renderer/utils/workstreamLabel'

const CARD_DENSITY_ITEMS = [
  { label: 'Compact', value: 'compact' },
  { label: 'Comfortable', value: 'comfortable' },
  { label: 'Detailed', value: 'detailed' }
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

const kanbanEnabled = computed({
  get: () => settingsStore.get('kanban.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('kanban.enabled', v)
})

const kanbanAutoInitBoard = computed({
  get: () => settingsStore.get('kanban.autoInitBoard') as boolean,
  set: (v: boolean) => settingsStore.set('kanban.autoInitBoard', v)
})

const kanbanShowTriageSection = computed({
  get: () => settingsStore.get('kanban.showTriageSection') as boolean,
  set: (v: boolean) => settingsStore.set('kanban.showTriageSection', v)
})

const kanbanTriageAutoOpen = computed({
  get: () => settingsStore.get('kanban.triageAutoOpen') as boolean,
  set: (v: boolean) => settingsStore.set('kanban.triageAutoOpen', v)
})

const archiveKanban = computed({
  get: () => settingsStore.get('archive.kanban') as boolean,
  set: (v: boolean) => settingsStore.set('archive.kanban', v)
})
const kanbanConfirmCardDelete = computed({
  get: () => settingsStore.get('kanban.confirmCardDelete') as boolean,
  set: (v: boolean) => settingsStore.set('kanban.confirmCardDelete', v)
})

const kanbanMoveToInProgressOnKickoff = computed({
  get: () => settingsStore.get('kanban.moveToInProgressOnKickoff') as boolean,
  set: (v: boolean) => settingsStore.set('kanban.moveToInProgressOnKickoff', v)
})

const kanbanAutoDoneOnMerge = computed({
  get: () => settingsStore.get('kanban.autoDoneOnMerge') as boolean,
  set: (v: boolean) => settingsStore.set('kanban.autoDoneOnMerge', v)
})

const kanbanCardDensity = computed({
  get: () => settingsStore.get('kanban.cardDensity') as KanbanCardDensity,
  set: (v: KanbanCardDensity) => settingsStore.set('kanban.cardDensity', v)
})

const workstreamsEnabled = computed({
  get: () => settingsStore.get('workstreams.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('workstreams.enabled', v)
})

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

const tagPrefix = computed(() => workstreamsTypeInitial.value.trim() || 'W')
const numberingItems = computed(() => numberingModelItems(tagPrefix.value))
</script>
