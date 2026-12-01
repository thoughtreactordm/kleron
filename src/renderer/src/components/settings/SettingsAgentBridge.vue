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
        :description="desc('agents.mcp.enabled')"
      >
        <template #hint>
          <SettingTierBadge setting-key="agents.mcp.enabled" />
        </template>
        <USwitch v-model="agentsMcpEnabled" />
      </UFormField>
      <UFormField
        v-show="vis('agents.mcp.interactionTimeoutMinutes')"
        :label="label('agents.mcp.interactionTimeoutMinutes')"
        :description="desc('agents.mcp.interactionTimeoutMinutes')"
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
        :description="desc('agents.mcp.interactionAckSeconds')"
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
          :description="desc('agents.mcp.alwaysAllow')"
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
          :description="desc('agents.preview.control')"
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
          :description="desc('agents.preview.allowEvaluate')"
        >
          <USwitch
            v-model="agentsPreviewAllowEvaluate"
            :disabled="!agentsMcpEnabled || !agentsPreviewControl"
          />
        </UFormField>
        <UFormField
          v-show="vis('agents.preview.allowInput')"
          :label="label('agents.preview.allowInput')"
          :description="desc('agents.preview.allowInput')"
        >
          <USwitch
            v-model="agentsPreviewAllowInput"
            :disabled="!agentsMcpEnabled || !agentsPreviewControl"
          />
        </UFormField>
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
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { itemsMatching } from '@renderer/composables/useSettingsItems'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import SettingsMcpLibrary from './SettingsMcpLibrary.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)
// A search hit on one server's name shows the list with just that server.
const mcpServerMatched = computed(() => !!itemsMatching(props.filter, 'bridge')?.size)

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
