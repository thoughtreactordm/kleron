<template>
  <SettingsSection section="bridge">
    <div
      v-show="
        anyVis(
          'agents.mcp.enabled',
          'agents.mcp.interactionTimeoutMinutes',
          'agents.mcp.interactionAckSeconds'
        )
      "
      class="space-y-6"
    >
      <UFormField
        v-show="vis('agents.mcp.enabled')"
        :label="label('agents.mcp.enabled')"
        description="Attach Kleron's internal MCP server to agent sessions — gives non-Claude agents interactive questions, task checklists, and app tools. Your agent CLI configs are never edited; the one exception is Cursor, which only reads MCP servers from a file, so a temporary `kleron` entry is added to the project's .cursor/mcp.json while a Cursor chat runs."
      >
        <template #hint>
          <SettingTierBadge setting-key="agents.mcp.enabled" />
        </template>
        <USwitch v-model="agentsMcpEnabled" />
      </UFormField>
      <UFormField
        v-show="vis('agents.mcp.interactionTimeoutMinutes')"
        :label="label('agents.mcp.interactionTimeoutMinutes')"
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
        :label="label('agents.mcp.interactionAckSeconds')"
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
    </div>

    <div
      v-show="vis('agents.mcp.alwaysAllow')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Tool Permissions</p>
      <div class="space-y-6">
        <UFormField
          :label="label('agents.mcp.alwaysAllow')"
          description="Kleron tools you chose to “always allow” from a permission prompt — they run without asking. Remove one to be asked again."
        >
          <div class="flex flex-col gap-2">
            <UInputTags
              v-model="alwaysAllow"
              placeholder="kleron_tool_name"
              icon="i-lucide-shield-check"
              add-on-blur
              class="w-full"
            />
            <div>
              <UButton
                variant="ghost"
                size="xs"
                icon="i-lucide-shield-off"
                :disabled="alwaysAllow.length === 0"
                @click="alwaysAllow = []"
              >
                Revoke all
              </UButton>
            </div>
          </div>
        </UFormField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'agents.preview.control',
          'agents.preview.allowEvaluate',
          'agents.preview.allowInput'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Preview Permissions</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('agents.preview.control')"
          :label="label('agents.preview.control')"
          description="Allow agents to observe and drive the live preview — navigate it (within your dev-server origin only), reload it, and read what it renders. The first preview action each session asks your approval, and while a grant is active the Preview panel shows it and lets you stop it. Off → the preview tools are not offered to agents at all."
        >
          <template #hint>
            <SettingTierBadge setting-key="agents.preview.control" />
          </template>
          <USwitch
            v-model="agentsPreviewControl"
            :disabled="!agentsMcpEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('agents.preview.allowEvaluate')"
          :label="label('agents.preview.allowEvaluate')"
          description="Let agents run arbitrary JavaScript in the preview page (kleron_preview_evaluate). Triple-gated: this and preview control must both be on, and each session still asks a separate approval before the first evaluate. The most powerful preview capability — leave off unless you need it."
        >
          <USwitch
            v-model="agentsPreviewAllowEvaluate"
            :disabled="!agentsMcpEnabled || !agentsPreviewControl"
          />
        </UFormField>
        <UFormField
          v-show="vis('agents.preview.allowInput')"
          :label="label('agents.preview.allowInput')"
          description="Let agents click, type, press keys, hover and scroll in the preview (kleron_preview_click / _type / _press / _hover / _scroll) — enough to open a modal, fill a form, tab through fields, or reach a state only interaction produces. Triple-gated: this and preview control must both be on, and each session asks its own separate approval before the first input. Input mutates your running app and can hit real APIs — leave off unless you need it."
        >
          <USwitch
            v-model="agentsPreviewAllowInput"
            :disabled="!agentsMcpEnabled || !agentsPreviewControl"
          />
        </UFormField>
      </div>
    </div>

    <div
      v-show="vis('mcp.library')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">External MCP Servers</p>
      <SettingsMcpLibrary />
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import SettingsMcpLibrary from './SettingsMcpLibrary.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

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

const alwaysAllow = computed({
  get: () => (settingsStore.get('agents.mcp.alwaysAllow') as string[]) ?? [],
  set: (v: string[]) => settingsStore.set('agents.mcp.alwaysAllow', v)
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
</script>
