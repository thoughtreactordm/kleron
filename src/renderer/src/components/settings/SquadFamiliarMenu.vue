<template>
  <!-- A Familiar page's header (spec-settings-squad SQ4): its on/off switch, then a ⋯ with
       Open thread, Reset to built-in and Remove. A broken file gets only the ⋯. -->
  <div class="flex items-center gap-2 shrink-0">
    <UTooltip
      v-if="familiar"
      :text="atCap(familiar) ? DOMAIN_CAP_HINT : undefined"
      :disabled="!atCap(familiar)"
    >
      <USwitch
        :model-value="familiar.on"
        :disabled="atCap(familiar) || busy.has(familiar.id)"
        :loading="busy.has(familiar.id)"
        :label="familiar.on ? 'On' : 'Off'"
        :aria-label="`${familiar.name} on`"
        @update:model-value="switchOn(familiar, $event)"
      />
    </UTooltip>
    <UDropdownMenu
      v-if="entry"
      :items="menu"
    >
      <UButton
        icon="i-lucide-ellipsis"
        color="neutral"
        variant="ghost"
        :aria-label="`${entry.name} menu`"
      />
    </UDropdownMenu>

    <UModal
      v-model:open="confirmOpen"
      :title="confirming?.title"
      :description="confirming?.description"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            @click="confirmOpen = false"
          />
          <UButton
            :label="confirming?.label"
            color="error"
            :loading="confirmRunning"
            @click="runConfirm"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { DOMAIN_CAP_HINT } from '@shared/familiar/squad'
import { useSquadRoster } from '@renderer/composables/useSquadRoster'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'

const props = defineProps<{
  /** The Familiar's id, or a broken file's stem. */
  id: string
}>()

const squad = useSquadStatusStore()
const settingsNavigation = useSettingsNavigationStore()
const threads = useSquadThreads()
const { list, squadOn, atCap, busy, switchOn, act } = useSquadRoster()

const familiar = computed(() => list.value?.familiars.find((f) => f.id === props.id))

/** What the menu acts on: a Familiar by name, or a broken file by its file name. */
const entry = computed(() => {
  const f = familiar.value
  if (f) return { id: f.id, name: f.name, builtIn: f.builtIn }
  const b = list.value?.broken.find((x) => x.id === props.id)
  return b ? { id: b.id, name: `${b.id}.md`, builtIn: b.builtIn } : null
})

interface Confirming {
  title: string
  description: string
  label: string
  run: () => Promise<void>
}
const confirmOpen = ref(false)
const confirming = ref<Confirming | null>(null)
const confirmRunning = ref(false)

function confirm(c: Confirming): void {
  confirming.value = c
  confirmOpen.value = true
}

async function runConfirm(): Promise<void> {
  const c = confirming.value
  if (!c) return
  confirmRunning.value = true
  try {
    await c.run()
  } finally {
    confirmRunning.value = false
    confirmOpen.value = false
  }
}

const menu = computed((): DropdownMenuItem[][] => {
  const e = entry.value
  if (!e) return []
  const groups: DropdownMenuItem[][] = []
  if (familiar.value) {
    groups.push([
      {
        label: 'Open thread',
        icon: 'i-lucide-message-circle',
        disabled: !squadOn.value,
        onSelect: () => {
          // The thread shows behind Settings: get it out of the way. openThread reports its own failures.
          settingsNavigation.close()
          void threads.openThread(e.id)
        }
      }
    ])
  }
  groups.push([
    ...(e.builtIn
      ? [
          {
            label: 'Reset to built-in',
            icon: 'i-lucide-rotate-ccw',
            onSelect: () =>
              confirm({
                title: `Reset ${e.name} to built-in?`,
                description: `${e.id}.md goes back to the file Kleron ships. Your edits to it are lost. Its switch stays as it is.`,
                label: 'Reset',
                run: () => act(`reset ${e.name}`, () => squad.resetBuiltIn(e.id))
              })
          }
        ]
      : []),
    {
      label: 'Remove',
      icon: 'i-lucide-trash-2',
      color: 'error' as const,
      onSelect: () =>
        confirm({
          title: `Remove ${e.name}?`,
          description: e.builtIn
            ? `${e.id}.md is deleted. You can bring the shipped file back from the Squad list's ⋯ → Restore removed built-ins.`
            : `${e.id}.md is deleted, and this can't be undone.`,
          label: 'Remove',
          run: () => act(`remove ${e.name}`, () => squad.remove(e.id))
        })
    }
  ])
  return groups
})
</script>
