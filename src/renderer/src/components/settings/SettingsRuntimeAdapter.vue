<template>
  <SettingsSection
    label="Runtime Adapter"
    description="Attach Kleron's internal MCP bridge to agent sessions — gives non-Claude agents interactive questions, task checklists, and app tools. Your agent CLI configs are never edited; the one exception is Cursor, which only reads MCP servers from a file, so a temporary `kleron` entry is added to the project's .cursor/mcp.json while a Cursor chat runs."
  >
    <UCard>
      <div class="space-y-4">
        <p class="type-section-label text-muted">Agent Bridge</p>
        <UFormField
          v-show="vis('agents.mcp.enabled')"
          label="Agent Bridge (MCP)"
          description="Attach Kleron's internal MCP server to agent sessions — gives non-Claude agents interactive questions, task checklists, and app tools. Your agent CLI configs are never edited; the one exception is Cursor, which only reads MCP servers from a file, so a temporary `kleron` entry is added to the project's .cursor/mcp.json while a Cursor chat runs."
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
          v-show="vis('agents.mcp.interactionAckSeconds')"
          label="Tool-Call Hold (seconds)"
          description="How long a question holds the agent's tool call open before releasing it. Agent CLIs abandon an MCP tool call after 60s, so keep this below that — the card stays live either way, and a late answer is delivered as a follow-up message."
        >
          <UInput
            v-model.number="agentsMcpInteractionAckSeconds"
            size="sm"
            type="number"
            :min="5"
            :max="55"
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

        <p
          v-show="vis('agents.preview.control')"
          class="type-section-label text-muted pt-2"
        >
          Preview
        </p>
        <UFormField
          v-show="vis('agents.preview.control')"
          label="Let Agents Drive the Preview"
          description="Allow agents to observe and drive the live preview — navigate it (within your dev-server origin only), reload it, and read what it renders. The first preview action each session asks your approval, and while a grant is active the Preview panel shows it and lets you stop it. Off → the preview tools are not offered to agents at all."
        >
          <USwitch
            v-model="agentsPreviewControl"
            :disabled="!agentsMcpEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('agents.preview.allowEvaluate')"
          label="Allow Preview Evaluate"
          description="Let agents run arbitrary JavaScript in the preview page (kleron_preview_evaluate). Triple-gated: this and preview control must both be on, and each session still asks a separate approval before the first evaluate. The most powerful preview capability — leave off unless you need it."
        >
          <USwitch
            v-model="agentsPreviewAllowEvaluate"
            :disabled="!agentsMcpEnabled || !agentsPreviewControl"
          />
        </UFormField>
        <UFormField
          v-show="vis('agents.preview.allowInput')"
          label="Allow Preview Input"
          description="Let agents click and type in the preview (kleron_preview_click / _type) — enough to open a modal, fill a form, or reach a state only interaction produces. Triple-gated: this and preview control must both be on, and each session asks its own separate approval before the first input. Input mutates your running app and can hit real APIs — leave off unless you need it."
        >
          <USwitch
            v-model="agentsPreviewAllowInput"
            :disabled="!agentsMcpEnabled || !agentsPreviewControl"
          />
        </UFormField>

        <p
          v-show="
            vis('agents.delegator.enabled') ||
            vis('agents.delegator.defaultDelegate') ||
            vis('agents.delegator.assertiveness') ||
            vis('agents.delegator.allowBash')
          "
          class="type-section-label text-muted pt-2"
        >
          Delegator
        </p>
        <UFormField
          v-show="vis('agents.delegator.enabled')"
          label="Enable Delegator"
          description="Expose the delegate tools (kleron_delegate / _await / _status) so an orchestrating agent can offload bounded subtasks (read-and-digest, or authoring a file) to a cheaper model — protecting its own context and tuning cost/latency."
        >
          <USwitch v-model="delegatorEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('agents.delegator.defaultDelegate')"
          label="Default Delegate Model"
          description="Used when a kleron_delegate call omits an explicit model. Choose an installed Ollama model or a Claude tier; per-call overrides still win."
        >
          <USelect
            v-model="delegatorDefaultDelegate"
            :items="delegateModelItems"
            value-key="value"
            :disabled="!delegatorEnabled"
            class="w-64"
          />
        </UFormField>
        <UFormField
          v-show="vis('agents.delegator.assertiveness')"
          label="Claude Steer Strength"
          description="How hard to push a Claude orchestrator toward the delegate tools. Claude ignores tool descriptions, so this system-prompt steer is the real lever. Force also disables Claude's native subagent (Task) tool so delegation is the only offload path. Does not affect Ollama/Codex."
        >
          <USelect
            v-model="delegatorAssertiveness"
            :items="assertivenessItems"
            value-key="value"
            :disabled="!delegatorEnabled"
            class="w-64"
          />
        </UFormField>
        <UFormField
          v-show="vis('agents.delegator.allowBash')"
          label="Allow Shell Commands"
          description="Let delegates run shell commands (builds, tests, git) via the `bash` tool. Off → `bash` is refused with an explanatory message. Delegates can always read, create and edit files, but those stay inside the project root; a shell does not, which is why this is opt-in."
        >
          <USwitch
            v-model="delegatorAllowBash"
            :disabled="!delegatorEnabled"
          />
        </UFormField>

        <SettingsDelegatorRouter
          :filter="filter"
          :delegator-enabled="delegatorEnabled"
        />
      </div>
    </UCard>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import type { DelegatorAssertiveness } from '@shared/settings/types'
import SettingsSection from './SettingsSection.vue'
import SettingsDelegatorRouter from './SettingsDelegatorRouter.vue'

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

const agentsMcpInteractionAckSeconds = computed({
  get: () => settingsStore.get('agents.mcp.interactionAckSeconds') as number,
  set: (v: number) => settingsStore.set('agents.mcp.interactionAckSeconds', v)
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

const agentsPreviewControl = computed({
  get: () => settingsStore.get('agents.preview.control') as boolean,
  set: (v: boolean) => settingsStore.set('agents.preview.control', v)
})

const agentsPreviewAllowEvaluate = computed({
  get: () => settingsStore.get('agents.preview.allowEvaluate') as boolean,
  set: (v: boolean) => settingsStore.set('agents.preview.allowEvaluate', v)
})

const agentsPreviewAllowInput = computed({
  get: () => settingsStore.get('agents.preview.allowInput') as boolean,
  set: (v: boolean) => settingsStore.set('agents.preview.allowInput', v)
})

const delegatorEnabled = computed({
  get: () => settingsStore.get('agents.delegator.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('agents.delegator.enabled', v)
})

// Reka UI's Select reserves the empty string for the cleared/placeholder state,
// so the "none" choice needs a non-empty sentinel mapped to '' on the way in/out.
const DELEGATE_NONE = '__none__'
const delegatorDefaultDelegate = computed({
  get: () => (settingsStore.get('agents.delegator.defaultDelegate') as string) || DELEGATE_NONE,
  set: (v: string) =>
    settingsStore.set('agents.delegator.defaultDelegate', v === DELEGATE_NONE ? '' : v)
})

const delegatorAssertiveness = computed({
  get: () => settingsStore.get('agents.delegator.assertiveness') as DelegatorAssertiveness,
  set: (v: DelegatorAssertiveness) => settingsStore.set('agents.delegator.assertiveness', v)
})
const delegatorAllowBash = computed({
  get: () => settingsStore.get('agents.delegator.allowBash') as boolean,
  set: (v: boolean) => settingsStore.set('agents.delegator.allowBash', v)
})

const assertivenessItems: { label: string; value: DelegatorAssertiveness }[] = [
  { label: 'Suggest — expose tools, no push', value: 'suggest' },
  { label: 'Encourage — soft "prefer delegating"', value: 'encourage' },
  { label: 'Insist — imperative "you MUST delegate"', value: 'insist' },
  { label: 'Force — imperative + disable native subagents', value: 'force' }
]

// Delegate-model options: Ollama (installed) + Claude tiers from the agent
// catalog — the only brands with a runner today (design Q1). Value is the
// brand-qualified delegate id (`<brand>:<model>`) resolveDelegateModel expects.
const { agents, isAgentAvailable } = useAgentConfig()
const DELEGATE_BRAND_LABELS: Record<string, string> = { ollama: 'Ollama', claude: 'Claude' }
const delegateModelItems = computed(() => {
  const options = agents.value
    .filter((a) => a.brand === 'ollama' || a.brand === 'claude')
    .map((a) => {
      const available = isAgentAvailable(a)
      const brandLabel = DELEGATE_BRAND_LABELS[a.brand as string] ?? a.brand
      return {
        label: `${brandLabel} · ${a.label}${available ? '' : ' · not installed'}`,
        value: `${a.brand}:${a.model}`,
        disabled: !available
      }
    })
  return [{ label: 'None (require a per-call model)', value: DELEGATE_NONE }, ...options]
})
</script>
