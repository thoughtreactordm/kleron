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

    <UCard>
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
          description="Which view a wiki doc opens in by default — Read (polished reader) or Edit (in-panel Monaco). Switchable live from the wiki toolbar."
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
          v-show="vis('wiki.showBacklinks')"
          label="Show Backlinks"
          description="Show the backlinks footer (docs and cards that link here) in the wiki read view."
        >
          <USwitch
            v-model="wikiShowBacklinks"
            :disabled="!wikiEnabled"
          />
        </UFormField>
      </div>
    </UCard>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { KanbanCardDensity } from '@shared/kanban'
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

const wikiShowBacklinks = computed({
  get: () => settingsStore.get('wiki.showBacklinks') as boolean,
  set: (v: boolean) => settingsStore.set('wiki.showBacklinks', v)
})
</script>
