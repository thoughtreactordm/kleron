<template>
  <SettingsSection
    label="Kleron Runtime Adapter"
    description="Attach Kleron's internal MCP bridge to agent sessions — gives non-Claude agents interactive questions, task checklists, and app tools. Nothing is written to your agent CLI configs."
  >
    <UCard>
      <div class="space-y-4">
        <p class="type-section-label text-muted">Agent Bridge</p>
        <UFormField
          v-show="vis('agents.mcp.enabled')"
          label="Agent Bridge (MCP)"
          description="Attach Kleron's internal MCP server to agent sessions — gives non-Claude agents interactive questions, task checklists, and app tools. Nothing is written to your agent CLI configs."
        >
          <USwitch v-model="agentsMcpEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('agents.mcp.interactionTimeoutMinutes')"
          label="Interaction Timeout (minutes)"
          description="How long a blocking agent question (kleron_ask_user, plan approval) waits for your response before failing."
        >
          <UInput
            v-model.number="agentsMcpInteractionTimeoutMinutes"
            size="sm"
            type="number"
            :min="1"
            :max="240"
            class="w-24"
          />
        </UFormField>
        <UFormField
          v-show="vis('agents.mcp.strictClaudeConfig')"
          label="Strict Claude MCP Config"
          description="Pass --strict-mcp-config to Claude sessions so only Kleron's MCP server loads, ignoring your user/project MCP configs (hermetic runs)."
        >
          <USwitch v-model="agentsMcpStrictClaudeConfig" />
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

const agentsMcpEnabled = computed({
  get: () => settingsStore.get('agents.mcp.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('agents.mcp.enabled', v)
})

const agentsMcpInteractionTimeoutMinutes = computed({
  get: () => settingsStore.get('agents.mcp.interactionTimeoutMinutes') as number,
  set: (v: number) => settingsStore.set('agents.mcp.interactionTimeoutMinutes', v)
})

const agentsMcpStrictClaudeConfig = computed({
  get: () => settingsStore.get('agents.mcp.strictClaudeConfig') as boolean,
  set: (v: boolean) => settingsStore.set('agents.mcp.strictClaudeConfig', v)
})
</script>
