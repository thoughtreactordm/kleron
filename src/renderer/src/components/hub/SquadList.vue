<template>
  <!-- The squad roster (spec-settings-squad SQ3, spec-familiar-squad U7, U9, R11): every
       domain file as a drill row, Built in then Yours, with what each is doing and its
       on/off switch. A row opens the Familiar's page (or a broken file's). It reads the
       familiars folder even while the squad is off, so you can pick who starts. -->
  <div v-if="!filter || rows.length">
    <InventoryList
      title="Squad"
      :description="
        list ? `${onCount} of ${cap} switched on. Each Familiar owns one domain.` : undefined
      "
      :groups="groups"
      :columns="columns"
      drill
      :glow="glow"
      :filterable="false"
      :loading="!list && !squad.listError"
      :error="
        squad.listError ? { title: `Couldn't read the squad`, description: squad.listError } : null
      "
      :empty="{
        icon: 'i-lucide-paw-print',
        title: 'No Familiars in the squad',
        description: list?.removedBuiltIns.length
          ? 'Add one with New Familiar, or restore the built-ins from the ⋯ menu.'
          : 'Add one with New Familiar.'
      }"
      @open="(r) => emit('open', r.id)"
      @refresh="retry"
    >
      <template #toolbar>
        <UButton
          icon="i-lucide-plus"
          label="New Familiar"
          size="sm"
          variant="subtle"
          @click="newOpen = true"
        />
        <UDropdownMenu :items="headerMenu">
          <UButton
            icon="i-lucide-ellipsis"
            size="sm"
            color="neutral"
            variant="ghost"
            aria-label="Squad menu"
          />
        </UDropdownMenu>
      </template>

      <template #avatar-cell="{ row }">
        <FamiliarAvatar
          v-if="row.original.familiar"
          :look="squadLook(row.original.familiar)"
          :expression="faceOf(row.original)"
          :size="28"
          :class="row.original.status.dot === 'off' && 'opacity-60'"
        />
        <UIcon
          v-else
          name="i-lucide-file-warning"
          class="size-7 p-0.5 text-error block"
        />
      </template>

      <template #name-cell="{ row }">
        <div class="min-w-0">
          <p
            class="type-item-title truncate"
            :class="!row.original.familiar && 'font-mono'"
          >
            {{ row.original.name }}
          </p>
          <p class="text-xs text-muted truncate max-w-md">{{ row.original.line }}</p>
          <p
            v-if="row.original.notes.length"
            class="text-xs text-highlighted truncate max-w-sm"
          >
            {{ row.original.notes.join(' · ') }}
          </p>
        </div>
      </template>

      <!-- Justify the block right, not just its text, so the detail sits under the status. -->
      <template #status-cell="{ row }">
        <div class="flex justify-end">
          <div class="min-w-0 text-right">
            <div class="flex items-center justify-end gap-2">
              <StatusDot
                :status="row.original.status.dot"
                :label="row.original.status.text"
              />
              <span class="text-sm whitespace-nowrap">{{ row.original.status.text }}</span>
            </div>
            <p
              v-if="row.original.status.detail"
              class="text-xs text-muted truncate max-w-48"
            >
              {{ row.original.status.detail }}
            </p>
          </div>
        </div>
      </template>

      <template #switch-cell="{ row }">
        <UTooltip
          v-if="row.original.familiar"
          :text="atCap(row.original.familiar) ? DOMAIN_CAP_HINT : undefined"
          :disabled="!atCap(row.original.familiar)"
        >
          <USwitch
            :model-value="row.original.familiar.on"
            :disabled="atCap(row.original.familiar) || busy.has(row.original.id)"
            :loading="busy.has(row.original.id)"
            :aria-label="`${row.original.name} on`"
            @update:model-value="switchOn(row.original.familiar, $event)"
          />
        </UTooltip>
      </template>
    </InventoryList>

    <SquadNewFamiliarModal v-model:open="newOpen" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import { DOMAIN_CAP_HINT, type SquadListEntry } from '@shared/familiar/squad'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import InventoryList from '@renderer/components/settings/InventoryList.vue'
import StatusDot from '@renderer/components/settings/StatusDot.vue'
import type { InventoryGroup } from '@renderer/composables/useInventoryList'
import { itemsMatching } from '@renderer/composables/useSettingsItems'
import { searchEntry } from '@renderer/composables/useSettingsSearch'
import { squadExpression, squadLook } from '@renderer/composables/useSquadCard'
import {
  FAMILIAR_PAGE_FIELDS,
  squadRunStatus,
  useSquadRoster,
  type SquadRunStatus
} from '@renderer/composables/useSquadRoster'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import SquadNewFamiliarModal from './SquadNewFamiliarModal.vue'

const props = withDefaults(
  defineProps<{
    /** The Settings search filter (RS14): a match on a page's field notes every row. */
    filter?: Set<string> | null
    /** The row a Familiar's page just came back to (SettingsDrill). */
    glow?: string | null
  }>(),
  { filter: null, glow: null }
)
const emit = defineEmits<{ open: [id: string] }>()

const squad = useSquadStatusStore()
const { list, squadOn, cap, onCount, atCap, busy, switchOn, act } = useSquadRoster()

onMounted(() => {
  squad.ensureLoaded()
  void squad.refresh()
})

function retry(): void {
  // refresh() keeps its failure on listError, which the list shows.
  void squad.refresh()
}

interface RosterRow {
  id: string
  name: string
  /** The outcome, or why a file won't load. */
  line: string
  /** In search: the matched fields on this row's page. */
  notes: string[]
  status: SquadRunStatus
  builtIn: boolean
  familiar?: SquadListEntry
}

const matchedFields = computed(() =>
  props.filter ? FAMILIAR_PAGE_FIELDS.filter((id) => props.filter!.has(id)) : []
)

const rows = computed<RosterRow[]>(() => {
  const l = list.value
  if (!l) return []
  const filter = props.filter
  // A name match lists that Familiar; a match on a page field lists them all.
  const named = itemsMatching(filter, 'squad')
  const all = !filter || matchedFields.value.length > 0
  // A section-wide match hits every field: notes then say nothing, so leave them off.
  const notes =
    matchedFields.value.length < FAMILIAR_PAGE_FIELDS.length
      ? matchedFields.value.map((id) => searchEntry(id)?.label ?? id)
      : []
  const familiars = l.familiars.map(
    (f): RosterRow => ({
      id: f.id,
      name: f.name,
      line: f.outcome,
      notes,
      status: squadRunStatus(f, squad.statusFor(f.id), squadOn.value),
      builtIn: f.builtIn,
      familiar: f
    })
  )
  const broken = l.broken.map(
    (b): RosterRow => ({
      id: b.id,
      name: `${b.id}.md`,
      line: b.error,
      notes: [],
      status: { dot: 'failed', text: "Won't load" },
      builtIn: b.builtIn
    })
  )
  // A broken file has no page fields, so only its name finds it.
  return [
    ...familiars.filter((r) => all || named?.has(r.id)),
    ...broken.filter((r) => !filter || named?.has(r.id))
  ]
})

const groups = computed<InventoryGroup<RosterRow>[]>(() =>
  [
    { id: 'built-in', label: 'Built in', items: rows.value.filter((r) => r.builtIn) },
    { id: 'yours', label: 'Yours', items: rows.value.filter((r) => !r.builtIn) }
  ].filter((g) => g.items.length)
)

const columns: TableColumn<RosterRow>[] = [
  { id: 'avatar', meta: { class: { td: 'w-12 pr-0' } } },
  { id: 'name' },
  { id: 'status' },
  { id: 'switch', meta: { class: { td: 'w-14 pl-0' } } }
]

function faceOf(r: RosterRow): FamiliarExpression {
  if (r.status.dot === 'off') return 'asleep'
  return squadExpression(squad.statusFor(r.id)?.state ?? 'idle')
}

const newOpen = ref(false)

const headerMenu = computed((): DropdownMenuItem[] => [
  {
    label: 'Restore removed built-ins',
    icon: 'i-lucide-rotate-ccw',
    disabled: !list.value?.removedBuiltIns.length,
    onSelect: () => void act('restore the built-in Familiars', () => squad.restoreBuiltIns())
  }
])
</script>
