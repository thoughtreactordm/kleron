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
      <div class="space-y-10">
        <!-- Familiars: the master switch. On goes through Meet your squad (U10, U12). -->
        <section
          v-show="vis('familiar.enabled')"
          class="space-y-3"
        >
          <p class="type-section-label">Familiars</p>
          <UFormField
            :id="settingRowId('familiar.enabled')"
            :label="label('familiar.enabled')"
            :description="desc('familiar.enabled')"
          >
            <template #hint>
              <SettingTierBadge setting-key="familiar.enabled" />
            </template>
            <USwitch v-model="squadOn" />
          </UFormField>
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
        </section>

        <!-- The roster stays live while the squad is off: you pick who starts. -->
        <div v-show="!filter">
          <SquadList />
        </div>

        <!-- Everything below follows the tab's one off rule (SQ2): disabled, still readable. -->
        <fieldset
          :disabled="!squadOn"
          class="min-w-0 space-y-10 transition-opacity"
          :class="!squadOn && 'opacity-50'"
        >
          <section
            v-show="anyVis(...CAPS.map((m) => m.key))"
            class="space-y-2"
          >
            <div class="mb-4">
              <p class="type-section-label">Caps</p>
              <p class="type-supporting text-muted">
                Each is a default, not a ceiling. Raise any of them at your own risk: it's your call
                on your attention, quota and machine.
              </p>
            </div>
            <UFormField
              v-for="m in CAPS"
              v-show="vis(m.key)"
              :id="settingRowId(m.key)"
              :key="m.key"
              :label="label(m.key)"
              :description="desc(m.key)"
            >
              <UInputNumber
                :model-value="settingsStore.get(m.key) as number"
                v-bind="settingBounds(m.key)"
                :format-options="formatOf(m.key, m.max)"
                class="w-40"
                @update:model-value="setNumber(m.key, $event)"
              />
            </UFormField>
          </section>

          <section
            v-show="anyVis(...PINGS.map((m) => m.key))"
            class="space-y-2"
          >
            <div class="mb-4">
              <p class="type-section-label">Pings</p>
              <p class="type-supporting text-muted">
                What the squad tells you about while you're away from Kleron: on your phone through
                Settings → Notifications → Phone, and in the chat app below. Nothing pings while
                you're looking at Kleron.
              </p>
            </div>
            <UFormField
              v-for="m in PINGS"
              v-show="vis(m.key)"
              :id="settingRowId(m.key)"
              :key="m.key"
              :label="label(m.key)"
              :description="desc(m.key)"
            >
              <USwitch
                :model-value="!!settingsStore.get(m.key)"
                @update:model-value="setBool(m.key, $event)"
              />
            </UFormField>
          </section>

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

          <SquadAppSettings :filter="filter" />
        </fieldset>
      </div>
      <SquadActivateModal v-model:open="activateOpen" />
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
      <fieldset
        :disabled="!squadOn"
        class="min-w-0 transition-opacity"
        :class="!squadOn && 'opacity-50'"
      >
        <SquadChatApp :connector="connector" />
      </fieldset>
    </template>
  </SettingsDrill>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { SETTINGS_METADATA, type SettingsSchema } from '@shared/settings'
import {
  settingBounds,
  settingNumberValue,
  useSettingsFields
} from '@renderer/composables/useSettingsFields'
import { ALLOWANCE_FORMAT, ALLOWANCE_KEY } from '@renderer/composables/useSquadAllowance'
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
import SquadAppSettings from './SquadAppSettings.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)
const settingsStore = useSettingsStore()

// Caps and pings come straight from the metadata `squad` group (SQ7), in its order.
const SQUAD_KEYS = SETTINGS_METADATA.filter((m) => m.group === 'squad' && !m.hidden)
const CAPS = SQUAD_KEYS.filter((m) => m.key.startsWith('familiar.squad.'))
const PINGS = SQUAD_KEYS.filter((m) => m.key.startsWith('familiar.notify.'))

const PERCENT: Intl.NumberFormatOptions = { style: 'percent', maximumFractionDigits: 0 }

/** Money is the allowance; a 0–1 fraction reads as a percentage. */
function formatOf(key: string, max?: number): Intl.NumberFormatOptions | undefined {
  if (key === ALLOWANCE_KEY) return ALLOWANCE_FORMAT
  return max === 1 ? PERCENT : undefined
}

async function setBool(key: keyof SettingsSchema, value: boolean): Promise<void> {
  await settingsStore.set(key, value)
}

/** A cleared input goes back to the default instead of being dropped (SQ7). */
async function setNumber(
  key: keyof SettingsSchema,
  value: number | null | undefined
): Promise<void> {
  await settingsStore.set(key, settingNumberValue(key, value))
}

/** The master switch: on opens Meet your squad, the one activate modal on the tab (SQ1). */
const activateOpen = ref(false)
const squadOn = computed({
  get: () => !!settingsStore.get('familiar.enabled'),
  set: (on: boolean) => {
    if (on) activateOpen.value = true
    // The store reports a failed write itself.
    else void settingsStore.set('familiar.enabled', false)
  }
})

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
</script>
