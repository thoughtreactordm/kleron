<template>
  <!-- Providers (spec-settings-providers PR1–PR6): settings for every agent, the "Agents
       and models" list, then Key storage. A brand opens in place through the drill shell. -->
  <SettingsDrill
    v-model="openId"
    section="providers"
    crumb-label="Agents & providers"
    :item-label="openDef?.name"
    fallback-label="Provider"
    :filter="filter"
  >
    <template #list="{ glowId, open }">
      <UAlert
        v-if="secretsStatus && !secretsStatus.encryptionAvailable"
        class="mb-6"
        color="warning"
        variant="subtle"
        icon="i-lucide-shield-alert"
        :title="
          secretsStatus.plaintextFallbackAllowed
            ? 'OS keyring unavailable — keys will be stored in plaintext'
            : 'OS keyring unavailable — keys cannot be saved'
        "
        :description="
          secretsStatus.plaintextFallbackAllowed
            ? 'No Secret Service keyring is reachable (GNOME Keyring, KWallet, KeePassXC). Keys are prefixed and written to settings.json, and are encrypted automatically on the next launch once a keyring is running. Turn off plaintext fallback below to refuse saving.'
            : 'Turn on plaintext fallback below, or run a Secret Service keyring (GNOME Keyring, KWallet, KeePassXC) so keys can be encrypted at rest.'
        "
      />

      <div v-show="anyVis('agents.planFlow.enabled', 'agents.showBackgroundTasks')">
        <UFormField
          v-show="vis('agents.planFlow.enabled')"
          :id="settingRowId('agents.planFlow.enabled')"
          :label="label('agents.planFlow.enabled')"
          :description="desc('agents.planFlow.enabled')"
        >
          <template #hint>
            <SettingTierBadge setting-key="agents.planFlow.enabled" />
          </template>
          <USwitch v-model="planFlowEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('agents.showBackgroundTasks')"
          :id="settingRowId('agents.showBackgroundTasks')"
          :label="label('agents.showBackgroundTasks')"
          :description="desc('agents.showBackgroundTasks')"
        >
          <USwitch v-model="showBackgroundTasks" />
        </UFormField>
      </div>

      <InventoryList
        v-show="rowCount"
        class="mt-8"
        title="Agents and models"
        :groups="groups"
        :columns="columns"
        drill
        :drill-icon="(r) => (r.def.linksTo ? 'i-lucide-arrow-up-right' : 'i-lucide-chevron-right')"
        :glow="glowId"
        :filterable="false"
        :empty="{ icon: 'i-lucide-bot', title: 'No providers' }"
        @open="(r) => openRow(r, open)"
      >
        <template #glyph-cell="{ row }">
          <UIcon
            :name="agentBrandIcon(row.original.id) ?? 'i-lucide-bot'"
            class="size-5 block"
            :class="row.original.status.dot === 'off' ? 'text-dimmed' : 'text-muted'"
          />
        </template>

        <template #name-cell="{ row }">
          <div class="min-w-0">
            <p class="type-item-title truncate">{{ row.original.def.name }}</p>
            <p class="text-xs text-muted truncate">{{ row.original.def.access }}</p>
            <p
              v-if="row.original.notes.length"
              class="text-xs text-highlighted truncate max-w-sm"
            >
              {{ row.original.notes.join(' · ') }}
            </p>
          </div>
        </template>

        <!-- The one fix sits directly left of the status, so rows without one leave no gap. -->
        <template #status-cell="{ row }">
          <div class="flex items-center justify-end gap-3">
            <UButton
              v-if="row.original.status.action"
              :label="row.original.status.action"
              icon="i-lucide-log-in"
              size="xs"
              color="warning"
              variant="subtle"
              @click="fixRow(row.original, open)"
            />
            <div class="min-w-0 text-right">
              <div class="flex items-center justify-end gap-2">
                <StatusDot :status="row.original.status.dot" />
                <span class="text-sm whitespace-nowrap">
                  {{ row.original.status.text
                  }}<span
                    v-if="row.original.status.dot === 'ok' && row.original.status.detail"
                    class="text-muted"
                  >
                    · {{ row.original.status.detail }}</span
                  >
                </span>
              </div>
              <p
                v-if="row.original.status.dot !== 'ok' && row.original.status.detail"
                class="text-xs text-muted truncate max-w-64"
              >
                {{ row.original.status.detail }}
              </p>
            </div>
          </div>
        </template>
      </InventoryList>

      <div
        v-show="vis('secrets.allowPlaintextFallback')"
        class="mt-8"
      >
        <p class="type-section-label mb-1">Key storage</p>
        <UFormField
          label="OS keyring"
          description="API keys are encrypted at rest with the system keyring when one is reachable."
        >
          <div class="flex items-center justify-end gap-2">
            <StatusDot :status="keyring.dot" />
            <span class="text-sm whitespace-nowrap">{{ keyring.text }}</span>
          </div>
        </UFormField>
        <UFormField
          :id="settingRowId('secrets.allowPlaintextFallback')"
          :label="label('secrets.allowPlaintextFallback')"
          :description="desc('secrets.allowPlaintextFallback')"
        >
          <USwitch v-model="allowPlaintextFallback" />
        </UFormField>
      </div>
    </template>

    <template #crumb>
      <!-- Block flex, not inline-flex: an inline box takes the icon's (missing) baseline
           and rides higher than the section crumb beside it. -->
      <span class="flex items-center gap-2 min-w-0">
        <UIcon
          :name="agentBrandIcon(openId ?? '') ?? 'i-lucide-bot'"
          class="size-5 shrink-0 text-muted"
        />
        <span class="truncate">{{ openDef?.name }}</span>
      </span>
    </template>

    <template #detail>
      <ProviderBrandSettings
        v-if="openDef"
        :brand="openDef.brand"
      />
    </template>
  </SettingsDrill>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch, type WritableComputedRef } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { agentBrandIcon } from '@shared/agentBrands'
import { PROVIDER_SIGN_IN } from '@shared/providerUsage'
import { SETTINGS_METADATA } from '@shared/settings'
import type { SettingsSchema } from '@shared/settings/types'
import { swallowTransient } from '@shared/errorStrategy'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useUsageStore } from '@renderer/stores/usage'
import { settingLabel, useSettingsFields } from '@renderer/composables/useSettingsFields'
import { itemsMatching, settingRowId } from '@renderer/composables/useSettingsItems'
import { useSecretsStatus } from '@renderer/composables/useSecretsStatus'
import { useProviderAccounts } from '@renderer/composables/useProviderAccounts'
import { useProviderStatus, type ProviderStatus } from '@renderer/composables/useProviderStatus'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import type { InventoryGroup } from '@renderer/composables/useInventoryList'
import type { StatusDotState } from '@renderer/composables/statusDot'
import {
  PROVIDER_BRANDS,
  PROVIDER_GROUP_LABEL,
  providerBrandDef,
  type ProviderBrandDef,
  type ProviderGroup
} from '@renderer/utils/providerBrands'
import SettingsDrill from './SettingsDrill.vue'
import InventoryList from './InventoryList.vue'
import StatusDot from './StatusDot.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import ProviderBrandSettings from './ProviderBrandSettings.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const settingsNavigation = useSettingsNavigationStore()
const usageStore = useUsageStore()
const ollama = useOllamaModels()
const { accounts, signIn } = useProviderAccounts()
const { statusFor } = useProviderStatus()
const secretsStatus = useSecretsStatus()

function setting<K extends keyof SettingsSchema>(key: K): WritableComputedRef<SettingsSchema[K]> {
  return computed({
    get: () => settingsStore.get(key),
    set: (v) => void settingsStore.set(key, v)
  })
}

const planFlowEnabled = setting('agents.planFlow.enabled')
const showBackgroundTasks = setting('agents.showBackgroundTasks')
const allowPlaintextFallback = setting('secrets.allowPlaintextFallback')

// ── The brand page ──────────────────────────────────────────────────────────

/** The brand drilled into; null shows the list. */
const openId = ref<string | null>(null)
const openDef = computed(() => (openId.value ? providerBrandDef(openId.value) : undefined))

// A link-out brand (Ollama) redirects to its own tab; an unknown target returns to the list.
watch(openDef, (d) => {
  if (openId.value == null) return
  if (d?.linksTo) {
    openId.value = null
    settingsNavigation.requestSection(d.linksTo)
  } else if (!d) {
    openId.value = null
  }
})

// ── The list ────────────────────────────────────────────────────────────────

interface ProviderRow {
  id: string
  def: ProviderBrandDef
  status: ProviderStatus
  /** In search: the matched settings on this brand's page (RS14's pattern). */
  notes: string[]
}

/** Each brand page's settings keys, from metadata (`item`). */
const KEYS_OF_BRAND = new Map<string, string[]>()
for (const m of SETTINGS_METADATA) {
  if (m.group !== 'providers' || !m.item || m.hidden) continue
  KEYS_OF_BRAND.set(m.item, [...(KEYS_OF_BRAND.get(m.item) ?? []), m.key as string])
}

function notesFor(brand: string): string[] {
  const filter = props.filter
  if (!filter) return []
  const keys = KEYS_OF_BRAND.get(brand) ?? []
  const matched = keys.filter((k) => filter.has(k))
  // A section-wide match hits every field: notes then say nothing, so leave them off.
  if (matched.length === keys.length) return []
  return matched.map((k) => settingLabel(k as keyof SettingsSchema))
}

const shownBrands = computed(() => {
  const filter = props.filter
  if (!filter || filter.has('providers.list')) return null
  return itemsMatching(filter, 'providers')
})

const groups = computed<InventoryGroup<ProviderRow>[]>(() => {
  const shown = shownBrands.value
  return (Object.keys(PROVIDER_GROUP_LABEL) as ProviderGroup[])
    .map((group) => {
      const rows = PROVIDER_BRANDS.filter(
        (d) => d.group === group && (!shown || shown.has(d.brand))
      ).map((def) => ({
        id: def.brand,
        def,
        status: statusFor(def.brand),
        notes: notesFor(def.brand)
      }))
      // Usable brands first; ones that are off or not installed sink. Sort is stable.
      const sinks = (r: ProviderRow): number => (r.status.dot === 'off' ? 1 : 0)
      return {
        id: group,
        label: PROVIDER_GROUP_LABEL[group],
        items: rows.sort((a, b) => sinks(a) - sinks(b))
      }
    })
    .filter((g) => g.items.length)
})

const rowCount = computed(() => groups.value.reduce((n, g) => n + g.items.length, 0))

const columns: TableColumn<ProviderRow>[] = [
  { id: 'glyph', meta: { class: { td: 'w-10 pr-0' } } },
  { id: 'name' },
  { id: 'status' }
]

/** Ollama opens its own tab (PR9). In search, a brand opens at the matched setting. */
async function openRow(
  row: ProviderRow,
  open: (id: string) => Promise<void>,
  focusKey?: string
): Promise<void> {
  if (row.def.linksTo) {
    settingsNavigation.requestSection(row.def.linksTo)
    return
  }
  const matched = props.filter
    ? (KEYS_OF_BRAND.get(row.id) ?? []).find((k) => props.filter!.has(k))
    : undefined
  await open(row.id)
  const key = focusKey ?? matched
  if (!key) return
  const el = document.getElementById(settingRowId(key))
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  if (focusKey) el?.querySelector('input')?.focus()
}

/** Sign in runs the CLI login; Add key opens the brand's page at its key field. */
function fixRow(row: ProviderRow, open: (id: string) => Promise<void>): void {
  const remedy = PROVIDER_SIGN_IN[row.def.brand]
  if (remedy?.kind === 'api-key') void openRow(row, open, remedy.secret)
  else void signIn(row.def.brand)
}

// ── Key storage ─────────────────────────────────────────────────────────────

const keyring = computed<{ dot: StatusDotState; text: string }>(() => {
  const s = secretsStatus.value
  if (!s) return { dot: 'busy', text: 'Checking…' }
  if (s.encryptionAvailable) return { dot: 'ok', text: 'Available' }
  return s.plaintextFallbackAllowed
    ? { dot: 'attention', text: 'Unavailable · plaintext' }
    : { dot: 'failed', text: 'Unavailable' }
})

// Opening the tab checks every brand that is set up but has no snapshot yet, and Ollama.
onMounted(() => {
  for (const account of accounts.value) {
    if (account.state === 'unchecked') usageStore.providerFor(account.brand)
  }
  ollama
    .detect()
    .then((s) => (s.running ? ollama.listInstalled() : undefined))
    .catch(swallowTransient(undefined, 'ollama detect'))
})
</script>
