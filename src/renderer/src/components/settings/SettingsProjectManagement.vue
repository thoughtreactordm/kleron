<template>
  <SettingsSection
    label="Project Management"
    description="Kleron's git-tracked kanban store lives in a `.kleron/` folder inside your project — cards are Obsidian-compatible frontmatter-markdown. Agents can read and (with approval) update the board through the kleron_kanban_* tools."
  >
    <UCard>
      <div class="space-y-4">
        <p class="type-section-label text-muted">Kanban</p>
        <UFormField
          v-show="vis('kanban.enabled')"
          label="Kanban Board"
          description="Expose the .kleron/ kanban store and its kleron_kanban_* agent tools (create, move, and query cards). Turn off to hide the board and remove the agent tools."
        >
          <USwitch v-model="kanbanEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('kanban.autoInitBoard')"
          label="Auto-Initialize Board"
          description="Create .kleron/board.json automatically when you open a project that doesn't have one yet. Off → the board is created on the first card write, or from the command palette."
        >
          <USwitch
            v-model="kanbanAutoInitBoard"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.showTriageSection')"
          label="Show Triage Section"
          description="Show a collapsible triage section above the board for cards with status 'triage'."
        >
          <USwitch
            v-model="kanbanShowTriageSection"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.confirmCardDelete')"
          label="Confirm Card Delete"
          description="Show a confirmation dialog before permanently deleting a card."
        >
          <USwitch
            v-model="kanbanConfirmCardDelete"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('archive.kanban')"
          label="Archive Deleted Cards"
          description="Soft-delete cards into a .kleron/board/.arch/ folder instead of removing them permanently — a passive filesystem safety net with no restore UI. Off → deletes are permanent."
        >
          <USwitch
            v-model="archiveKanban"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.moveToInProgressOnKickoff')"
          label="Move to In-Progress on Kickoff"
          description="When you kick off a card's agent, move the card to the 'in-progress' column automatically."
        >
          <USwitch
            v-model="kanbanMoveToInProgressOnKickoff"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.autoDoneOnMerge')"
          label="Auto-Done on Merge"
          description="When a worktree bound to a card is merged, move that card to the 'done' column automatically."
        >
          <USwitch
            v-model="kanbanAutoDoneOnMerge"
            :disabled="!kanbanEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('kanban.swarmConcurrency')"
          label="Swarm Concurrency"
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
          label="Card Density"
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
        <p class="type-section-label text-muted">Wiki</p>
        <UFormField
          v-show="vis('wiki.enabled')"
          label="Wiki Engine"
          description="Enable the .kleron/wiki/ vault and its kleron_wiki_* agent tools (read, search, create, and update docs). Turn off to hide the vault and remove the agent tools."
        >
          <USwitch v-model="wikiEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('wiki.autoCreateVault')"
          label="Auto-Create Vault"
          description="Create .kleron/wiki/ automatically when you open a project that doesn't have one yet. Off → the vault is created on the first doc write."
        >
          <USwitch
            v-model="wikiAutoCreateVault"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.kickoffLinkExpansionLimit')"
          label="Kickoff Expansion Limit"
          description="Maximum characters to inline from each wiki doc when a card is kicked off. Resolved [[wikilinks]] in card bodies are expanded up to this limit, with a 32k total cap across all links."
        >
          <UInput
            v-model.number="wikiKickoffLinkExpansionLimit"
            type="number"
            :min="512"
            :max="65536"
            :step="512"
            :disabled="!wikiEnabled"
            class="w-32"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.defaultMode')"
          label="Default View Mode"
          description="Which view a wiki doc opens in by default — Read (polished reader) or Edit (in-panel editor). Switchable live from the wiki toolbar."
        >
          <USelect
            v-model="wikiDefaultMode"
            :items="WIKI_MODE_ITEMS"
            value-key="value"
            :disabled="!wikiEnabled"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.showToc')"
          label="Show Table of Contents"
          description="Show the table-of-contents rail alongside the wiki read view. Also toggleable live from the wiki toolbar."
        >
          <USwitch
            v-model="wikiShowToc"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.showMeta')"
          label="Show Metadata"
          description="Show the frontmatter metadata rail (key/value properties) alongside the wiki read view. Also toggleable live from the wiki toolbar."
        >
          <USwitch
            v-model="wikiShowMeta"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.showBacklinks')"
          label="Show Backlinks"
          description="Show the backlinks footer (docs and cards that link here) in the wiki read view."
        >
          <USwitch
            v-model="wikiShowBacklinks"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('archive.wiki')"
          label="Archive Deleted Docs"
          description="Soft-delete wiki docs into a .kleron/wiki/.arch/ folder instead of removing them permanently — a passive filesystem safety net with no restore UI. Off → deletes are permanent."
        >
          <USwitch
            v-model="archiveWiki"
            :disabled="!wikiEnabled"
          />
        </UFormField>
      </div>
    </UCard>

    <UCard class="mt-4">
      <div class="space-y-4">
        <p class="type-section-label text-muted">Workstreams</p>
        <UFormField
          v-show="vis('workstreams.enabled')"
          label="Workstreams"
          description="Group related cards into higher-order workstreams (JIRA Epic/Story style). Each card gets a stable, human-readable tag (e.g. WA-12) and an optional Board ⇄ Streams view. Off → workstreams are hidden everywhere."
        >
          <USwitch v-model="workstreamsEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('workstreams.typeName')"
          label="Type Name"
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
          label="Tag Prefix"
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
          label="Numbering Model"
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
          label="Require Assignment"
          description="Require every card to belong to a workstream. New cards prompt for one and agents are blocked from creating unassigned cards. Projects can override this when overrides are allowed."
        >
          <USwitch
            v-model="workstreamsForceAssignment"
            :disabled="!workstreamsEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('workstreams.allowProjectOverride')"
          label="Allow Project Override"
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
import type { WikiMode } from '@renderer/types/wiki'
import { useSettingsStore } from '@renderer/stores/settings'
import SettingsSection from './SettingsSection.vue'

const CARD_DENSITY_ITEMS = [
  { label: 'Compact', value: 'compact' },
  { label: 'Comfortable', value: 'comfortable' },
  { label: 'Detailed', value: 'detailed' }
]

const WIKI_MODE_ITEMS = [
  { label: 'Read', value: 'read' },
  { label: 'Edit', value: 'edit' }
]

const NUMBERING_MODEL_ITEMS = [
  { label: 'Alpha (WA, WB, WC)', value: 'alpha' },
  { label: 'Integer (W1, W2, W3)', value: 'integer' },
  { label: 'Decimal (W1, W2.4)', value: 'decimal' }
]

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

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
const archiveWiki = computed({
  get: () => settingsStore.get('archive.wiki') as boolean,
  set: (v: boolean) => settingsStore.set('archive.wiki', v)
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

const wikiEnabled = computed({
  get: () => settingsStore.get('wiki.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('wiki.enabled', v)
})

const wikiAutoCreateVault = computed({
  get: () => settingsStore.get('wiki.autoCreateVault') as boolean,
  set: (v: boolean) => settingsStore.set('wiki.autoCreateVault', v)
})

const wikiKickoffLinkExpansionLimit = computed({
  get: () => settingsStore.get('wiki.kickoffLinkExpansionLimit') as number,
  set: (v: number) => settingsStore.set('wiki.kickoffLinkExpansionLimit', v)
})

const wikiDefaultMode = computed({
  get: () => settingsStore.get('wiki.defaultMode') as WikiMode,
  set: (v: WikiMode) => settingsStore.set('wiki.defaultMode', v)
})

const wikiShowToc = computed({
  get: () => settingsStore.get('wiki.showToc') as boolean,
  set: (v: boolean) => settingsStore.set('wiki.showToc', v)
})

const wikiShowMeta = computed({
  get: () => settingsStore.get('wiki.showMeta') as boolean,
  set: (v: boolean) => settingsStore.set('wiki.showMeta', v)
})

const wikiShowBacklinks = computed({
  get: () => settingsStore.get('wiki.showBacklinks') as boolean,
  set: (v: boolean) => settingsStore.set('wiki.showBacklinks', v)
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
