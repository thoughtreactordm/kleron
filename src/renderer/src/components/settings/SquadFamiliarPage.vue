<template>
  <!-- A Familiar's page: what it's doing, then its Look and its Domain file. A file that won't load
       gets the error and an Open file action instead. -->
  <div
    v-if="familiar"
    class="space-y-10"
  >
    <div class="flex items-center gap-3">
      <StatusDot
        :status="status.dot"
        :label="status.text"
      />
      <p class="text-sm whitespace-nowrap">
        {{ status.text
        }}<span
          v-if="status.detail"
          class="text-muted"
        >
          · {{ status.detail }}</span
        >
      </p>
      <span class="flex-1" />
      <p class="text-sm text-muted truncate">{{ familiar.outcome }}</p>
    </div>

    <section
      :id="settingRowId('squad.familiar.look')"
      class="space-y-3"
    >
      <div>
        <p class="type-section-label">{{ searchEntry('squad.familiar.look')?.label }}</p>
        <p class="type-supporting text-muted">
          {{ searchEntry('squad.familiar.look')?.description }}
        </p>
      </div>
      <FamiliarAvatarPicker
        :key="familiar.id"
        :look="squadLook(familiar)"
        :save="saveLook"
        :name="familiar.name"
        :tones="false"
      />
    </section>

    <section
      :id="settingRowId('squad.familiar.model')"
      class="space-y-4"
    >
      <div>
        <p class="type-section-label">{{ searchEntry('squad.familiar.model')?.label }}</p>
        <p class="type-supporting text-muted">
          {{ searchEntry('squad.familiar.model')?.description }}
        </p>
      </div>
      <SettingsField
        label="Agent override"
        help="Leave unset to inherit the Familiars default agent."
      >
        <div class="flex items-center gap-2">
          <AgentSelector
            :selected-id="familiarAgentId"
            block
            variant="outline"
            class="w-64"
            @select="saveAgent"
          >
            <template
              v-if="!familiar.agent"
              #trigger="{ open }"
            >
              <UButton
                :label="squadDefaultAgentPlaceholder"
                trailing-icon="i-tabler-chevron-down"
                variant="outline"
                color="neutral"
                size="sm"
                class="w-full justify-between text-muted"
                :aria-expanded="open"
              />
            </template>
          </AgentSelector>
          <UButton
            v-if="familiar.agent"
            icon="i-tabler-x"
            size="sm"
            color="neutral"
            variant="ghost"
            aria-label="Reset agent to Familiars default"
            title="Reset to Familiars default"
            @click="saveAgent(null)"
          />
        </div>
      </SettingsField>
      <SettingsField
        label="Effort override"
        help="Clamped to the effective agent's supported reasoning levels."
      >
        <USelect
          v-model="familiarEffort"
          :items="familiarEffortItems"
          :disabled="effectiveEffortOptions.length === 0"
          value-key="value"
          class="w-56"
        />
      </SettingsField>
    </section>

    <section class="space-y-3">
      <p class="type-section-label">Domain</p>
      <SettingsField
        :id="settingRowId('squad.familiar.domain')"
        :label="searchEntry('squad.familiar.domain')?.label"
        :help="searchEntry('squad.familiar.domain')?.description"
      >
        <div class="flex items-center justify-end gap-2 min-w-0">
          <code
            v-if="path"
            class="text-sm font-mono text-muted truncate"
            :title="path"
            >{{ path }}</code
          >
          <UButton
            label="Open in editor"
            icon="i-tabler-file-pencil"
            size="sm"
            color="neutral"
            variant="subtle"
            @click="openFile(familiar.id, familiar.name)"
          />
        </div>
      </SettingsField>
    </section>
  </div>

  <div
    v-else-if="broken"
    class="space-y-6"
  >
    <SettingsBanner
      tone="error"
      placement="none"
      title="This file won't load"
      :description="broken.error"
      :actions="[
        {
          label: 'Open file',
          icon: 'i-tabler-file-pencil',
          color: 'neutral',
          variant: 'outline',
          onClick: () => openFile(broken!.id, `${broken!.id}.md`)
        }
      ]"
    />
    <p class="text-sm text-muted">
      <code class="font-mono">{{ broken.file }}</code> stays in your Familiars list as “Won't load”
      until it parses. Fix it in the editor, or remove it from the ⋯ menu.
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { brandEfforts, clampEffort } from '@shared/agents/chatBounds'
import type { FamiliarAvatar as FamiliarLook } from '@shared/familiar/avatar'
import { parseFamiliarAgent } from '@shared/familiar/squad'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'
import FamiliarAvatarPicker from '@renderer/components/panels/familiar/avatar/FamiliarAvatarPicker.vue'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useOpenDomainFile } from '@renderer/composables/useFamiliarControls'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import { searchEntry } from '@renderer/composables/useSettingsSearch'
import { squadLook } from '@renderer/composables/useSquadCard'
import { squadRunStatus, useSquadRoster } from '@renderer/composables/useSquadRoster'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import type { AgentConfig } from '@renderer/types'
import SettingsBanner from './SettingsBanner.vue'
import SettingsField from './SettingsField.vue'
import StatusDot from './StatusDot.vue'

const EFFORT_DEFAULT = '__default__'
const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  none: 'None',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
  ultracode: 'Ultracode'
}

const props = defineProps<{
  /** The Familiar's id, or a broken file's stem. */
  id: string
}>()

const squad = useSquadStatusStore()
const settingsStore = useSettingsStore()
const settingsNavigation = useSettingsNavigationStore()
const { agents, getAgentById } = useAgentConfig()
const openDomainFile = useOpenDomainFile()
const { list, squadOn, act } = useSquadRoster()

const familiar = computed(() => list.value?.familiars.find((f) => f.id === props.id))
const broken = computed(() => list.value?.broken.find((b) => b.id === props.id))

function resolveAgentConfig(raw: string | null | undefined): AgentConfig | undefined {
  const parsed = parseFamiliarAgent(raw)
  if (parsed.agentId) {
    const direct = getAgentById(parsed.agentId)
    if (direct) return direct
  }
  if (!parsed.brand) return undefined
  const pool = agents.value.filter((a) => (a.brand ?? 'claude') === parsed.brand)
  if (!parsed.model) return pool[0]
  const lower = parsed.model.toLowerCase()
  return (
    pool.find((a) => a.id === parsed.model || a.model === parsed.model) ??
    pool.find(
      (a) =>
        a.id.toLowerCase() === lower ||
        a.model?.toLowerCase() === lower ||
        a.label.toLowerCase() === lower
    )
  )
}

const squadDefaultAgentId = computed(
  () =>
    (settingsStore.get('familiar.squad.defaultAgent') as string) ||
    (settingsStore.get('chat.defaultModel') as string)
)

const squadDefaultAgentPlaceholder = computed(() => {
  const cfg = resolveAgentConfig(squadDefaultAgentId.value)
  return `Familiars default (${cfg?.label ?? squadDefaultAgentId.value})`
})

const familiarAgentId = computed(() => {
  if (!familiar.value?.agent) return null
  return resolveAgentConfig(familiar.value.agent)?.id ?? familiar.value.agent
})

const effectiveAgentConfig = computed(() =>
  resolveAgentConfig(familiar.value?.agent || squadDefaultAgentId.value)
)

const effectiveEffortOptions = computed(() => brandEfforts(effectiveAgentConfig.value))

const familiarEffortItems = computed(() => {
  const squadEffort = settingsStore.get('familiar.squad.defaultEffort') as ReasoningEffort | null
  const clampedSquad = clampEffort(squadEffort, effectiveEffortOptions.value)
  const inheritedLabel = clampedSquad ? EFFORT_LABELS[clampedSquad] : 'Provider default'
  return [
    { label: `Familiars default (${inheritedLabel})`, value: EFFORT_DEFAULT },
    ...effectiveEffortOptions.value.map((level) => ({
      label: EFFORT_LABELS[level],
      value: level
    }))
  ]
})

const familiarEffort = computed({
  get: () => {
    const stored = familiar.value?.effort ?? null
    if (!stored) return EFFORT_DEFAULT
    return clampEffort(stored, effectiveEffortOptions.value) ?? EFFORT_DEFAULT
  },
  set: (value: string) => {
    const next = value === EFFORT_DEFAULT ? null : (value as ReasoningEffort)
    void act(`update ${familiar.value?.name ?? props.id}'s effort`, () =>
      squad.setEffort(props.id, next)
    )
  }
})

async function saveAgent(agentId: string | null): Promise<void> {
  const name = familiar.value?.name ?? props.id
  await act(`update ${name}'s agent`, async () => {
    await squad.setAgent(props.id, agentId)
    const storedEffort = familiar.value?.effort ?? null
    if (storedEffort) {
      const nextCfg = resolveAgentConfig(agentId || squadDefaultAgentId.value)
      const clamped = clampEffort(storedEffort, brandEfforts(nextCfg))
      if (clamped !== storedEffort) {
        await squad.setEffort(props.id, clamped)
      }
    }
  })
}
const status = computed(() =>
  familiar.value
    ? squadRunStatus(familiar.value, squad.statusFor(familiar.value.id), squadOn.value)
    : { dot: 'off' as const, text: 'Off' }
)

/** The domain file's path, shown beside Open in editor; blank until main answers. */
const path = ref('')
watch(
  () => familiar.value?.id,
  async (id) => {
    path.value = ''
    if (!id) return
    try {
      path.value = await squad.domainFile(id)
    } catch {
      // Only the path's label is lost: Open in editor asks again and reports a failure.
    }
  },
  { immediate: true }
)

function saveLook(look: FamiliarLook): Promise<void> {
  // The picker keeps the look's tone: the file keeps the animal, fur, accent and tone.
  return squad.setLook(props.id, {
    species: look.species,
    color: look.color,
    accent: look.eye,
    tone: look.tone
  })
}

/** The editor shows behind Settings, so Settings gets out of the way first. */
function openFile(id: string, name: string): Promise<void> {
  settingsNavigation.close()
  return act(`open ${name}'s domain file`, () => openDomainFile(id))
}
</script>
