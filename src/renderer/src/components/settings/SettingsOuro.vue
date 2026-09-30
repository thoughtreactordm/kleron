<template>
  <SettingsSection section="ouro">
    <div class="space-y-8">
      <div>
        <p class="type-section-label text-muted mb-4">Run defaults</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('ouro.maxIterations')"
            :label="label('ouro.maxIterations')"
            description="Default LoopBack ceiling for new graphs. Graphs and LoopBack nodes can set a lower cap."
          >
            <UInput
              v-model.number="maxIterations"
              type="number"
              :min="1"
              :max="1000"
              :step="1"
              class="w-28"
            />
          </UFormField>

          <UFormField
            v-show="vis('ouro.tokenBudget')"
            :label="label('ouro.tokenBudget')"
            description="Global token cap across a run. 0 = unlimited (graph/node caps still apply)."
          >
            <UInput
              v-model.number="tokenBudget"
              type="number"
              :min="0"
              :max="10000000"
              :step="1000"
              class="w-36"
            />
          </UFormField>

          <UFormField
            v-show="vis('ouro.costBudgetUsd')"
            :label="label('ouro.costBudgetUsd')"
            description="Global dollar cap across a run. 0 = unlimited (graph/node caps still apply)."
          >
            <UInput
              v-model.number="costBudgetUsd"
              type="number"
              :min="0"
              :max="1000"
              :step="0.5"
              class="w-28"
            />
          </UFormField>

          <UFormField
            v-show="vis('ouro.judgeModel')"
            :label="label('ouro.judgeModel')"
            description="Default model for hybrid guard LLM judges. Empty falls back to the Delegator default delegate."
          >
            <USelect
              v-model="judgeModel"
              :items="judgeModelItems"
              value-key="value"
              class="w-72"
            />
          </UFormField>

          <UFormField
            v-show="vis('ouro.codexCloudEnvId')"
            :label="label('ouro.codexCloudEnvId')"
            description="Default --env for Task nodes using the Codex Cloud executor. Discover via interactive `codex cloud`. Empty requires a per-node envId."
          >
            <UInput
              v-model="codexCloudEnvId"
              placeholder="env_…"
              class="w-72"
            />
          </UFormField>
        </div>
      </div>

      <div>
        <p class="type-section-label text-muted mb-4">Notify</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('ouro.notify.enabled')"
            :label="label('ouro.notify.enabled')"
            description="Surface guard notify actions as non-blocking toast/push alerts."
          >
            <USwitch v-model="notifyEnabled" />
          </UFormField>

          <UFormField
            v-show="vis('ouro.notify.channel')"
            :label="label('ouro.notify.channel')"
            description="Where guard notify events land."
          >
            <USelect
              v-model="notifyChannel"
              :items="NOTIFY_CHANNEL_ITEMS"
              value-key="value"
              class="w-40"
              :disabled="!notifyEnabled"
            />
          </UFormField>
        </div>
      </div>

      <div>
        <p class="type-section-label text-muted mb-4">Alarm</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('ouro.alarm.enabled')"
            :label="label('ouro.alarm.enabled')"
            description="Raise a blocking modal when a guard alarm action fires."
          >
            <USwitch v-model="alarmEnabled" />
          </UFormField>

          <UFormField
            v-show="vis('ouro.alarm.playSound')"
            :label="label('ouro.alarm.playSound')"
            description="Play a sound with the alarm modal."
          >
            <USwitch
              v-model="alarmPlaySound"
              :disabled="!alarmEnabled"
            />
          </UFormField>
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()

const maxIterations = computed({
  get: () => settingsStore.get('ouro.maxIterations') as number,
  set: (v: number) => settingsStore.set('ouro.maxIterations', v)
})

const tokenBudget = computed({
  get: () => settingsStore.get('ouro.tokenBudget') as number,
  set: (v: number) => settingsStore.set('ouro.tokenBudget', v)
})

const costBudgetUsd = computed({
  get: () => settingsStore.get('ouro.costBudgetUsd') as number,
  set: (v: number) => settingsStore.set('ouro.costBudgetUsd', v)
})

// Reka UI Select reserves '' for cleared/placeholder — map "Use Delegator default"
// through a non-empty sentinel.
const JUDGE_NONE = '__none__'
const judgeModel = computed({
  get: () => (settingsStore.get('ouro.judgeModel') as string) || JUDGE_NONE,
  set: (v: string) => settingsStore.set('ouro.judgeModel', v === JUDGE_NONE ? '' : v)
})

const codexCloudEnvId = computed({
  get: () => settingsStore.get('ouro.codexCloudEnvId') as string,
  set: (v: string) => settingsStore.set('ouro.codexCloudEnvId', v)
})

const { agents, isAgentAvailable } = useAgentConfig()
const JUDGE_BRAND_LABELS: Record<string, string> = { ollama: 'Ollama', claude: 'Claude' }
const judgeModelItems = computed(() => {
  const options = agents.value
    .filter((a) => a.brand === 'ollama' || a.brand === 'claude')
    .map((a) => {
      const available = isAgentAvailable(a)
      const brandLabel = JUDGE_BRAND_LABELS[a.brand as string] ?? a.brand
      return {
        label: `${brandLabel} · ${a.label}${available ? '' : ' · not installed'}`,
        value: `${a.brand}:${a.model}`,
        disabled: !available
      }
    })
  return [{ label: 'Use Delegator default', value: JUDGE_NONE }, ...options]
})

const notifyEnabled = computed({
  get: () => settingsStore.get('ouro.notify.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('ouro.notify.enabled', v)
})

type NotifyChannel = 'toast' | 'push' | 'both'
const NOTIFY_CHANNEL_ITEMS: { label: string; value: NotifyChannel }[] = [
  { label: 'Toast', value: 'toast' },
  { label: 'Push', value: 'push' },
  { label: 'Both', value: 'both' }
]

const notifyChannel = computed({
  get: () => settingsStore.get('ouro.notify.channel') as NotifyChannel,
  set: (v: NotifyChannel) => settingsStore.set('ouro.notify.channel', v)
})

const alarmEnabled = computed({
  get: () => settingsStore.get('ouro.alarm.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('ouro.alarm.enabled', v)
})

const alarmPlaySound = computed({
  get: () => settingsStore.get('ouro.alarm.playSound') as boolean,
  set: (v: boolean) => settingsStore.set('ouro.alarm.playSound', v)
})
</script>
