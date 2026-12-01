<template>
  <!-- The Squad tab (spec-settings-squad). The Discord chat app is one row that drills into
       its own page (SQ6) through the shared shell. -->
  <SettingsDrill
    v-model="openId"
    section="squad"
    :item-label="openId === 'discord' ? 'Discord' : undefined"
    fallback-label="Discord"
    :filter="filter"
  >
    <template #list="{ glowId, open }">
      <div class="space-y-8">
        <div
          v-show="!filter"
          class="flex flex-col gap-3"
        >
          <UAlert
            v-if="!squadOn"
            color="neutral"
            variant="subtle"
            icon="i-lucide-power"
            title="Familiars are off"
            description="Your picks below are kept. Activate Familiars to start the squad."
            :actions="[
              {
                label: 'Activate Familiars',
                icon: 'i-lucide-play',
                color: 'primary',
                variant: 'soft',
                onClick: () => (activateOpen = true)
              }
            ]"
          />
          <SquadList />
          <SquadActivateModal v-model:open="activateOpen" />
        </div>

        <div
          v-show="anyVis(...CAP_KEYS)"
          class="space-y-2"
        >
          <div class="mb-4">
            <p class="type-section-label text-muted">Caps</p>
            <p class="type-supporting text-muted">
              Each is a default, not a ceiling. Raise any of them at your own risk: it's your call
              on your attention, quota and machine.
            </p>
          </div>
          <UFormField
            v-for="key in CAP_KEYS"
            v-show="vis(key)"
            :key="key"
            :label="label(key)"
            :description="META[key].description"
          >
            <UInputNumber
              :model-value="settingsStore.get(key)"
              :min="META[key].min"
              :max="META[key].max"
              :step="META[key].step"
              :format-options="FORMATS[key]"
              class="w-40"
              @update:model-value="setNumber(key, $event)"
            />
          </UFormField>
        </div>

        <div
          v-show="anyVis(...PING_KEYS)"
          class="space-y-2"
        >
          <div class="mb-4">
            <p class="type-section-label text-muted">Pings</p>
            <p class="type-supporting text-muted">
              What the squad tells you about while you're away from Kleron: on your phone through
              Settings → Notifications → Phone, and in the chat app below. Nothing pings while
              you're looking at Kleron.
            </p>
          </div>
          <UFormField
            v-for="key in PING_KEYS"
            v-show="vis(key)"
            :key="key"
            :label="label(key)"
            :description="descriptionOf(key)"
          >
            <USwitch
              :model-value="!!settingsStore.get(key)"
              @update:model-value="setBool(key, $event)"
            />
          </UFormField>
        </div>

        <InventoryList
          v-show="chatAppShown"
          title="Chat app"
          :groups="chatAppGroups"
          :columns="chatAppColumns"
          drill
          :glow="glowId"
          :filterable="false"
          :empty="{ icon: 'i-lucide-message-circle', title: 'No chat apps' }"
          @open="(r) => openChatApp(r, open)"
        >
          <template #glyph-cell="{ row }">
            <UIcon
              name="simple-icons:discord"
              class="size-5 block"
              :class="row.original.status.dot === 'off' ? 'text-dimmed' : 'text-muted'"
            />
          </template>

          <template #name-cell="{ row }">
            <div class="min-w-0">
              <p class="type-item-title truncate">{{ row.original.name }}</p>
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
                  class="text-xs text-muted truncate max-w-64"
                >
                  {{ row.original.status.detail }}
                </p>
              </div>
            </div>
          </template>
        </InventoryList>

        <SquadMemoryList v-show="!filter" />
      </div>
    </template>

    <template #crumb>
      <span class="flex items-center gap-2 min-w-0">
        <UIcon
          name="simple-icons:discord"
          class="size-5 shrink-0 text-muted"
        />
        <span class="truncate">Discord</span>
      </span>
    </template>

    <template #detail>
      <SquadChatApp :connector="connector" />
    </template>
  </SettingsDrill>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { SETTINGS_METADATA } from '@shared/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { itemEntries, itemsMatching, settingRowId } from '@renderer/composables/useSettingsItems'
import { searchEntry } from '@renderer/composables/useSettingsSearch'
import {
  connectorStatus,
  useFamiliarConnector,
  type ConnectorStatusView
} from '@renderer/composables/useFamiliarConnector'
import type { InventoryGroup } from '@renderer/composables/useInventoryList'
import { useSettingsStore } from '@renderer/stores/settings'
import SquadActivateModal from '../hub/SquadActivateModal.vue'
import SquadList from '../hub/SquadList.vue'
import SettingsDrill from './SettingsDrill.vue'
import InventoryList from './InventoryList.vue'
import StatusDot from './StatusDot.vue'
import SquadChatApp from './SquadChatApp.vue'
import SquadMemoryList from './SquadMemoryList.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)
const settingsStore = useSettingsStore()

/** Every `familiar.squad.*` setting (spec-familiar-squad §5, R7), in the order they matter. */
const CAP_KEYS = [
  'familiar.squad.maxDomains',
  'familiar.squad.maxConcurrent',
  'familiar.squad.allowanceUsdPerWeek',
  'familiar.squad.quotaReserve',
  'familiar.squad.maxTries',
  'familiar.squad.routingConfidence',
  'familiar.squad.threadTokenBudget'
] as const
type CapKey = (typeof CAP_KEYS)[number]

const META = Object.fromEntries(
  CAP_KEYS.map((key) => {
    const m = SETTINGS_METADATA.find((s) => s.key === key)
    return [key, { description: m?.description, min: m?.min, max: m?.max, step: m?.step }]
  })
) as Record<CapKey, { description?: string; min?: number; max?: number; step?: number }>

const PERCENT: Intl.NumberFormatOptions = { style: 'percent', maximumFractionDigits: 0 }
const FORMATS: Partial<Record<CapKey, Intl.NumberFormatOptions>> = {
  'familiar.squad.allowanceUsdPerWeek': {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2
  },
  'familiar.squad.quotaReserve': PERCENT,
  'familiar.squad.routingConfidence': PERCENT
}

/** The squad's event set (WS37-25, spec-familiar-squad §8, U32): ntfy and the chat app. */
const PING_KEYS = [
  'familiar.notify.needsYou',
  'familiar.notify.brief',
  'familiar.notify.done',
  'familiar.notify.stuck'
] as const
type PingKey = (typeof PING_KEYS)[number]

const descriptionOf = (key: PingKey): string | undefined =>
  SETTINGS_METADATA.find((s) => s.key === key)?.description

async function setBool(key: PingKey, value: boolean): Promise<void> {
  await settingsStore.set(key, value)
}

const squadOn = computed(() => !!settingsStore.get('familiar.enabled'))
const activateOpen = ref(false)

// ── The chat app (SQ6, SQ9) ─────────────────────────────────────────────────

/** The page drilled into; null shows the list. Only `discord` exists for now. */
const openId = ref<string | null>(null)
watch(openId, (id) => {
  if (id != null && id !== 'discord') openId.value = null
})

const connector = useFamiliarConnector()

interface ChatAppRow {
  id: string
  name: string
  status: ConnectorStatusView
  /** In search: the matched entries on this row's page (RS14's pattern). */
  notes: string[]
}

const DISCORD_ENTRIES = itemEntries('squad', 'discord')

function notesFor(entries: string[]): string[] {
  const filter = props.filter
  if (!filter) return []
  const matched = entries.filter((id) => filter.has(id))
  // A section-wide match hits every field: notes then say nothing, so leave them off.
  if (matched.length === entries.length) return []
  return matched.map((id) => searchEntry(id)?.label ?? id)
}

const chatAppShown = computed(
  () => !props.filter || !!itemsMatching(props.filter, 'squad')?.has('discord')
)

const chatAppGroups = computed<InventoryGroup<ChatAppRow>[]>(() => [
  {
    id: 'chat-apps',
    items: [
      {
        id: 'discord',
        name: 'Discord',
        status: connectorStatus(
          connector.chat.value,
          !!settingsStore.get('familiar.connector.enabled'),
          squadOn.value
        ),
        notes: notesFor(DISCORD_ENTRIES)
      }
    ]
  }
])

const chatAppColumns: TableColumn<ChatAppRow>[] = [
  { id: 'glyph', meta: { class: { td: 'w-10 pr-0' } } },
  { id: 'name' },
  { id: 'status' }
]

/** In search, the page opens at the first matched field. */
async function openChatApp(row: ChatAppRow, open: (id: string) => Promise<void>): Promise<void> {
  const filter = props.filter
  const matched = filter ? DISCORD_ENTRIES.find((id) => filter.has(id)) : undefined
  await open(row.id)
  if (matched) {
    document
      .getElementById(settingRowId(matched))
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
}

async function setNumber(key: CapKey, value: number | null | undefined): Promise<void> {
  if (typeof value !== 'number' || Number.isNaN(value)) return
  await settingsStore.set(key, value)
}
</script>
