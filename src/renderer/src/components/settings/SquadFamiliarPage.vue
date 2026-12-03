<template>
  <!-- A Familiar's page (spec-settings-squad SQ4): what it's doing, then its Look and its
       Domain file. A file that won't load gets the error and an Open file action instead. -->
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

    <section class="space-y-3">
      <p class="type-section-label">Domain</p>
      <UFormField
        :id="settingRowId('squad.familiar.planning')"
        :label="searchEntry('squad.familiar.planning')?.label"
        :description="searchEntry('squad.familiar.planning')?.description"
      >
        <USwitch
          :model-value="takesPlanning"
          :loading="savingPlanning"
          :disabled="savingPlanning"
          @update:model-value="setPlanning"
        />
      </UFormField>
      <UFormField
        :id="settingRowId('squad.familiar.domain')"
        :label="searchEntry('squad.familiar.domain')?.label"
        :description="searchEntry('squad.familiar.domain')?.description"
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
            icon="i-lucide-file-pen"
            size="sm"
            color="neutral"
            variant="subtle"
            @click="openFile(familiar.id, familiar.name)"
          />
        </div>
      </UFormField>
    </section>
  </div>

  <div
    v-else-if="broken"
    class="space-y-6"
  >
    <UAlert
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="This file won't load"
      :description="broken.error"
      :actions="[
        {
          label: 'Open file',
          icon: 'i-lucide-file-pen',
          color: 'neutral',
          variant: 'outline',
          onClick: () => openFile(broken!.id, `${broken!.id}.md`)
        }
      ]"
    />
    <p class="text-sm text-muted">
      <code class="font-mono">{{ broken.file }}</code> stays in the squad as “Won't load” until it
      parses. Fix it in the editor, or remove it from the ⋯ menu.
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { FamiliarAvatar as FamiliarLook } from '@shared/familiar/avatar'
import { AGENT_PLANNING_STATUS } from '@shared/kanban'
import FamiliarAvatarPicker from '@renderer/components/panels/familiar/avatar/FamiliarAvatarPicker.vue'
import { useOpenDomainFile } from '@renderer/composables/useFamiliarControls'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import { searchEntry } from '@renderer/composables/useSettingsSearch'
import { squadLook } from '@renderer/composables/useSquadCard'
import { squadRunStatus, useSquadRoster } from '@renderer/composables/useSquadRoster'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import StatusDot from './StatusDot.vue'

const props = defineProps<{
  /** The Familiar's id, or a broken file's stem. */
  id: string
}>()

const squad = useSquadStatusStore()
const settingsNavigation = useSettingsNavigationStore()
const openDomainFile = useOpenDomainFile()
const { list, squadOn, act } = useSquadRoster()

const familiar = computed(() => list.value?.familiars.find((f) => f.id === props.id))
const broken = computed(() => list.value?.broken.find((b) => b.id === props.id))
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
  // The picker keeps the look's tone (R29, U20): the file keeps the animal, fur, accent and tone.
  return squad.setLook(props.id, {
    species: look.species,
    color: look.color,
    accent: look.eye,
    tone: look.tone
  })
}

/** Whether its domain file holds the `agent-planning` trigger (spec-spec-to-ship K8, K13). */
const takesPlanning = computed(() => !!familiar.value?.triggers.includes(AGENT_PLANNING_STATUS))
const savingPlanning = ref(false)

async function setPlanning(held: boolean): Promise<void> {
  const name = familiar.value?.name ?? props.id
  savingPlanning.value = true
  await act(`${held ? 'give' : 'take'} planning cards ${held ? 'to' : 'from'} ${name}`, () =>
    squad.setTrigger(props.id, AGENT_PLANNING_STATUS, held)
  )
  savingPlanning.value = false
}

/** The editor shows behind Settings, so Settings gets out of the way first. */
function openFile(id: string, name: string): Promise<void> {
  settingsNavigation.close()
  return act(`open ${name}'s domain file`, () => openDomainFile(id))
}
</script>
