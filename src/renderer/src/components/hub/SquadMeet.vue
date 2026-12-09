<template>
  <!-- "Meet your squad" (spec-familiar-squad U10): the onboarding step and the
       Hub's Activate Familiars modal. Its picks stay in the draft until Start. -->
  <div class="flex flex-col gap-5">
    <p class="type-supporting text-muted">
      Familiars work on their own, each in its domain. They notice work, do it in a worktree, open a
      PR and tell you. You merge.
    </p>

    <div
      v-if="!draft.loaded.value"
      class="grid gap-3 sm:grid-cols-2"
    >
      <USkeleton
        v-for="n in 2"
        :key="n"
        class="h-32 rounded-lg"
      />
    </div>
    <div
      v-else-if="draft.familiars.value.length"
      class="grid gap-3 sm:grid-cols-2"
    >
      <UCard
        v-for="f in draft.familiars.value"
        :key="f.id"
        variant="subtle"
        :ui="{ body: 'flex flex-col gap-2' }"
      >
        <div class="flex items-center gap-3">
          <FamiliarAvatar
            :look="squadLook(f)"
            :expression="draft.isOn(f.id) ? 'idle' : 'asleep'"
            :size="52"
            :badge="false"
            :gaze="220"
            :seed="f.id"
          />
          <div class="min-w-0 flex-1">
            <div class="type-item-title text-highlighted">{{ f.name }}</div>
            <div class="type-supporting text-muted">
              {{ draft.isOn(f.id) ? 'Starts on' : 'Stays off' }}
            </div>
          </div>
          <UTooltip
            :text="draft.atCap(f.id) ? DOMAIN_CAP_HINT : undefined"
            :disabled="!draft.atCap(f.id)"
          >
            <USwitch
              :model-value="draft.isOn(f.id)"
              :disabled="draft.atCap(f.id)"
              :aria-label="`${f.name} on`"
              @update:model-value="draft.setOn(f.id, $event)"
            />
          </UTooltip>
        </div>
        <p class="text-sm text-default">{{ f.outcome }}</p>
        <div
          v-if="f.triggers.length"
          class="flex flex-wrap gap-1"
        >
          <UBadge
            v-for="w in f.triggers.map(describeSquadTrigger)"
            :key="w"
            :label="w"
            color="neutral"
            variant="outline"
            size="sm"
          />
        </div>
      </UCard>
    </div>
    <UAlert
      v-else
      color="neutral"
      variant="subtle"
      icon="i-lucide-paw-print"
      title="Your squad is empty"
      description="Every Familiar's domain file was removed. Restore the built-ins to meet them again."
      :actions="[
        {
          label: 'Restore built-ins',
          icon: 'i-lucide-rotate-ccw',
          color: 'neutral',
          variant: 'soft',
          loading: restoring,
          onClick: restore
        }
      ]"
    />

    <div class="grid gap-5 sm:grid-cols-2">
      <div class="flex flex-col gap-1.5">
        <h3 class="type-section-label text-highlighted">They never</h3>
        <div
          v-for="r in SQUAD_NEVERS"
          :key="r"
          class="flex items-start gap-2 text-sm text-default"
        >
          <UIcon
            name="i-lucide-shield-check"
            class="mt-0.5 size-4 shrink-0 text-success"
          />
          <span>{{ r }}</span>
        </div>
      </div>
      <div class="flex flex-col gap-1.5">
        <h3 class="type-section-label text-highlighted">They wait for you to</h3>
        <div
          v-for="r in SQUAD_WAITS_FOR_YOU"
          :key="r"
          class="flex items-start gap-2 text-sm text-default"
        >
          <UIcon
            name="i-lucide-hand"
            class="mt-0.5 size-4 shrink-0 text-warning"
          />
          <span>{{ r }}</span>
        </div>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-3">
      <span class="text-sm text-default">{{ allowanceEditor.label }}</span>
      <UInputNumber
        :model-value="draft.allowance.value"
        v-bind="allowanceEditor.bounds"
        :format-options="allowanceEditor.format"
        size="sm"
        class="w-32"
        :aria-label="allowanceEditor.label"
        @update:model-value="setAllowance"
      />
      <span class="type-supporting min-w-0 flex-1 text-muted">
        For API-billed agents. Subscriptions stop at
        {{ Math.round(settings.get('familiar.squad.quotaReserve') * 100) }}% of any window.
      </span>
    </div>

    <UAlert
      color="neutral"
      variant="subtle"
      icon="i-lucide-git-branch"
      title="Tip"
      :description="BRANCH_PROTECTION_NOTE"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import {
  BRANCH_PROTECTION_NOTE,
  DOMAIN_CAP_HINT,
  SQUAD_NEVERS,
  SQUAD_WAITS_FOR_YOU,
  describeSquadTrigger
} from '@shared/familiar/squad'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { SquadDraft } from '@renderer/composables/useSquadDraft'
import { squadLook } from '@renderer/composables/useSquadCard'
import { allowanceValue, useSquadAllowance } from '@renderer/composables/useSquadAllowance'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

const settings = useSettingsStore()
const squad = useSquadStatusStore()

// The list reads the familiars folder even while the squad is off.
onMounted(() => {
  squad.ensureLoaded()
  void squad.refresh()
})

const props = defineProps<{ draft: SquadDraft }>()

const allowanceEditor = useSquadAllowance()

function setAllowance(usd: number | null | undefined): void {
  props.draft.setAllowance(allowanceValue(usd))
}

const restoring = ref(false)
async function restore(): Promise<void> {
  restoring.value = true
  try {
    await squad.restoreBuiltIns()
  } catch (error) {
    notifyError({ title: "Couldn't restore the built-in Familiars", error })
  } finally {
    restoring.value = false
  }
}
</script>
