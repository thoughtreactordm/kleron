<template>
  <!-- Every schedule source in one place (spec-familiar-p3 P5, §4.3) -->
  <section
    v-if="familiar.schedules.length"
    id="familiar-schedules"
    class="space-y-2"
  >
    <p class="type-section-label text-muted">Schedules</p>

    <UTable
      :data="familiar.schedules"
      :columns="columns"
      :get-row-id="(row: FamiliarSchedule) => row.sourceId"
      :ui="{
        root: 'rounded-lg ring ring-default',
        base: 'min-w-full table-fixed',
        th: 'py-1.5 px-2',
        td: 'py-1.5 px-2'
      }"
      class="text-sm"
    >
      <template #next-cell="{ row }">
        <span
          class="tabular-nums"
          :class="isLive(row.original) ? 'text-default' : 'text-dimmed line-through'"
        >
          {{ row.original.nextAt ? describeSlot(row.original.nextAt) : '—' }}
        </span>
      </template>

      <template #what-cell="{ row }">
        <div class="flex min-w-0 items-center gap-1.5">
          <UBadge
            :label="SCHEDULE_KIND_META[row.original.kind].label"
            :icon="SCHEDULE_KIND_META[row.original.kind].icon"
            color="neutral"
            variant="subtle"
            size="sm"
            class="shrink-0"
          />
          <span class="truncate text-default">{{ row.original.label }}</span>
          <UBadge
            v-if="row.original.paused"
            label="Paused"
            color="warning"
            variant="outline"
            size="sm"
            class="shrink-0"
          />
          <UTooltip
            v-else-if="!row.original.active"
            :text="offReason(row.original)"
          >
            <UBadge
              label="Off"
              color="neutral"
              variant="outline"
              size="sm"
              class="shrink-0"
            />
          </UTooltip>
        </div>
        <p class="truncate type-supporting text-muted">{{ ownerLine(row.original) }}</p>
      </template>

      <template #last-cell="{ row }">
        <UButton
          v-if="lastRequest(row.original)"
          :label="row.original.lastFiredAt ? timeAgo(row.original.lastFiredAt) : 'Request'"
          color="neutral"
          variant="link"
          size="xs"
          class="p-0"
          :aria-label="`Open the request ${row.original.label} opened`"
          @click="familiar.showRequest(lastRequest(row.original)!)"
        />
        <span
          v-else
          class="text-muted"
          >{{ row.original.lastFiredAt ? timeAgo(row.original.lastFiredAt) : '—' }}</span
        >
      </template>

      <template #actions-cell="{ row }">
        <div class="flex items-center justify-end gap-0.5">
          <UTooltip :text="row.original.paused ? 'Resume' : 'Pause'">
            <UButton
              :icon="row.original.paused ? 'i-lucide-play' : 'i-lucide-pause'"
              color="neutral"
              variant="ghost"
              size="xs"
              :loading="actions.isBusy(scheduleKey(row.original))"
              :aria-label="`${row.original.paused ? 'Resume' : 'Pause'} ${row.original.label}`"
              @click="
                row.original.paused
                  ? actions.resumeSchedule(row.original)
                  : actions.pauseSchedule(row.original)
              "
            />
          </UTooltip>

          <!-- A deferred request's Edit: its start time -->
          <UPopover
            v-if="row.original.kind === 'deferred'"
            :open="moving === row.original.sourceId"
            @update:open="(open) => toggleMove(row.original, open)"
          >
            <UTooltip text="Move">
              <UButton
                icon="i-lucide-calendar-clock"
                color="neutral"
                variant="ghost"
                size="xs"
                :aria-label="`Move ${row.original.label}`"
              />
            </UTooltip>
            <template #content>
              <form
                class="flex items-end gap-2 p-3"
                @submit.prevent="saveMove(row.original)"
              >
                <UFormField
                  label="Starts"
                  size="sm"
                >
                  <UInput
                    v-model="moveAt"
                    type="datetime-local"
                    size="sm"
                  />
                </UFormField>
                <UButton
                  type="submit"
                  label="Move"
                  size="sm"
                  :disabled="!moveAt"
                  :loading="actions.isBusy(scheduleKey(row.original))"
                />
              </form>
            </template>
          </UPopover>

          <UDropdownMenu
            :items="menu(row.original)"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-lucide-ellipsis"
              color="neutral"
              variant="ghost"
              size="xs"
              :aria-label="`More for ${row.original.label}`"
            />
          </UDropdownMenu>
        </div>
      </template>
    </UTable>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { FamiliarSchedule } from '@shared/familiar/types'
import { describeSlot } from '@shared/familiar/wallClock'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { scheduleKey, useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { openSettingsAt } from '@renderer/composables/usePanelCommands'
import { timeAgo } from '@renderer/utils/timeAgo'
import { SCHEDULE_KIND_META } from './familiarFormat'
import { useFamiliarLabels } from './useFamiliarLabels'

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const { accessName } = useFamiliarLabels()

const columns: TableColumn<FamiliarSchedule>[] = [
  { id: 'next', header: 'Next', meta: { class: { th: 'w-28', td: 'w-28' } } },
  { id: 'what', header: 'Schedule' },
  { id: 'last', header: 'Last', meta: { class: { th: 'w-20', td: 'w-20' } } },
  { id: 'actions', header: '', meta: { class: { th: 'w-24', td: 'w-24' } } }
]

/** The settings anchor each host source is set up under. */
const HOST_ANCHOR: Partial<Record<FamiliarSchedule['kind'], string>> = {
  brief: 'familiar-brief',
  catalog: 'familiar-catalog-refresh'
}

const isLive = (row: FamiliarSchedule): boolean => row.active && !row.paused

function directiveOf(row: FamiliarSchedule): { accessId: string; name: string } | null {
  if (row.owner.kind !== 'directive') return null
  const { accessId, directiveId } = row.owner
  const directive = familiar.directives.find((d) => d.id === directiveId)
  return { accessId, name: directive?.name ?? 'A removed directive' }
}

function ownerLine(row: FamiliarSchedule): string {
  const directive = directiveOf(row)
  return directive ? `${directive.name} · ${accessName(directive.accessId)}` : 'Settings → Familiar'
}

function offReason(row: FamiliarSchedule): string {
  if (row.owner.kind === 'host') return 'Switched off in Settings → Familiar'
  if (row.kind === 'deferred') return 'Started or cancelled'
  return 'The job, its directive or its project access is off or paused'
}

/** The request to open from Last: the newest one a fire opened, or a deferred request's own card. */
function lastRequest(row: FamiliarSchedule): string | null {
  return row.lastRequestId ?? (row.owner.kind === 'directive' ? row.owner.requestId : null) ?? null
}

/** Edit: a directive's Schedule (or Upkeep) step, or the host source's settings. */
function edit(row: FamiliarSchedule): void {
  const { owner } = row
  if (owner.kind === 'host') {
    openSettingsAt({ section: 'familiar', anchor: HOST_ANCHOR[row.kind] })
    return
  }
  const directive = familiar.directives.find((d) => d.id === owner.directiveId) ?? null
  familiar.editDirective(owner.accessId, directive, row.kind === 'upkeep' ? 'upkeep' : 'schedule')
}

function menu(row: FamiliarSchedule): DropdownMenuItem[][] {
  const items: DropdownMenuItem[][] = [
    [
      {
        label: 'Run now',
        icon: 'i-lucide-circle-play',
        onSelect: () => actions.runScheduleNow(row)
      },
      ...(row.kind === 'deferred'
        ? []
        : [
            {
              label: row.owner.kind === 'host' ? 'Open settings' : 'Edit',
              icon: row.owner.kind === 'host' ? 'i-lucide-settings' : 'i-lucide-pencil',
              onSelect: () => edit(row)
            }
          ])
    ]
  ]
  if (row.kind === 'request' || row.kind === 'deferred') {
    items.push([
      {
        label: row.kind === 'deferred' ? 'Cancel' : 'Delete',
        icon: 'i-lucide-trash-2',
        color: 'error',
        onSelect: () => actions.deleteSchedule(row)
      }
    ])
  }
  return items
}

// ── Move a deferred request ──────────────────────────────────────────────────

/** The row whose Move popover is open. */
const moving = ref<string | null>(null)
/** The popover's `datetime-local` value, on this machine's clock. */
const moveAt = ref('')

/** `YYYY-MM-DDTHH:MM` on this machine's clock, as `datetime-local` reads it. */
function localInput(at: number): string {
  const d = new Date(at)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function toggleMove(row: FamiliarSchedule, open: boolean): void {
  moving.value = open ? row.sourceId : null
  if (open) moveAt.value = row.nextAt ? localInput(row.nextAt) : ''
}

async function saveMove(row: FamiliarSchedule): Promise<void> {
  const at = new Date(moveAt.value).getTime()
  if (Number.isNaN(at)) return
  if (await actions.moveSchedule(row, at)) moving.value = null
}
</script>
