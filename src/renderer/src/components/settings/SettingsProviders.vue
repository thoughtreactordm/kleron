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
        icon="i-tabler-shield-exclamation"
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

      <div
        v-show="
          anyVis('agents.planFlow.enabled', 'agents.showBackgroundTasks', 'agents.memoryLimit')
        "
        class="space-y-6"
      >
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
        <UFormField
          v-show="vis('agents.memoryLimit')"
          :id="settingRowId('agents.memoryLimit')"
          :label="label('agents.memoryLimit')"
          :description="desc('agents.memoryLimit')"
        >
          <SettingControl
            setting-key="agents.memoryLimit"
            :items="AGENT_MEMORY_LIMIT_OPTIONS"
          />
        </UFormField>
      </div>

      <div
        v-show="rowCount"
        class="mt-8 @container/providers"
        @dragover="onListDragOver"
        @drop="brandDnd.onDrop"
      >
        <InventoryList
          title="Agents and models"
          description="Drag or use arrows to order brands in the model picker; toggle switches to show or hide them."
          :groups="groups"
          :columns="columns"
          drill
          :drillable="(r) => r.drillable"
          :drill-icon="
            (r) => (r.def?.linksTo ? 'i-tabler-arrow-up-right' : 'i-tabler-chevron-right')
          "
          :row-class="brandRowClass"
          :glow="glowId"
          :filterable="false"
          :empty="{ icon: 'i-tabler-robot', title: 'No providers' }"
          @open="(r) => openRow(r, open)"
        >
          <template #toolbar>
            <UButton
              v-if="hasCustomBrandPrefs"
              label="Reset order"
              icon="i-tabler-rotate"
              variant="ghost"
              color="neutral"
              size="xs"
              @click="resetBrandOrder"
            />
          </template>

          <template #order-cell="{ row }">
            <div
              v-if="row.original.reorderable && !isFiltered"
              class="flex items-center gap-0.5"
              @click.stop
            >
              <span
                :data-brand-drag-handle="row.original.id"
                draggable="true"
                class="inline-flex items-center justify-center p-0.5 text-dimmed hover:text-default cursor-grab active:cursor-grabbing"
                title="Drag to reorder"
                @dragstart="brandDnd.onDragStart($event, row.original.id)"
                @dragend="brandDnd.endDrag"
              >
                <UIcon
                  name="i-tabler-grip-vertical"
                  class="size-4"
                />
              </span>
              <div class="flex flex-col @xl/providers:flex-row items-center">
                <UButton
                  icon="i-tabler-arrow-up"
                  variant="ghost"
                  color="neutral"
                  size="2xs"
                  :disabled="reorderIndex(row.original.id) <= 0"
                  :aria-label="`Move ${row.original.name} up`"
                  @click.stop="moveBrandUp(row.original.id)"
                />
                <UButton
                  icon="i-tabler-arrow-down"
                  variant="ghost"
                  color="neutral"
                  size="2xs"
                  :disabled="reorderIndex(row.original.id) >= reorderableBrandIds.length - 1"
                  :aria-label="`Move ${row.original.name} down`"
                  @click.stop="moveBrandDown(row.original.id)"
                />
              </div>
            </div>
            <div
              v-else-if="!row.original.reorderable"
              class="flex items-center pl-0.5 text-dimmed"
              @click.stop
            >
              <UTooltip text="Always pinned at the bottom">
                <UIcon
                  name="i-tabler-pin"
                  class="size-3.5"
                />
              </UTooltip>
            </div>
          </template>

          <template #glyph-cell="{ row }">
            <UIcon
              :name="agentBrandIcon(row.original.id) ?? 'i-tabler-robot'"
              class="size-5 block"
              :class="
                !row.original.visibleInPicker || row.original.status?.dot === 'off'
                  ? 'text-dimmed'
                  : 'text-muted'
              "
            />
          </template>

          <template #name-cell="{ row }">
            <div
              :data-brand-row="row.original.id"
              class="min-w-0"
              :class="!row.original.visibleInPicker && 'opacity-60'"
            >
              <p class="type-item-title truncate">{{ row.original.name }}</p>
              <p class="text-xs text-muted truncate">{{ row.original.access }}</p>
              <p
                v-if="row.original.notes.length"
                class="text-xs text-highlighted truncate"
              >
                {{ row.original.notes.join(' · ') }}
              </p>
              <!-- Below @lg/providers the dedicated status column folds inline so the
                   visibility switch and chevron never get pushed into a horizontal scroll. -->
              <div
                v-if="row.original.status"
                class="mt-1 flex items-center gap-2 @lg/providers:hidden min-w-0"
              >
                <StatusDot
                  :status="row.original.status.dot"
                  class="shrink-0"
                />
                <span class="text-xs text-muted truncate">
                  {{ row.original.status.text
                  }}<template v-if="row.original.status.dot === 'ok' && row.original.status.detail">
                    · {{ row.original.status.detail }}</template
                  >
                </span>
                <UButton
                  v-if="row.original.status.action"
                  :label="row.original.status.action"
                  icon="i-tabler-login"
                  size="2xs"
                  color="warning"
                  variant="subtle"
                  class="shrink-0"
                  @click.stop="fixRow(row.original, open)"
                />
              </div>
            </div>
          </template>

          <!-- The one fix sits directly left of the status, so rows without one leave no gap. -->
          <template #status-cell="{ row }">
            <div
              v-if="row.original.status"
              class="flex items-center justify-end gap-2"
            >
              <UButton
                v-if="row.original.status.action"
                :label="row.original.status.action"
                icon="i-tabler-login"
                size="xs"
                color="warning"
                variant="subtle"
                class="shrink-0"
                @click.stop="fixRow(row.original, open)"
              />
              <div class="min-w-0 text-right">
                <div class="flex items-center justify-end gap-1.5">
                  <StatusDot
                    :status="row.original.status.dot"
                    class="shrink-0"
                  />
                  <span class="text-sm whitespace-nowrap">
                    {{ row.original.status.text
                    }}<span
                      v-if="row.original.status.dot === 'ok' && row.original.status.detail"
                      class="hidden @2xl/providers:inline text-muted"
                    >
                      · {{ row.original.status.detail }}</span
                    >
                  </span>
                </div>
                <p
                  v-if="row.original.status.dot !== 'ok' && row.original.status.detail"
                  class="hidden @2xl/providers:block text-xs text-muted truncate max-w-48"
                >
                  {{ row.original.status.detail }}
                </p>
              </div>
            </div>
          </template>

          <template #visibility-cell="{ row }">
            <div
              class="flex items-center justify-end"
              @click.stop
            >
              <UTooltip
                v-if="!row.original.hideable"
                text="Shown automatically when uncategorized models exist"
              >
                <USwitch
                  :model-value="true"
                  disabled
                  size="sm"
                  aria-label="Show Other in picker"
                />
              </UTooltip>
              <UTooltip
                v-else-if="isLastVisibleBrand(row.original.id)"
                text="At least one brand must stay visible"
              >
                <USwitch
                  :model-value="true"
                  disabled
                  size="sm"
                  :aria-label="`Show ${row.original.name} in picker`"
                />
              </UTooltip>
              <USwitch
                v-else
                :model-value="row.original.visibleInPicker"
                size="sm"
                :aria-label="`Show ${row.original.name} in picker`"
                @update:model-value="setBrandVisibility(row.original.id, Boolean($event))"
              />
            </div>
          </template>
        </InventoryList>
      </div>

      <div
        v-show="showModelPickerSubsection"
        class="mt-8"
      >
        <p class="type-section-label mb-1">Model Picker</p>
        <UFormField
          label="Favorited models"
          description="Star models in any model picker to pin them to the Quick page."
        >
          <UBadge
            :label="`${favoriteCount} ${favoriteCount === 1 ? 'model' : 'models'}`"
            variant="subtle"
            color="neutral"
            size="sm"
            class="tabular-nums"
          />
        </UFormField>
        <UFormField
          label="Recent models"
          description="Recently selected models shown on the Quick page (up to 5)."
        >
          <div class="flex items-center justify-end gap-2">
            <span class="text-xs text-muted tabular-nums">
              {{ recentCount }} {{ recentCount === 1 ? 'model' : 'models' }}
            </span>
            <UButton
              label="Clear recent models"
              icon="i-tabler-trash"
              variant="soft"
              color="neutral"
              size="xs"
              :disabled="recentCount === 0"
              @click="clearRecentModels"
            />
          </div>
        </UFormField>
      </div>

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
          :name="agentBrandIcon(openId ?? '') ?? 'i-tabler-robot'"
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
import { computed, onMounted, ref, watch } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { agentBrandIcon, agentBrandLabel } from '@shared/agentBrands'
import {
  MODEL_PICKER_SETTING_KEYS,
  OTHER_BRAND,
  canHideBrand,
  hideBrand,
  mergeBrandOrder,
  resolveBrandOrder,
  unhideBrand
} from '@shared/models/pickerPrefs'
import { PROVIDER_SIGN_IN } from '@shared/providerUsage'
import { SETTINGS_METADATA } from '@shared/settings'
import type { SettingsSchema } from '@shared/settings/types'
import { swallowTransient } from '@shared/errorStrategy'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useUsageStore } from '@renderer/stores/usage'
import {
  settingLabel,
  useSettingsFields,
  settingModel
} from '@renderer/composables/useSettingsFields'
import { itemsMatching, settingRowId } from '@renderer/composables/useSettingsItems'
import { useOrderedGroups } from '@renderer/composables/useOrderedGroups'
import { useSecretsStatus } from '@renderer/composables/useSecretsStatus'
import { useProviderAccounts } from '@renderer/composables/useProviderAccounts'
import { useProviderStatus, type ProviderStatus } from '@renderer/composables/useProviderStatus'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import type { InventoryGroup } from '@renderer/composables/useInventoryList'
import type { StatusDotState } from '@renderer/composables/statusDot'
import {
  PROVIDER_BRANDS,
  providerBrandDef,
  type ProviderBrandDef
} from '@renderer/utils/providerBrands'
import SettingsDrill from './SettingsDrill.vue'
import { AGENT_MEMORY_LIMIT_OPTIONS } from '@shared/agentMemory'
import InventoryList from './InventoryList.vue'
import StatusDot from './StatusDot.vue'
import SettingControl from './SettingControl.vue'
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

const planFlowEnabled = settingModel('agents.planFlow.enabled')
const showBackgroundTasks = settingModel('agents.showBackgroundTasks')
const allowPlaintextFallback = settingModel('secrets.allowPlaintextFallback')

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

/** Supported provider brands plus the pinned `'other'` fallback catch-all. */
const SUPPORTED_PROVIDER_BRANDS: readonly string[] = PROVIDER_BRANDS.map((d) => d.brand)
const ALL_PICKER_BRANDS: readonly string[] = [...SUPPORTED_PROVIDER_BRANDS, OTHER_BRAND]

const OTHER_BRAND_ACCESS = 'Uncategorized models (shown when present)'

interface ProviderRow {
  id: string
  name: string
  access: string
  def?: ProviderBrandDef
  status: ProviderStatus | null
  /** In search: the matched settings on this brand's page (RS14's pattern). */
  notes: string[]
  drillable: boolean
  reorderable: boolean
  hideable: boolean
  visibleInPicker: boolean
}

const brandOrderPref = computed(() => settingsStore.get(MODEL_PICKER_SETTING_KEYS.brandOrder))
const hiddenBrandsPref = computed(() => settingsStore.get(MODEL_PICKER_SETTING_KEYS.hiddenBrands))
const favoriteIds = computed(() => settingsStore.get(MODEL_PICKER_SETTING_KEYS.favorites))
const recentIds = computed(() => settingsStore.get(MODEL_PICKER_SETTING_KEYS.recent))

const hiddenBrandSet = computed(() => new Set(hiddenBrandsPref.value))
const visibleAgentBrands = computed(() =>
  SUPPORTED_PROVIDER_BRANDS.filter((brand) => !hiddenBrandSet.value.has(brand))
)

const orderedBrandIds = computed(
  () => resolveBrandOrder(ALL_PICKER_BRANDS, brandOrderPref.value, []).visible
)
const reorderableBrandIds = computed(() =>
  orderedBrandIds.value.filter((brand) => brand !== OTHER_BRAND)
)

const hasCustomBrandPrefs = computed(
  () => brandOrderPref.value.length > 0 || hiddenBrandsPref.value.length > 0
)
const favoriteCount = computed(() => favoriteIds.value.length)
const recentCount = computed(() => recentIds.value.length)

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

const isFiltered = computed(() => shownBrands.value !== null)

const showModelPickerSubsection = computed(() => {
  const filter = props.filter
  if (!filter) return true
  return (
    filter.has(MODEL_PICKER_SETTING_KEYS.favorites) ||
    filter.has(MODEL_PICKER_SETTING_KEYS.recent) ||
    filter.has(MODEL_PICKER_SETTING_KEYS.brandOrder) ||
    filter.has(MODEL_PICKER_SETTING_KEYS.hiddenBrands)
  )
})

const displayedRows = computed<ProviderRow[]>(() => {
  const shown = shownBrands.value
  return orderedBrandIds.value
    .filter((brand) => !shown || shown.has(brand))
    .map((brand) => {
      const def = providerBrandDef(brand)
      const isOther = brand === OTHER_BRAND
      return {
        id: brand,
        name: def?.name ?? (isOther ? 'Other' : agentBrandLabel(brand)),
        access: def?.access ?? (isOther ? OTHER_BRAND_ACCESS : 'Model provider'),
        def,
        status: def ? statusFor(def.brand) : null,
        notes: def ? notesFor(brand) : [],
        drillable: Boolean(def),
        reorderable: !isOther,
        hideable: !isOther,
        visibleInPicker: isOther || !hiddenBrandSet.value.has(brand)
      }
    })
})

const groups = computed<InventoryGroup<ProviderRow>[]>(() =>
  displayedRows.value.length ? [{ id: 'brands', items: displayedRows.value }] : []
)

const rowCount = computed(() => displayedRows.value.length)

const columns: TableColumn<ProviderRow>[] = [
  { id: 'order', meta: { class: { td: 'w-12 @xl/providers:w-20 pl-2.5 pr-1' } } },
  { id: 'glyph', meta: { class: { td: 'w-8 px-1' } } },
  { id: 'name', meta: { class: { td: 'w-full max-w-0 px-2' } } },
  { id: 'status', meta: { class: { td: 'hidden @lg/providers:table-cell w-px px-2' } } },
  { id: 'visibility', meta: { class: { td: 'w-12 px-2' } } }
]

const brandDnd = useOrderedGroups<'brands'>({
  groups: () => ({ brands: reorderableBrandIds.value }),
  save: (next) => {
    const merged = mergeBrandOrder(next.brands, brandOrderPref.value)
    void settingsStore.set(MODEL_PICKER_SETTING_KEYS.brandOrder, merged)
  },
  groupLabel: () => 'Brands'
})

function reorderIndex(brand: string): number {
  return reorderableBrandIds.value.indexOf(brand)
}

function moveBrandUp(brand: string): void {
  const idx = reorderIndex(brand)
  if (idx <= 0) return
  brandDnd.moveTo(brand, 'brands', idx - 1)
}

function moveBrandDown(brand: string): void {
  const idx = reorderIndex(brand)
  if (idx === -1 || idx >= reorderableBrandIds.value.length - 1) return
  brandDnd.moveTo(brand, 'brands', idx + 2)
}

function onListDragOver(event: DragEvent): void {
  if (!brandDnd.dragging.value || isFiltered.value) return
  const target = event.target as HTMLElement | null
  const tr = target?.closest<HTMLTableRowElement>('tbody tr')
  const brandId = tr?.querySelector<HTMLElement>('[data-brand-row]')?.getAttribute('data-brand-row')
  if (!brandId || brandId === OTHER_BRAND) {
    brandDnd.onGroupOver(event, 'brands')
    return
  }
  const idx = reorderIndex(brandId)
  if (idx !== -1) brandDnd.onRowOver(event, 'brands', idx)
}

function isDropTargetBefore(brand: string): boolean {
  if (brandDnd.dropGroup.value !== 'brands') return false
  if (brand === OTHER_BRAND) return brandDnd.dropIndex.value === null
  const idx = reorderIndex(brand)
  return idx !== -1 && brandDnd.dropIndex.value === idx
}

function brandRowClass(row: ProviderRow): string {
  return [
    brandDnd.dragging.value === row.id ? 'opacity-40' : '',
    isDropTargetBefore(row.id) ? 'shadow-[inset_0_2px_0_var(--ui-primary)]' : ''
  ]
    .filter(Boolean)
    .join(' ')
}

function isLastVisibleBrand(brand: string): boolean {
  return !hiddenBrandSet.value.has(brand) && !canHideBrand(visibleAgentBrands.value, brand)
}

function setBrandVisibility(brand: string, visible: boolean): void {
  if (brand === OTHER_BRAND) return
  if (visible) {
    const nextHidden = unhideBrand(hiddenBrandsPref.value, brand)
    void settingsStore.set(MODEL_PICKER_SETTING_KEYS.hiddenBrands, nextHidden)
  } else {
    if (!canHideBrand(visibleAgentBrands.value, brand)) return
    const nextHidden = hideBrand(hiddenBrandsPref.value, visibleAgentBrands.value, brand)
    void settingsStore.set(MODEL_PICKER_SETTING_KEYS.hiddenBrands, nextHidden)
  }
}

function resetBrandOrder(): void {
  if (brandOrderPref.value.length > 0) {
    void settingsStore.set(MODEL_PICKER_SETTING_KEYS.brandOrder, [])
  }
  if (hiddenBrandsPref.value.length > 0) {
    void settingsStore.set(MODEL_PICKER_SETTING_KEYS.hiddenBrands, [])
  }
}

function clearRecentModels(): void {
  if (recentIds.value.length === 0) return
  void settingsStore.set(MODEL_PICKER_SETTING_KEYS.recent, [])
}

/** Ollama opens its own tab (PR9). In search, a brand opens at the matched setting. */
async function openRow(
  row: ProviderRow,
  open: (id: string) => Promise<void>,
  focusKey?: string
): Promise<void> {
  if (!row.drillable || !row.def) return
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
  if (!row.def) return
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
