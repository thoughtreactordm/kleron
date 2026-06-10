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
      </div>
    </UCard>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import SettingsSection from './SettingsSection.vue'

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
</script>
