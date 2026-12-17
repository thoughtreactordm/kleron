<template>
  <!-- The Squad tab (spec-settings-squad). Each Familiar (SQ4) and the Discord chat app
       (SQ6) is a row that drills into its own page through the shared shell. -->
  <SettingsDrill
    v-model="openId"
    section="squad"
    :item-label="itemLabel"
    fallback-label="Familiar"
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
        <SquadList
          :filter="filter"
          :glow="glowId"
          @open="(id) => openAt(id, FAMILIAR_PAGE_FIELDS, open)"
        />

        <!-- Everything below follows the tab's one off rule (SQ2): disabled, still readable. -->
        <fieldset
          :disabled="!squadOn"
          class="min-w-0 space-y-10 transition-opacity"
          :class="!squadOn && 'opacity-50'"
        >
          <section
            v-show="
              anyVis(
                'familiar.squad.defaultAgent',
                'familiar.squad.defaultEffort',
                'familiar.squad.smartRouting'
              )
            "
            class="space-y-4"
          >
            <div class="mb-4">
              <p class="type-section-label">Model</p>
              <p class="type-supporting text-muted">
                Default model and reasoning effort for Familiar jobs and Hub threads. Never
                inherited from interactive chat composers.
              </p>
            </div>
            <UFormField
              v-show="vis('familiar.squad.defaultAgent')"
              :id="settingRowId('familiar.squad.defaultAgent')"
              :label="label('familiar.squad.defaultAgent')"
              :description="desc('familiar.squad.defaultAgent')"
            >
              <AgentSelector
                :selected-id="squadDefaultAgent"
                block
                variant="outline"
                class="w-64"
                @select="setSquadDefaultAgent"
              />
            </UFormField>
            <UFormField
              v-show="vis('familiar.squad.defaultEffort')"
              :id="settingRowId('familiar.squad.defaultEffort')"
              :label="label('familiar.squad.defaultEffort')"
              :description="desc('familiar.squad.defaultEffort')"
            >
              <USelect
                v-model="squadDefaultEffort"
                :items="squadDefaultEffortItems"
                :disabled="squadDefaultEffortOptions.length === 0"
                value-key="value"
                class="w-48"
              />
            </UFormField>
            <UFormField
              v-show="vis('familiar.squad.smartRouting')"
              :id="settingRowId('familiar.squad.smartRouting')"
              :label="label('familiar.squad.smartRouting')"
              :description="desc('familiar.squad.smartRouting')"
              :help="smartRoutingHelp"
            >
              <USwitch
                :model-value="!!settingsStore.get('familiar.squad.smartRouting')"
                @update:model-value="setBool('familiar.squad.smartRouting', $event)"
              />
            </UFormField>
          </section>

          <section
            v-show="anyVis('familiar.squad.queueWhilePaused', 'familiar.avatarGaze')"
            class="space-y-2"
          >
            <div class="mb-4">
              <p class="type-section-label">Behaviour</p>
            </div>
            <UFormField
              v-show="vis('familiar.squad.queueWhilePaused')"
              :id="settingRowId('familiar.squad.queueWhilePaused')"
              :label="label('familiar.squad.queueWhilePaused')"
              :description="desc('familiar.squad.queueWhilePaused')"
            >
              <USwitch
                :model-value="!!settingsStore.get('familiar.squad.queueWhilePaused')"
                @update:model-value="setBool('familiar.squad.queueWhilePaused', $event)"
              />
            </UFormField>
            <UFormField
              v-show="vis('familiar.avatarGaze')"
              :id="settingRowId('familiar.avatarGaze')"
              :label="label('familiar.avatarGaze')"
              :description="desc('familiar.avatarGaze')"
            >
              <USwitch
                :model-value="settingsStore.get('familiar.avatarGaze') !== false"
                @update:model-value="setBool('familiar.avatarGaze', $event)"
              />
            </UFormField>
          </section>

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
            @open="(r) => openAt(r.id, DISCORD_ENTRIES, open)"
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
        </fieldset>

        <UCard
          v-show="vis('squad.aboutYou')"
          variant="subtle"
          data-testid="settings-about-you-card"
        >
          <div class="flex flex-wrap items-center justify-between gap-4">
            <div class="min-w-0 flex-1 space-y-1">
              <p class="type-item-title">About you</p>
              <p class="type-supporting text-muted">
                Shared preferences every Familiar reads. Individual rules live in each Familiar's
                playbook; living docs live in its Library.
              </p>
            </div>
            <UButton
              icon="i-lucide-file-pen-line"
              label="Edit you.md"
              color="neutral"
              variant="soft"
              size="sm"
              class="shrink-0"
              :loading="openingAboutYou"
              @click="openAboutYou"
            />
          </div>
        </UCard>
      </div>
      <SquadActivateModal v-model:open="activateOpen" />
    </template>

    <template #crumb="{ id }">
      <span class="flex items-center gap-2 min-w-0">
        <UIcon
          v-if="id === 'discord'"
          name="simple-icons:discord"
          class="size-5 shrink-0 text-muted"
        />
        <FamiliarAvatar
          v-else-if="openFamiliar"
          :look="squadLook(openFamiliar)"
          expression="idle"
          :size="28"
          class="shrink-0"
        />
        <UIcon
          v-else
          name="i-lucide-file-warning"
          class="size-6 shrink-0 text-error"
        />
        <span
          class="truncate"
          :class="id !== 'discord' && !openFamiliar && 'font-mono'"
          >{{ itemLabel }}</span
        >
      </span>
    </template>

    <template #actions="{ id }">
      <SquadFamiliarMenu
        v-if="id !== 'discord'"
        :id="id"
      />
    </template>

    <template #detail="{ id }">
      <fieldset
        v-if="id === 'discord'"
        :disabled="!squadOn"
        class="min-w-0 transition-opacity"
        :class="!squadOn && 'opacity-50'"
      >
        <SquadChatApp :connector="connector" />
      </fieldset>
      <SquadFamiliarPage
        v-else
        :id="id"
      />
    </template>
  </SettingsDrill>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { brandEfforts, clampEffort } from '@shared/agents/chatBounds'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import { SETTINGS_METADATA, type SettingsSchema } from '@shared/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import {
  settingBounds,
  settingNumberValue,
  useSettingsFields
} from '@renderer/composables/useSettingsFields'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'
import { ALLOWANCE_FORMAT, ALLOWANCE_KEY } from '@renderer/composables/useSquadAllowance'
import { itemEntries, itemsMatching, settingRowId } from '@renderer/composables/useSettingsItems'
import { searchEntry } from '@renderer/composables/useSettingsSearch'
import {
  connectorStatus,
  useFamiliarConnector,
  type ConnectorStatusView
} from '@renderer/composables/useFamiliarConnector'
import type { InventoryGroup } from '@renderer/composables/useInventoryList'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useOpenSquadFile } from '@renderer/composables/useFamiliarControls'
import { FAMILIAR_PAGE_FIELDS } from '@renderer/composables/useSquadRoster'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'
import SquadActivateModal from '../hub/SquadActivateModal.vue'
import SquadList from '../hub/SquadList.vue'
import FamiliarAvatar from '../panels/familiar/avatar/FamiliarAvatar.vue'
import SettingsDrill from './SettingsDrill.vue'
import InventoryList from './InventoryList.vue'
import StatusDot from './StatusDot.vue'
import SquadChatApp from './SquadChatApp.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import SquadFamiliarMenu from './SquadFamiliarMenu.vue'
import SquadFamiliarPage from './SquadFamiliarPage.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)
const settingsStore = useSettingsStore()
const { getAgentById } = useAgentConfig()
const openSquadFile = useOpenSquadFile()
const openingAboutYou = ref(false)

async function openAboutYou(): Promise<void> {
  if (openingAboutYou.value) return
  openingAboutYou.value = true
  try {
    const file = await window.api.squadAboutYouFile()
    await openSquadFile(file)
  } catch (error) {
    notifyError({ title: "Couldn't open you.md", error })
  } finally {
    openingAboutYou.value = false
  }
}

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

const squadDefaultAgent = computed(
  () =>
    (settingsStore.get('familiar.squad.defaultAgent') as string) ||
    (settingsStore.get('chat.defaultModel') as string)
)

const smartRoutingHelp = computed(() =>
  settingsStore.get('agents.delegator.router.enabled')
    ? 'Smart Routing is currently enabled in Settings → Routing.'
    : 'Smart Routing is currently off in Settings → Routing — turn it on there for this setting to take effect.'
)

const squadDefaultEffortOptions = computed(() =>
  brandEfforts(getAgentById(squadDefaultAgent.value))
)

const squadDefaultEffortItems = computed(() => [
  { label: 'Default (provider)', value: EFFORT_DEFAULT },
  ...squadDefaultEffortOptions.value.map((level) => ({
    label: EFFORT_LABELS[level],
    value: level
  }))
])

const squadDefaultEffort = computed({
  get: () => {
    const stored = settingsStore.get('familiar.squad.defaultEffort') as ReasoningEffort | null
    if (!stored) return EFFORT_DEFAULT
    const clamped = clampEffort(stored, squadDefaultEffortOptions.value)
    return clamped ?? EFFORT_DEFAULT
  },
  set: (value: string) => {
    void settingsStore.set(
      'familiar.squad.defaultEffort',
      value === EFFORT_DEFAULT ? null : (value as ReasoningEffort)
    )
  }
})

async function setSquadDefaultAgent(agentId: string): Promise<void> {
  await settingsStore.set('familiar.squad.defaultAgent', agentId)
  const stored = settingsStore.get('familiar.squad.defaultEffort') as ReasoningEffort | null
  if (stored) {
    const allowed = brandEfforts(getAgentById(agentId))
    const clamped = clampEffort(stored, allowed)
    if (clamped !== stored) {
      await settingsStore.set('familiar.squad.defaultEffort', clamped)
    }
  }
}

// Caps and pings come straight from the metadata `squad` group (SQ7), in its order.
const SQUAD_KEYS = SETTINGS_METADATA.filter((m) => m.group === 'squad' && !m.hidden)
const CAPS = SQUAD_KEYS.filter(
  (m) => m.key.startsWith('familiar.squad.') && m.valueType === 'number'
)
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

// ── Pages: a Familiar (SQ4) or the chat app (SQ6) ───────────────────────────

const squad = useSquadStatusStore()

/** The page drilled into: `discord`, a Familiar's id or a broken file's stem; null shows the list. */
const openId = ref<string | null>(null)
const openFamiliar = computed(() => squad.list?.familiars.find((f) => f.id === openId.value))

const itemLabel = computed(() => {
  const id = openId.value
  if (id === 'discord') return 'Discord'
  if (openFamiliar.value) return openFamiliar.value.name
  return id ? `${id}.md` : undefined
})

// A deep link can land before the list loads; once it has, an id it doesn't hold (or a
// Familiar just removed from its page) goes back to the list.
watch([openId, () => squad.list], ([id, list]) => {
  if (id == null || id === 'discord' || !list) return
  if (!list.familiars.some((f) => f.id === id) && !list.broken.some((b) => b.id === id)) {
    openId.value = null
  }
})

/** In search, a page opens at its first matched field (RS14). */
async function openAt(
  id: string,
  entries: readonly string[],
  open: (id: string) => Promise<void>
): Promise<void> {
  const filter = props.filter
  const matched = filter ? entries.find((e) => filter.has(e)) : undefined
  await open(id)
  if (matched) {
    document
      .getElementById(settingRowId(matched))
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
}

// ── The chat app (SQ6, SQ9) ─────────────────────────────────────────────────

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
</script>
