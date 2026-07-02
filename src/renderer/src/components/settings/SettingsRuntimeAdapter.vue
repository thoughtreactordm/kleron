<template>
  <SettingsSection
    label="Runtime Adapter"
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
        <UFormField
          v-show="vis('agents.planFlow.enabled')"
          label="Plan Mode for Non-Claude Agents"
          description="Generalize plan mode to agents like Codex — prompt-enforced read-only planning plus a blocking plan-approval card via kleron_propose_plan."
        >
          <USwitch v-model="agentsPlanFlowEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('agents.showBackgroundTasks')"
          label="Show Background Tasks"
          description="List an agent's in-flight background tasks (run_in_background Bash, sub-agents) on its Agents-panel run card."
        >
          <USwitch v-model="agentsShowBackgroundTasks" />
        </UFormField>
        <UFormField
          v-show="vis('chat.codexMultiTurn')"
          label="Codex Multi-Turn Chat"
          description="Keep Codex chat context across turns via `codex exec resume`. Off → each message is an independent one-shot run."
        >
          <USwitch v-model="chatCodexMultiTurn" />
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

const agentsPlanFlowEnabled = computed({
  get: () => settingsStore.get('agents.planFlow.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('agents.planFlow.enabled', v)
})

const agentsShowBackgroundTasks = computed({
  get: () => settingsStore.get('agents.showBackgroundTasks') as boolean,
  set: (v: boolean) => settingsStore.set('agents.showBackgroundTasks', v)
})

const chatCodexMultiTurn = computed({
  get: () => settingsStore.get('chat.codexMultiTurn') as boolean,
  set: (v: boolean) => settingsStore.set('chat.codexMultiTurn', v)
})
</script>
