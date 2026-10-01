<template>
  <SettingsSection section="kanban">
    <UCard>
      <div class="space-y-4">
        <p class="type-section-label text-muted">Kanban</p>
        <UFormField
          v-show="vis('kanban.enabled')"
          :label="label('kanban.enabled')"
          description="Expose the .kleron/ kanban store and its kleron_kanban_* agent tools (create, move, and query cards). Turn off to hide the board and remove the agent tools."
        >
          <template #hint>
            <SettingTierBadge setting-key="kanban.enabled" />
          </template>
          <USwitch v-model="kanbanEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('kanban.autoInitBoard')"
          :label="label('kanban.autoInitBoard')"
          description="Create .kleron/board.json automatically when you open a project that doesn't have one yet. Off → the board is created on the first card write, or from the command palette."
        >
          <USwitch
            v-model="kanbanAutoInitBoard"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.showTriageSection')"
          :label="label('kanban.showTriageSection')"
          description="Show a collapsible triage section above the board for cards with status 'triage'."
        >
          <USwitch
            v-model="kanbanShowTriageSection"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.confirmCardDelete')"
          :label="label('kanban.confirmCardDelete')"
          description="Show a confirmation dialog before permanently deleting a card."
        >
          <USwitch
            v-model="kanbanConfirmCardDelete"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('archive.kanban')"
          :label="label('archive.kanban')"
          description="Soft-delete cards into a .kleron/board/.arch/ folder instead of removing them permanently — a passive filesystem safety net with no restore UI. Off → deletes are permanent."
        >
          <USwitch
            v-model="archiveKanban"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.moveToInProgressOnKickoff')"
          :label="label('kanban.moveToInProgressOnKickoff')"
          description="When you kick off a card's agent, move the card to the 'in-progress' column automatically."
        >
          <USwitch
            v-model="kanbanMoveToInProgressOnKickoff"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.autoDoneOnMerge')"
          :label="label('kanban.autoDoneOnMerge')"
          description="When a worktree bound to a card is merged, move that card to the 'done' column automatically."
        >
          <USwitch
            v-model="kanbanAutoDoneOnMerge"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.swarmConcurrency')"
          :label="label('kanban.swarmConcurrency')"
          description="Maximum number of Fire To-Do swarm worktree runs launched at once. Extra cards wait in a FIFO queue that lives only in the current window."
        >
          <UInput
            v-model.number="kanbanSwarmConcurrency"
            type="number"
            :min="1"
            :max="10"
            :step="1"
            :disabled="!kanbanEnabled"
            class="w-24"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.cardDensity')"
          :label="label('kanban.cardDensity')"
          description="How much information each board card shows. Also switchable live from the board toolbar."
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
          description="Group related cards into higher-order workstreams (JIRA Epic/Story style). Each card gets a stable, human-readable tag (e.g. WA-12) and an optional Board ⇄ Streams view. Off → workstreams are hidden everywhere."
        >
          <template #hint>
            <SettingTierBadge setting-key="workstreams.enabled" />
          </template>
          <USwitch v-model="workstreamsEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('workstreams.typeName')"
          :label="label('workstreams.typeName')"
          description="The noun used for a workstream throughout the UI — e.g. Workstream, Phase, Epic, or Track."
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
          description="Letter(s) prepended to each workstream's generated tag — e.g. 'W' yields WA, WB; 'E' yields E1, E2."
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
          description="How a workstream's tag suffix is generated — Alpha (WA, WB … WAA), Integer (W1, W2), or Decimal (auto major plus manual minor like W2.4)."
        >
          <USelect
            v-model="workstreamsNumberingModel"
            :items="NUMBERING_MODEL_ITEMS"
            value-key="value"
            :disabled="!workstreamsEnabled"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('workstreams.forceAssignment')"
          :label="label('workstreams.forceAssignment')"
          description="Require every card to belong to a workstream. New cards prompt for one and agents are blocked from creating unassigned cards. Projects can override this when overrides are allowed."
        >
          <USwitch
            v-model="workstreamsForceAssignment"
            :disabled="!workstreamsEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('workstreams.allowProjectOverride')"
          :label="label('workstreams.allowProjectOverride')"
          description="Let individual projects override these global defaults (type name, prefix, numbering model, require-assignment) from their .kleron/workstreams.json. Off → every project uses the global defaults above."
        >
          <USwitch
            v-model="workstreamsAllowProjectOverride"
            :disabled="!workstreamsEnabled"
          />
        </UFormField>
      </div>
    </UCard>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { KanbanCardDensity, WorkstreamNumberingModel } from '@shared/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const CARD_DENSITY_ITEMS = [
  { label: 'Compact', value: 'compact' },
  { label: 'Comfortable', value: 'comfortable' },
  { label: 'Detailed', value: 'detailed' }
]

const NUMBERING_MODEL_ITEMS = [
  { label: 'Alpha (WA, WB, WC)', value: 'alpha' },
  { label: 'Integer (W1, W2, W3)', value: 'integer' },
  { label: 'Decimal (W1, W2.4)', value: 'decimal' }
]

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()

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

const kanbanSwarmConcurrency = computed({
  get: () => settingsStore.get('kanban.swarmConcurrency') as number,
  set: (v: number) => settingsStore.set('kanban.swarmConcurrency', v)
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
  set: (v: string) => settingsStore.set('workstreams.typeName', v)
})

const workstreamsTypeInitial = computed({
  get: () => settingsStore.get('workstreams.typeInitial') as string,
  set: (v: string) => settingsStore.set('workstreams.typeInitial', v)
})

const workstreamsNumberingModel = computed({
  get: () => settingsStore.get('workstreams.numberingModel') as WorkstreamNumberingModel,
  set: (v: WorkstreamNumberingModel) => settingsStore.set('workstreams.numberingModel', v)
})

const workstreamsForceAssignment = computed({
  get: () => settingsStore.get('workstreams.forceAssignment') as boolean,
  set: (v: boolean) => settingsStore.set('workstreams.forceAssignment', v)
})

const workstreamsAllowProjectOverride = computed({
  get: () => settingsStore.get('workstreams.allowProjectOverride') as boolean,
  set: (v: boolean) => settingsStore.set('workstreams.allowProjectOverride', v)
})
</script>
