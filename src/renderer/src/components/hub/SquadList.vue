<template>
  <!-- The squad list (spec-familiar-squad U7, U9, R11): add a Familiar, switch
       each on and off, open its thread or domain file, change its look, reset or remove it.
       It reads the familiars folder even while the squad is off. -->
  <UCard
    variant="outline"
    :ui="{ header: 'px-4 py-3 sm:px-4', body: 'p-0 sm:p-0' }"
  >
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon
          name="i-lucide-paw-print"
          class="size-4 text-muted"
        />
        <h2 class="type-item-title flex-1 text-highlighted">Your squad</h2>
        <span
          v-if="list"
          class="type-micro text-dimmed"
          >{{ onCount }} of {{ cap }} on</span
        >
        <UButton
          label="New Familiar"
          icon="i-lucide-plus"
          size="xs"
          color="neutral"
          variant="soft"
          @click="newOpen = true"
        />
        <UDropdownMenu :items="headerMenu">
          <UButton
            icon="i-lucide-ellipsis"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Squad menu"
          />
        </UDropdownMenu>
      </div>
    </template>

    <div
      v-if="!list"
      class="flex flex-col gap-2 p-4"
    >
      <USkeleton
        v-for="n in 2"
        :key="n"
        class="h-10"
      />
    </div>
    <p
      v-else-if="!list.familiars.length && !list.broken.length"
      class="type-supporting px-4 py-3 text-muted"
    >
      No Familiars in the squad.
      {{
        list.removedBuiltIns.length
          ? 'Add one with New Familiar, or restore the built-ins from the menu.'
          : 'Add one with New Familiar.'
      }}
    </p>
    <ul
      v-else
      class="divide-y divide-default"
    >
      <li
        v-for="f in list.familiars"
        :key="f.id"
        class="flex items-center gap-3 px-4 py-2.5"
      >
        <FamiliarAvatar
          :look="squadLook(f)"
          :expression="f.on ? 'idle' : 'asleep'"
          :size="32"
          :badge="false"
          :class="!f.on && 'opacity-70'"
        />
        <div
          class="min-w-0 flex-1"
          :class="!f.on && 'opacity-70'"
        >
          <div class="flex items-center gap-2">
            <span class="text-sm font-semibold text-highlighted">{{ f.name }}</span>
            <UBadge
              v-if="f.builtIn"
              label="Built in"
              color="neutral"
              variant="soft"
              size="sm"
            />
          </div>
          <p class="type-supporting truncate text-muted">{{ f.outcome }}</p>
        </div>
        <UTooltip
          :text="atCap(f) ? DOMAIN_CAP_HINT : undefined"
          :disabled="!atCap(f)"
        >
          <USwitch
            :model-value="f.on"
            :disabled="atCap(f) || busy.has(f.id)"
            :loading="busy.has(f.id)"
            :aria-label="`${f.name} on`"
            @update:model-value="switchOn(f, $event)"
          />
        </UTooltip>
        <UDropdownMenu :items="rowMenu(f)">
          <UButton
            icon="i-lucide-ellipsis"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="`${f.name} menu`"
          />
        </UDropdownMenu>
      </li>
      <li
        v-for="b in list.broken"
        :key="b.id"
        class="flex items-center gap-3 px-4 py-2.5"
      >
        <UIcon
          name="i-lucide-file-warning"
          class="size-8 shrink-0 p-1 text-error"
        />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="font-mono text-sm text-highlighted">{{ b.id }}.md</span>
            <UBadge
              label="Won't load"
              color="error"
              variant="soft"
              size="sm"
            />
          </div>
          <p class="type-supporting truncate text-muted">{{ b.error }}</p>
        </div>
        <UDropdownMenu :items="brokenMenu(b)">
          <UButton
            icon="i-lucide-ellipsis"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="`${b.id} menu`"
          />
        </UDropdownMenu>
      </li>
    </ul>

    <SquadNewFamiliarModal v-model:open="newOpen" />

    <UModal
      v-model:open="lookOpen"
      :title="lookFor ? `Change ${lookFor.name}'s look` : 'Change look'"
      :ui="{ content: 'sm:max-w-xl' }"
    >
      <template #body>
        <FamiliarAvatarPicker
          v-if="lookFor"
          :look="squadLook(lookFor)"
          :save="saveLook"
          :name="lookFor.name"
          :tones="false"
          @saved="lookOpen = false"
        />
      </template>
    </UModal>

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
  </UCard>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { DOMAIN_CAP_HINT, type SquadList, type SquadListEntry } from '@shared/familiar/squad'
import type { FamiliarAvatar as FamiliarLook } from '@shared/familiar/types'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import FamiliarAvatarPicker from '@renderer/components/panels/familiar/avatar/FamiliarAvatarPicker.vue'
import { useOpenDomainFile } from '@renderer/composables/useFamiliarControls'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'
import SquadNewFamiliarModal from './SquadNewFamiliarModal.vue'

const squad = useSquadStatusStore()
const settings = useSettingsStore()
const settingsNavigation = useSettingsNavigationStore()
const threads = useSquadThreads()
const openDomainFile = useOpenDomainFile()

onMounted(() => {
  squad.ensureLoaded()
  void squad.refresh()
})

const list = computed(() => squad.list)
const squadOn = computed(() => !!settings.get('familiar.enabled'))
const cap = computed(() => settings.get('familiar.squad.maxDomains'))
const onCount = computed(() => list.value?.familiars.filter((f) => f.on).length ?? 0)
const atCap = (f: SquadListEntry): boolean => !f.on && onCount.value >= cap.value

/** Familiars whose switch is mid-write. */
const busy = ref(new Set<string>())

/** Run a list action, toasting what failed. */
async function act(what: string, run: () => Promise<void>): Promise<void> {
  try {
    await run()
  } catch (error) {
    notifyError({ title: `Couldn't ${what}`, error })
  }
}

async function switchOn(f: SquadListEntry, on: boolean): Promise<void> {
  busy.value = new Set(busy.value).add(f.id)
  await act(`switch ${f.name} ${on ? 'on' : 'off'}`, () => squad.setOn(f.id, on))
  const next = new Set(busy.value)
  next.delete(f.id)
  busy.value = next
}

/** The thread and the editor show behind Settings: get it out of the way. */
function leaveSettings(): void {
  settingsNavigation.close()
}

const newOpen = ref(false)

const lookOpen = ref(false)
const lookFor = ref<SquadListEntry | null>(null)
function changeLook(f: SquadListEntry): void {
  lookFor.value = f
  lookOpen.value = true
}
function saveLook(look: FamiliarLook): Promise<void> {
  const f = lookFor.value
  if (!f) return Promise.resolve()
  // The picker keeps the look's tone (R29, U20): the file keeps the animal, fur, accent and tone.
  return squad.setLook(f.id, {
    species: look.species,
    color: look.color,
    accent: look.eye,
    tone: look.tone
  })
}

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

function confirmReset(id: string, name: string): void {
  confirm({
    title: `Reset ${name} to built-in?`,
    description: `${id}.md goes back to the file Kleron ships. Your edits to it are lost. Its switch stays as it is.`,
    label: 'Reset',
    run: () => act(`reset ${name}`, () => squad.resetBuiltIn(id))
  })
}

function confirmRemove(id: string, name: string, builtIn: boolean): void {
  confirm({
    title: `Remove ${name}?`,
    description: builtIn
      ? `${id}.md is deleted. You can bring the shipped file back from the squad menu's Restore removed built-ins.`
      : `${id}.md is deleted, and this can't be undone.`,
    label: 'Remove',
    run: () => act(`remove ${name}`, () => squad.remove(id))
  })
}

function rowMenu(f: SquadListEntry): DropdownMenuItem[][] {
  return [
    [
      {
        label: 'Open thread',
        icon: 'i-lucide-message-circle',
        disabled: !squadOn.value,
        // openThread reports its own failures.
        onSelect: () => {
          leaveSettings()
          void threads.openThread(f.id)
        }
      },
      {
        label: 'Edit domain file',
        icon: 'i-lucide-file-pen',
        onSelect: () => {
          leaveSettings()
          void act(`open ${f.name}'s domain file`, () => openDomainFile(f.id))
        }
      },
      { label: 'Change look', icon: 'i-lucide-palette', onSelect: () => changeLook(f) }
    ],
    [
      ...(f.builtIn
        ? [
            {
              label: 'Reset to built-in',
              icon: 'i-lucide-rotate-ccw',
              onSelect: () => confirmReset(f.id, f.name)
            }
          ]
        : []),
      {
        label: 'Remove',
        icon: 'i-lucide-trash-2',
        color: 'error' as const,
        onSelect: () => confirmRemove(f.id, f.name, f.builtIn)
      }
    ]
  ]
}

function brokenMenu(b: SquadList['broken'][number]): DropdownMenuItem[][] {
  return [
    [
      {
        label: 'Edit domain file',
        icon: 'i-lucide-file-pen',
        onSelect: () => {
          leaveSettings()
          void act(`open ${b.id}.md`, () => openDomainFile(b.id))
        }
      }
    ],
    [
      ...(b.builtIn
        ? [
            {
              label: 'Reset to built-in',
              icon: 'i-lucide-rotate-ccw',
              onSelect: () => confirmReset(b.id, `${b.id}.md`)
            }
          ]
        : []),
      {
        label: 'Remove',
        icon: 'i-lucide-trash-2',
        color: 'error' as const,
        onSelect: () => confirmRemove(b.id, `${b.id}.md`, b.builtIn)
      }
    ]
  ]
}

const headerMenu = computed((): DropdownMenuItem[] => {
  const removed = list.value?.removedBuiltIns ?? []
  return [
    { label: 'New Familiar…', icon: 'i-lucide-plus', onSelect: () => (newOpen.value = true) },
    {
      label: 'Restore removed built-ins',
      icon: 'i-lucide-rotate-ccw',
      disabled: !removed.length,
      onSelect: () => void act('restore the built-in Familiars', () => squad.restoreBuiltIns())
    }
  ]
})
</script>
