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
      <SettingsField
        v-show="vis('agents.mcp.enabled')"
        setting-key="agents.mcp.enabled"
      >
        <USwitch v-model="agentsMcpEnabled" />
      </SettingsField>
      <SettingsField
        v-show="vis('agents.mcp.interactionTimeoutMinutes')"
        setting-key="agents.mcp.interactionTimeoutMinutes"
      >
        <SettingControl setting-key="agents.mcp.interactionTimeoutMinutes" />
      </SettingsField>
      <SettingsField
        v-show="vis('agents.mcp.interactionAckSeconds')"
        setting-key="agents.mcp.interactionAckSeconds"
      >
        <SettingControl setting-key="agents.mcp.interactionAckSeconds" />
      </SettingsField>
    </div>

    <div
      v-show="vis('agents.mcp.alwaysAllow')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Tool Permissions</p>
      <div class="space-y-6">
        <SettingsField setting-key="agents.mcp.alwaysAllow">
          <div class="flex flex-col gap-2">
            <UInputTags
              v-model="alwaysAllow"
              placeholder="kleron_tool_name"
              icon="i-tabler-shield-check"
              add-on-blur
              class="w-full"
            />
            <div>
              <UButton
                variant="ghost"
                size="xs"
                icon="i-tabler-shield-off"
                :disabled="alwaysAllow.length === 0"
                @click="alwaysAllow = []"
              >
                Revoke all
              </UButton>
            </div>
          </div>
        </SettingsField>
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
      <p class="type-section-label text-muted mb-4">Browser Permissions</p>
      <div class="space-y-6">
        <SettingsField
          v-show="vis('agents.preview.control')"
          setting-key="agents.preview.control"
        >
          <USwitch
            v-model="agentsPreviewControl"
            :disabled="!agentsMcpEnabled"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('agents.preview.allowEvaluate')"
          setting-key="agents.preview.allowEvaluate"
        >
          <USwitch
            v-model="agentsPreviewAllowEvaluate"
            :disabled="!agentsMcpEnabled || !agentsPreviewControl"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('agents.preview.allowInput')"
          setting-key="agents.preview.allowInput"
        >
          <USwitch
            v-model="agentsPreviewAllowInput"
            :disabled="!agentsMcpEnabled || !agentsPreviewControl"
          />
        </SettingsField>
      </div>
    </div>

    <div
      v-show="vis('mcp.library') || mcpServerMatched"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">External MCP Servers</p>
      <SettingsMcpLibrary :filter="filter" />
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { itemsMatching } from '@renderer/composables/useSettingsItems'
import SettingsSection from './SettingsSection.vue'
import SettingsField from './SettingsField.vue'
import SettingControl from './SettingControl.vue'
import SettingsMcpLibrary from './SettingsMcpLibrary.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis } = useSettingsFields(props)
// A search hit on one server's name shows the list with just that server.
const mcpServerMatched = computed(() => !!itemsMatching(props.filter, 'bridge')?.size)

const agentsMcpEnabled = settingModel('agents.mcp.enabled')
const alwaysAllow = settingModel('agents.mcp.alwaysAllow')
const agentsPreviewControl = settingModel('agents.preview.control')
const agentsPreviewAllowEvaluate = settingModel('agents.preview.allowEvaluate')
const agentsPreviewAllowInput = settingModel('agents.preview.allowInput')
</script>
