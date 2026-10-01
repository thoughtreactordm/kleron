<template>
  <SettingsSection section="artifacts">
    <div class="space-y-6">
      <UFormField
        v-show="vis('artifacts.enabled')"
        :label="label('artifacts.enabled')"
        description="Let agents publish self-contained documents (HTML, SVG, Markdown, Mermaid) into the git-tracked .kleron/artifacts/ store and open them in the Artifact panel."
      >
        <template #hint>
          <SettingTierBadge setting-key="artifacts.enabled" />
        </template>
        <USwitch v-model="artifactsEnabled" />
      </UFormField>

      <UFormField
        v-show="vis('artifacts.networkAllowlist')"
        :label="label('artifacts.networkAllowlist')"
        description="Hosts an HTML artifact may load scripts, styles and fonts from. Everything else is cancelled; file:// and localhost stay blocked whatever is listed here."
      >
        <UInputTags
          v-model="artifactNetworkAllowlist"
          placeholder="cdn.example.com"
          icon="i-lucide-globe"
          add-on-blur
          class="w-full"
        />
      </UFormField>

      <UFormField
        v-show="vis('artifacts.refineExecutor')"
        :label="label('artifacts.refineExecutor')"
        description="Where the artifact panel's Refine action runs by default. Every refinement still lets you pick something else for that one run."
      >
        <USelect
          v-model="artifactRefineExecutor"
          :items="refineExecutorItems"
          value-key="value"
          class="w-64"
        />
      </UFormField>

      <UFormField
        v-show="vis('artifacts.refineAgent')"
        :label="label('artifacts.refineAgent')"
        description="The model that executor refines with. Leave it unset to use the executor's own default — the Claude CLI default, or the Delegator's default delegate."
      >
        <div class="flex items-center gap-1">
          <AgentSelector
            :selected-id="artifactRefineAgent || null"
            variant="outline"
            @select="artifactRefineAgent = $event"
          />
          <UButton
            v-if="artifactRefineAgent"
            icon="i-lucide-x"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Clear the refine model"
            @click="artifactRefineAgent = ''"
          />
        </div>
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { LOOP_EXECUTOR_IDS, LOOP_EXECUTOR_OPTIONS, loopExecutorOption } from '@shared/loop'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()

const artifactsEnabled = computed({
  get: () => settingsStore.get('artifacts.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('artifacts.enabled', v)
})

const artifactNetworkAllowlist = computed({
  get: () => settingsStore.get('artifacts.networkAllowlist') as string[],
  set: (v: string[]) => settingsStore.set('artifacts.networkAllowlist', v)
})

// The same executor catalog Ouro's node inspector picks from — a refinement is
// a one-shot run on the very same registry.
const refineExecutorItems = LOOP_EXECUTOR_OPTIONS.map((o) => ({
  label: o.label,
  value: o.id,
  description: o.description
}))

const artifactRefineExecutor = computed({
  get: () =>
    loopExecutorOption(settingsStore.get('artifacts.refineExecutor') as string)?.id ??
    LOOP_EXECUTOR_IDS.LOCAL_AGENT,
  set: (v: string) => settingsStore.set('artifacts.refineExecutor', v)
})

const artifactRefineAgent = computed({
  get: () => (settingsStore.get('artifacts.refineAgent') as string) ?? '',
  set: (v: string) => settingsStore.set('artifacts.refineAgent', v)
})
</script>
