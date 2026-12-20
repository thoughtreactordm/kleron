<template>
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="popoverContent"
    :ui="{ content: contentClass }"
  >
    <slot
      name="trigger"
      :selected="selectedAgent"
      :label="selectedLabel"
      :icon="selectedIcon"
      :open="open"
      :disabled="disabled"
    >
      <UButton
        ref="triggerRef"
        :icon="selectedIcon"
        :label="selectedLabel"
        trailing-icon="i-tabler-chevron-down"
        :variant="variant"
        :color="color"
        :size="size"
        :disabled="disabled"
        :class="[block ? 'w-full justify-between' : undefined, triggerClass]"
      >
        <!-- Extras after the label (the composer's effort / mode badges). -->
        <template
          v-if="$slots['trigger-badges']"
          #default
        >
          <span class="truncate">{{ selectedLabel }}</span>
          <slot name="trigger-badges" />
        </template>
        <template
          v-if="selectedVendorIcon"
          #leading
        >
          <VendorBadgeIcon
            :icon="selectedVendorIcon"
            :badge="selectedIcon"
            :class="leadingIconClass"
          />
        </template>
      </UButton>
    </slot>

    <template #content>
      <TabJoinSeam
        v-if="tabJoin"
        :join="join"
      />
      <DefineFooter>
        <div
          class="flex items-center justify-between gap-2 px-1 type-micro text-dimmed leading-none"
        >
          <span class="truncate">{{ footerHint }}</span>
          <span class="hidden sm:flex items-center gap-1 shrink-0">
            <UKbd value="arrowup" />
            <UKbd value="arrowdown" />
            <template v-if="$slots.strip">
              <span>model</span>
              <UKbd value="tab" />
              <span>effort · mode</span>
            </template>
            <template v-else>
              <span>navigate</span>
              <UKbd value="enter" />
              <span>select</span>
            </template>
            <UKbd value="meta" />
            <UKbd value="D" />
            <span>star</span>
          </span>
        </div>
      </DefineFooter>
      <!-- Fixed height: switching brands (a one-row "not installed" group vs a
           long catalog) or a brand arriving late must not resize the popover.
           The list flexes to fill it and the footer stays pinned to the bottom. -->
      <div
        ref="popoverBodyRef"
        class="flex flex-col"
        :class="[
          $slots.strip
            ? 'h-[min(30rem,var(--reka-popover-content-available-height,30rem))]'
            : 'h-[min(25rem,var(--reka-popover-content-available-height,25rem))]',
          tabJoin && 'overflow-hidden rounded-[inherit]'
        ]"
        @keydown="onPopoverKeydown"
      >
        <div class="flex items-stretch flex-1 min-h-0">
          <!-- Provider rail. Hidden while searching so a query spans every brand
             (the palette then renders all groups instead of just the active one).
             Only the non-draggable Quick section suppresses mousedown; brand
             tiles keep mousedown free for HTML5 dragstart and refocus the
             search input on click/drop so arrow-key navigation survives. -->
          <div
            v-if="railVisible"
            class="w-[5.5rem] shrink-0 border-e border-default bg-elevated/40 p-1 flex flex-col min-h-0"
          >
            <div class="flex-1 min-h-0 overflow-y-auto">
              <div @mousedown.prevent>
                <UNavigationMenu
                  orientation="vertical"
                  aria-label="Quick access"
                  :items="quickRailItems"
                  variant="pill"
                  :ui="railMenuUi"
                />
              </div>
              <div
                class="border-b border-default my-1"
                aria-hidden="true"
              />
              <nav
                aria-label="Providers"
                class="flex flex-col gap-0.5"
                :class="
                  brandDnd.dropGroup.value === 'rail' &&
                  brandDnd.dropIndex.value === null &&
                  !hasOtherBrand &&
                  'shadow-[inset_0_-2px_0_var(--ui-primary)] bg-primary/5 rounded-md'
                "
                @dragover="brandDnd.onGroupOver($event, 'rail')"
                @drop="onBrandDrop"
              >
                <UContextMenu
                  v-for="brand in brandKeys"
                  :key="brand"
                  :items="brandContextMenuItems(brand)"
                  :modal="false"
                  :content="{ onCloseAutoFocus: keepSearchFocus }"
                >
                  <div
                    :data-rail-brand="brand"
                    :draggable="isBrandDraggable(brand)"
                    class="rounded-md transition-opacity"
                    :class="[
                      isBrandDraggable(brand) && 'cursor-grab active:cursor-grabbing',
                      isDropTargetBefore(brand) && 'shadow-[inset_0_2px_0_var(--ui-primary)]',
                      brandDnd.dragging.value === brand && 'opacity-40'
                    ]"
                    @dragstart="onBrandDragStart($event, brand)"
                    @dragend="onBrandDragEnd"
                    @dragover="onBrandDragOver($event, brand)"
                    @drop="onBrandDrop"
                  >
                    <UButton
                      :icon="brandRailIcon(brand)"
                      :label="railBrandLabel(brand)"
                      :variant="brand === activeBrand ? 'soft' : 'ghost'"
                      :color="brand === activeBrand ? 'primary' : 'neutral'"
                      block
                      :aria-current="brand === activeBrand ? 'page' : undefined"
                      :class="[!brandAvailable(brand) && 'opacity-50']"
                      :ui="brandRailButtonUi"
                      @click="selectRailBrand(brand)"
                    />
                  </div>
                </UContextMenu>
              </nav>
            </div>

            <div
              v-if="hiddenBrandKeys.length > 0"
              class="shrink-0 border-t border-default pt-1 mt-1"
            >
              <UPopover
                v-model:open="hiddenPopoverOpen"
                :modal="false"
                :content="{ side: 'right', align: 'end', sideOffset: 6 }"
              >
                <UButton
                  data-testid="rail-hidden-trigger"
                  :label="`+${hiddenBrandKeys.length} hidden`"
                  variant="ghost"
                  color="neutral"
                  size="xs"
                  block
                  class="justify-center type-micro text-dimmed hover:text-default"
                />
                <template #content>
                  <div class="w-52 p-1.5 flex flex-col gap-1">
                    <div class="px-2 py-1 text-xs font-medium text-muted">Hidden brands</div>
                    <div class="flex flex-col gap-0.5">
                      <div
                        v-for="brand in hiddenBrandKeys"
                        :key="brand"
                        class="flex items-center justify-between gap-2 px-2 py-1 rounded-md hover:bg-accented/75"
                      >
                        <span class="flex items-center gap-2 min-w-0 text-xs text-default">
                          <UIcon
                            :name="brandRailIcon(brand)"
                            class="size-4 shrink-0 text-muted"
                          />
                          <span class="truncate">{{ railBrandLabel(brand) }}</span>
                        </span>
                        <UButton
                          label="Show"
                          variant="ghost"
                          color="primary"
                          size="xs"
                          class="shrink-0"
                          :aria-label="`Show ${railBrandLabel(brand)}`"
                          @click="unhideBrandFromPopover(brand)"
                        />
                      </div>
                    </div>
                    <div class="border-t border-default pt-1 mt-0.5">
                      <UButton
                        label="Manage brands…"
                        icon="i-tabler-adjustments-horizontal"
                        variant="ghost"
                        color="neutral"
                        size="xs"
                        block
                        class="justify-start"
                        @click="openManageBrands"
                      />
                    </div>
                  </div>
                </template>
              </UPopover>
            </div>
          </div>

          <div class="flex flex-col flex-1 min-w-0 min-h-0">
            <div
              v-if="hiddenSelectedBrand"
              role="status"
              class="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-default bg-elevated/50 text-xs text-muted shrink-0"
            >
              <span class="truncate">
                Current model is from hidden brand {{ agentBrandLabel(hiddenSelectedBrand) }}
              </span>
              <UButton
                label="Show"
                variant="link"
                size="xs"
                color="primary"
                class="shrink-0 p-0"
                @click="showHiddenSelectedBrand"
              />
            </div>
            <div
              v-else-if="searching && showHiddenForSearch"
              role="status"
              class="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-default bg-elevated/50 text-xs text-muted shrink-0"
            >
              <span class="truncate">Showing hidden brands for this search</span>
              <UButton
                label="Hide"
                variant="link"
                size="xs"
                color="primary"
                class="shrink-0 p-0"
                @click="disableHiddenForSearch"
              />
            </div>

            <UCommandPalette
              v-model="paletteValue"
              v-model:search-term="searchTerm"
              :groups="groups"
              :ignore-filter="!searching"
              :disabled="disabled || listDisabled"
              :placeholder="searchPlaceholder"
              value-key="id"
              preserve-group-order
              class="flex-1 min-w-0 min-h-0"
              :fuse="paletteFuse"
              :ui="paletteUi"
              @highlight="onPaletteHighlight"
              @update:model-value="onPaletteSelect"
            >
              <template #item-leading="{ item }">
                <VendorBadgeIcon
                  v-if="vendorIconFor(item)"
                  :icon="vendorIconFor(item) ?? ''"
                  :badge="leadingIconFor(item) ?? 'i-tabler-robot'"
                  class="size-5 shrink-0"
                />
                <UIcon
                  v-else-if="leadingIconFor(item)"
                  :name="leadingIconFor(item) ?? ''"
                  class="size-5 shrink-0"
                />
              </template>

              <template #item-trailing="{ item }">
                <AgentSelectorTrailing
                  :meta="trailingFor(item)"
                  :selected="itemId(item) === selectedId"
                  :item-id="starableItemId(item)"
                  :favorite="isFavoriteItem(item)"
                  @toggle-favorite="toggleFavorite"
                />
              </template>

              <template #empty>
                <div
                  class="flex flex-col items-center justify-center py-8 gap-1 text-muted text-center px-4"
                >
                  <template v-if="!searching && activeBrand === QUICK_RAIL_KEY">
                    <UIcon
                      name="i-tabler-star"
                      class="size-5"
                    />
                    <span class="text-sm">No favorites or recent models yet</span>
                    <span class="text-xs text-dimmed">
                      Star a model or select one to see it here
                    </span>
                  </template>
                  <template v-else-if="searching && !showHiddenForSearch && hiddenMatchesCount > 0">
                    <UIcon
                      name="i-tabler-eye-off"
                      class="size-5"
                    />
                    <span class="text-sm">
                      No visible matches — {{ hiddenMatchesCount }}
                      {{ hiddenMatchesCount === 1 ? 'match' : 'matches' }} in hidden brands
                    </span>
                    <UButton
                      label="Show hidden for this search"
                      variant="soft"
                      color="primary"
                      size="xs"
                      class="mt-1"
                      @click="enableHiddenForSearch"
                    />
                  </template>
                  <template v-else>
                    <UIcon
                      name="i-tabler-search-off"
                      class="size-5"
                    />
                    <span class="text-sm">No models match</span>
                  </template>
                </div>
              </template>

              <template
                v-if="!$slots.strip"
                #footer
              >
                <ReuseFooter />
              </template>
            </UCommandPalette>
          </div>
        </div>
        <!-- Pinned under the list, above the footer (the composer's tuning strip). -->
        <template v-if="$slots.strip">
          <div class="shrink-0 border-t border-default bg-elevated/40 px-3 py-2.5">
            <slot
              name="strip"
              :preview-agent="stripPreviewAgent"
            />
          </div>
          <div class="shrink-0 border-t border-default px-2 py-1.5">
            <ReuseFooter />
          </div>
        </template>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, useSlots, watch } from 'vue'
import { createReusableTemplate } from '@vueuse/core'
import type {
  CommandPaletteGroup,
  CommandPaletteItem,
  ContextMenuItem,
  NavigationMenuItem
} from '@nuxt/ui'
import { useAgentConfig, ensureLazyCatalogsLoaded } from '@renderer/composables/useAgentConfig'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { useOrderedGroups } from '@renderer/composables/useOrderedGroups'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'
import { useKiroModels } from '@renderer/composables/useKiroModels'
import { BRAND_CAPABILITY } from '@shared/capabilities'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useSettingsStore } from '@renderer/stores/settings'
import { AGENT_BRAND_LABELS, agentBrandLabel, agentBrandIcon } from '@shared/agentBrands'
import { featuredCatalogModels } from '@shared/httpAgentic'
import { isHttpAgenticBrand } from '@shared/adapters'
import {
  MODEL_PICKER_SETTING_KEYS,
  OTHER_BRAND,
  buildQuickLists,
  canHideBrand,
  hideBrand,
  matchesSearchQuery,
  mergeBrandOrder,
  recordRecentModel,
  resolveBrandOrder,
  toggleFavoriteModel,
  unhideBrand
} from '@shared/models/pickerPrefs'
import type { AgentConfig } from '@renderer/types'
import AgentSelectorTrailing, {
  type AgentSelectorBadge,
  type AgentSelectorTrailingMeta
} from './AgentSelectorTrailing.vue'
import VendorBadgeIcon from './VendorBadgeIcon.vue'
import { antigravityVendorIcon } from '@shared/antigravityCatalog'
import TabJoinSeam from '@renderer/components/layout/TabJoinSeam.vue'
import { TAB_JOIN_GAP, useTabJoin } from '@renderer/composables/useTabJoin'

type AgentBrand = NonNullable<AgentConfig['brand']>

interface AgentPaletteItem extends CommandPaletteItem {
  id: string
  keywords?: string
  /** Maker glyph for a third-party Antigravity model; the Google icon becomes its badge. */
  vendorIcon?: string
}

/**
 * Rail labels name the *provider* rather than the model family — the group
 * heading in the list still reads "Claude" for the Anthropic models.
 */
const BRAND_RAIL_LABELS: Record<string, string> = {
  claude: 'Anthropic'
}

/** Pinned top rail key for the Favorites & Recent page (never draggable or hideable). */
const QUICK_RAIL_KEY = '__quick__'

/**
 * Created once in setup, not as template literals: a dev build re-creates an inline
 * object on every render, and every highlight re-renders the picker (the
 * tuning strip follows it). A new `fuse` object makes UCommandPalette re-run
 * its search and re-highlight row one, so hovering while scrolled snapped the
 * list back to the top.
 */
const paletteFuse = {
  fuseOptions: {
    ignoreLocation: true,
    threshold: 0.2,
    keys: ['label', 'suffix', 'keywords']
  },
  resultLimit: 40,
  matchAllWhenSearchEmpty: true
}
const paletteUi = {
  root: 'min-h-0',
  input: '[&>input]:text-sm',
  content: 'flex-1 min-h-0',
  viewport: 'min-h-0',
  item: 'py-2',
  footer: 'shrink-0 px-2 py-1.5'
}

const railMenuUi = {
  list: 'gap-0.5',
  link: 'flex-col items-center justify-center gap-1.5 px-1 py-2.5 text-xs leading-tight text-center',
  linkLeadingIcon: 'size-6',
  linkLabel: 'truncate w-full'
} as const

const brandRailButtonUi = {
  base: 'flex-col items-center justify-center gap-1.5 px-1 py-2.5 text-xs leading-tight text-center font-medium',
  leadingIcon: 'size-6',
  label: 'truncate w-full'
} as const

const props = withDefaults(
  defineProps<{
    selectedId?: string | null
    disabled?: boolean
    /** Restrict listed agents to these brands (e.g. Pi settings preview). */
    brands?: AgentBrand[]
    size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'
    variant?: 'ghost' | 'soft' | 'outline' | 'solid' | 'subtle' | 'link'
    color?: 'neutral' | 'primary' | 'secondary' | 'success' | 'info' | 'warning' | 'error'
    /** Stretch the default trigger to full width. */
    block?: boolean
    /**
     * Lock the model list but keep the trigger and any `strip` slot live
     * (the composer while a turn streams: mode stays switchable).
     */
    listDisabled?: boolean
    /**
     * Open above the trigger and join it to the sheet as a tab (useTabJoin),
     * like PanelTabAdd. Default trigger only.
     */
    tabJoin?: boolean
  }>(),
  {
    selectedId: null,
    disabled: false,
    size: 'sm',
    variant: 'ghost',
    color: 'neutral',
    block: false,
    listDisabled: false,
    tabJoin: false
  }
)

const emit = defineEmits<{
  select: [id: string]
}>()

const { agents, getAgentById, isAgentAvailable } = useAgentConfig()
const capStore = useCapabilitiesStore()
const settingsStore = useSettingsStore()
const antigravity = useAntigravityModels()
const kiro = useKiroModels()

// Open state is a model so a parent (e.g. a keyboard shortcut in
// AgentSelectorBar) can pop the picker without a mouse; defaults closed for the
// many callers that drive it purely via its trigger button.
const open = defineModel<boolean>('open', { default: false })
const slots = useSlots()

const [DefineFooter, ReuseFooter] = createReusableTemplate()

// ── Tab join (opt-in) ─────────────────────────────────────────────────────
const triggerRef = ref<{ $el: HTMLElement } | null>(null)
const joined = useTabJoin(
  () => props.tabJoin && open.value,
  () => triggerRef.value?.$el,
  () => 'top'
)
const join = joined.join
const triggerClass = computed(() => (props.tabJoin ? joined.triggerClass.value : ''))
const popoverContent = computed(() =>
  props.tabJoin
    ? { align: 'start' as const, side: 'top' as const, sideOffset: TAB_JOIN_GAP }
    : { align: 'start' as const, sideOffset: 4 }
)
const contentClass = computed(() =>
  props.tabJoin
    ? `relative w-[min(34rem,calc(100vw-2rem))] p-0 ${joined.sheetCornerClass.value}`
    : 'w-[min(34rem,calc(100vw-2rem))] p-0 overflow-hidden'
)
const searchTerm = ref('')
const paletteValue = ref<string | undefined>(undefined)
/** Active rail page key (`__quick__` or a brand key) while the rail is visible. */
const activeBrand = ref<string | null>(null)
const popoverBodyRef = ref<HTMLElement | null>(null)
const highlightedId = ref<string | null>(null)
/** The model picked while the sheet stayed open; the tuning strip pins to it. */
const pickedId = ref<string | null>(null)
const hiddenPopoverOpen = ref(false)
/** Ephemeral override to include hidden brands in the current search; resets on close/clear. */
const showHiddenForSearch = ref(false)

const searching = computed(() => searchTerm.value.trim().length > 0)

watch(
  () => props.selectedId,
  (id) => {
    paletteValue.value = id ?? undefined
  },
  { immediate: true }
)

watch([activeBrand, searchTerm], () => {
  highlightedId.value = null
  pickedId.value = null
})

const filteredAgents = computed(() => {
  if (!props.brands?.length) return agents.value
  const allowed = new Set(props.brands)
  return agents.value.filter((agent) => agent.brand && allowed.has(agent.brand))
})

const favoriteIds = computed(() => settingsStore.get(MODEL_PICKER_SETTING_KEYS.favorites))
const recentIds = computed(() => settingsStore.get(MODEL_PICKER_SETTING_KEYS.recent))
const brandOrderPref = computed(() => settingsStore.get(MODEL_PICKER_SETTING_KEYS.brandOrder))
const hiddenBrandsPref = computed(() => settingsStore.get(MODEL_PICKER_SETTING_KEYS.hiddenBrands))
const favoriteIdSet = computed(() => new Set(favoriteIds.value))

const quickLists = computed(() =>
  buildQuickLists(filteredAgents.value, favoriteIds.value, recentIds.value, hiddenBrandsPref.value)
)
const quickCount = computed(
  () => quickLists.value.favorites.length + quickLists.value.recent.length
)

const selectedAgent = computed(() =>
  props.selectedId ? getAgentById(props.selectedId) : undefined
)

const selectedIcon = computed(() => selectedAgent.value?.icon ?? 'i-tabler-robot')

const selectedLabel = computed(() => {
  if (selectedAgent.value) return selectedAgent.value.label
  if (props.brands?.length === 1) {
    const brand = props.brands[0]
    return `Select ${AGENT_BRAND_LABELS[brand]} model`
  }
  return 'Select agent'
})

function brandAvailable(brand: string): boolean {
  const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
  if (!cap) return true
  const sample = filteredAgents.value.find((a) => a.brand === brand)
  // A lazy catalog brand (Kiro) can have no agents yet: ask the capability.
  return sample ? isAgentAvailable(sample) : capStore.isAvailable(cap)
}

/**
 * Hybrid capability badges: prefer modelCapabilities when present,
 * otherwise fall back to AgentConfig flags.
 */
function capabilityBadges(agent: AgentConfig): AgentSelectorBadge[] {
  const cap = agent.capability
  const badges: AgentSelectorBadge[] = []

  const vision = cap?.supportsVisionInput ?? agent.supportsVision ?? false
  if (vision) {
    badges.push({
      key: 'vision',
      icon: 'i-tabler-eye',
      tooltip: 'Vision / image input'
    })
  }

  const tools =
    cap?.supportsToolUse ??
    agent.supportsToolUse ??
    (isHttpAgenticBrand(agent.brand) ? false : agent.brand != null)
  if (tools) {
    badges.push({
      key: 'tools',
      icon: 'i-tabler-tool',
      tooltip: 'Tool use'
    })
  }

  const effort = cap?.supportsReasoningEffort ?? agent.supportsEffort ?? false
  if (effort) {
    badges.push({
      key: 'effort',
      icon: 'i-tabler-brain',
      tooltip: 'Adjustable reasoning effort'
    })
  }

  return badges
}

const agentsByBrand = computed(() => {
  const byBrand = new Map<string, AgentConfig[]>()
  for (const agent of filteredAgents.value) {
    const brand = agent.brand ?? OTHER_BRAND
    const list = byBrand.get(brand) ?? []
    list.push(agent)
    byBrand.set(brand, list)
  }
  return byBrand
})

/** A brand whose catalog is discovered lazily, so it can be listed before its models are. */
interface LazyCatalog {
  /** Hold the brand's rail slot even with no models yet. */
  reserve: boolean
  loading: boolean
  /** Discovery health, as a ready-to-show remedy. */
  hint: string | undefined
}

/**
 * Antigravity and Kiro discover their models lazily. Antigravity reserves its
 * slot once installed; Kiro always does, so a missing CLI reads "not
 * installed" like the other CLI brands. A discovery failure degrades only the
 * brand's own entries.
 */
const lazyCatalogs = computed<Record<string, LazyCatalog>>(() => ({
  antigravity: {
    reserve: antigravity.installed.value,
    loading: antigravity.loading.value,
    hint:
      antigravity.health.value.state === 'degraded'
        ? (antigravity.health.value.detail ??
          'Antigravity model discovery is degraded; this model may not work.')
        : undefined
  },
  kiro: {
    reserve: true,
    loading: kiro.loading.value,
    hint:
      kiro.health.value.state === 'degraded'
        ? (kiro.health.value.detail ?? 'Kiro model discovery failed. Refresh Kiro models to retry.')
        : undefined
  }
}))

/**
 * A lazy-catalog brand with no models listed yet. It still takes its rail
 * slot (with a loading or degraded row) so it doesn't snap in later.
 */
function catalogPending(brand: string): boolean {
  return (
    !!lazyCatalogs.value[brand]?.reserve &&
    !agentsByBrand.value.has(brand) &&
    (!props.brands?.length || props.brands.includes(brand as AgentBrand))
  )
}

/** All brands with at least one agent (plus pending lazy catalogs). */
const rawBrandKeys = computed(() => {
  const keys = Array.from(agentsByBrand.value.keys())
  for (const brand of Object.keys(lazyCatalogs.value)) {
    if (catalogPending(brand)) keys.push(brand)
  }
  return keys
})

const resolvedBrands = computed(() =>
  resolveBrandOrder(rawBrandKeys.value, brandOrderPref.value, hiddenBrandsPref.value)
)

/** Visible brands in resolved display order (respecting custom order and hidden prefs). */
const brandKeys = computed(() => resolvedBrands.value.visible)
const hiddenBrandKeys = computed(() => resolvedBrands.value.hidden)
const hiddenBrandSet = computed(() => new Set(hiddenBrandKeys.value))
const reorderableBrandKeys = computed(() => brandKeys.value.filter((b) => b !== OTHER_BRAND))
const hasOtherBrand = computed(() => brandKeys.value.includes(OTHER_BRAND))

/**
 * Agents to show for a brand group. Gateway catalogs (OpenRouter: 400+ models)
 * are trimmed pre-search to the brand's curated {@link featuredCatalogModels}
 * shortlist (in featured order); a search escapes the filter and reveals the
 * whole catalog. Falls back to the full alpha list if none of the curated ids
 * are present in the live catalog. Brands without a shortlist show as-is.
 */
function brandDisplayAgents(brand: string): AgentConfig[] {
  const all = agentsByBrand.value.get(brand) ?? []
  const featuredIds = featuredCatalogModels(brand)
  if (!featuredIds.length || searching.value) return all
  const rank = new Map(featuredIds.map((id, i) => [id, i]))
  const rankOf = (a: AgentConfig): number | undefined => (a.model ? rank.get(a.model) : undefined)
  const featured = all
    .filter((a) => rankOf(a) !== undefined)
    .sort((a, b) => rankOf(a)! - rankOf(b)!)
  return featured.length ? featured : all
}

/** True when a brand group is currently trimmed to its curated subset. */
function brandCurated(brand: string): boolean {
  return (
    !searching.value &&
    (agentsByBrand.value.get(brand)?.length ?? 0) > brandDisplayAgents(brand).length
  )
}

/**
 * Discovery health is a softer signal than a missing CLI: Antigravity's
 * degraded reasons still return a clickable seed fallback, and Kiro keeps its
 * last good catalog through a transient failure. So it surfaces as a per-agent
 * warning hint instead of gating the brand out.
 */
function catalogHealthHint(brand: string | undefined): string | undefined {
  return brand ? lazyCatalogs.value[brand]?.hint : undefined
}

const trailingById = computed(() => {
  const map = new Map<string, AgentSelectorTrailingMeta>()
  for (const agent of filteredAgents.value) {
    map.set(agent.id, {
      badges: capabilityBadges(agent),
      metered: !!agent.metered,
      available: isAgentAvailable(agent),
      healthHint: catalogHealthHint(agent.brand)
    })
  }
  for (const brand of Object.keys(AGENT_BRAND_LABELS)) {
    const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
    if (cap && !brandAvailable(brand)) {
      map.set(`brand-${brand}-unavailable`, {
        badges: [],
        metered: false,
        available: false,
        unavailableHint: capStore.hintFor(cap)
      })
    }
  }
  return map
})

function buildAgentItem(
  agent: AgentConfig,
  options: { showBrandSuffix: boolean }
): AgentPaletteItem {
  const brand = agent.brand ?? OTHER_BRAND
  const brandLabel = agentBrandLabel(brand)
  const vendor = thirdPartyVendor(agent)
  const baseBrandSuffix = vendor ? `${brandLabel} · ${vendor}` : brandLabel
  const brandSuffix = hiddenBrandSet.value.has(brand)
    ? `${baseBrandSuffix} · hidden`
    : baseBrandSuffix

  return {
    id: agent.id,
    label: agent.label,
    icon: agent.icon ?? 'i-tabler-robot',
    vendorIcon: vendorIconOf(agent),
    // While the rail is doing the brand work the suffix is better spent on
    // the raw model id (plus vendor for non-Google Antigravity entries);
    // global search and the Quick page re-label it with the brand for context.
    suffix: options.showBrandSuffix ? brandSuffix : modelSuffix(agent),
    active: agent.id === props.selectedId,
    keywords: [agent.label, brandLabel, vendor, agent.model, agent.id].filter(Boolean).join(' ')
  }
}

function buildQuickGroups(): CommandPaletteGroup<AgentPaletteItem>[] {
  const result: CommandPaletteGroup<AgentPaletteItem>[] = []
  if (quickLists.value.favorites.length > 0) {
    result.push({
      id: 'quick-favorites',
      label: 'Favorites',
      items: quickLists.value.favorites.map((agent) =>
        buildAgentItem(agent, { showBrandSuffix: true })
      )
    })
  }
  if (quickLists.value.recent.length > 0) {
    result.push({
      id: 'quick-recent',
      label: 'Recent',
      items: quickLists.value.recent.map((agent) =>
        buildAgentItem(agent, { showBrandSuffix: true })
      )
    })
  }
  return result
}

function buildGroup(brand: string): CommandPaletteGroup<AgentPaletteItem> {
  const brandAgents = brandDisplayAgents(brand)
  const brandLabel = agentBrandLabel(brand)
  const available = brandAvailable(brand)
  const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]

  if (!available && cap) {
    return {
      id: `brand-${brand}`,
      label: brandLabel,
      items: [
        {
          id: `brand-${brand}-unavailable`,
          label: `${brandLabel} · not installed`,
          icon: brandAgents[0]?.icon ?? agentBrandIcon(brand) ?? 'i-tabler-robot',
          disabled: true,
          keywords: `${brandLabel} not installed`
        }
      ]
    }
  }

  if (catalogPending(brand)) {
    const { loading, hint } = lazyCatalogs.value[brand]
    return {
      id: `brand-${brand}`,
      label: brandLabel,
      items: [
        {
          id: `brand-${brand}-pending`,
          label: loading ? 'Loading models…' : hint ? 'Models unavailable' : 'No models found',
          icon: 'i-tabler-circle-off',
          loading,
          disabled: true
        }
      ]
    }
  }

  return {
    id: `brand-${brand}`,
    label: brandLabel,
    items: brandAgents.map((agent) => buildAgentItem(agent, { showBrandSuffix: searching.value }))
  }
}

/**
 * Vendor of a model Antigravity fronts that is not Google's own (`Anthropic`
 * for Claude served through Antigravity). Google entries and every other brand
 * yield undefined, so their rows stay as they were.
 */
function thirdPartyVendor(agent: AgentConfig): string | undefined {
  if (agent.brand !== 'antigravity' || !agent.vendor || agent.vendor === 'Google') return undefined
  return agent.vendor
}

/** The maker's glyph for a third-party model, drawn with a Google corner badge. */
function vendorIconOf(agent: AgentConfig | undefined): string | undefined {
  if (!agent || !thirdPartyVendor(agent)) return undefined
  return antigravityVendorIcon(agent.vendor)
}

const selectedVendorIcon = computed(() => vendorIconOf(selectedAgent.value))

/** Same size UButton gives its own leading icon, for the slot-rendered badged glyph. */
const leadingIconClass = computed(() => {
  const size = props.size ?? 'sm'
  if (size === 'xs' || size === 'sm') return 'size-4'
  if (size === 'xl') return 'size-6'
  return 'size-5'
})

/**
 * The palette's slot props type its item loosely, so the two row helpers read
 * the fields defensively (`id` keeps the parameter from being a weak type).
 */
type PaletteRow = { id?: unknown; icon?: unknown; vendorIcon?: unknown } | string | null | undefined

function vendorIconFor(item: PaletteRow): string | undefined {
  if (!item || typeof item === 'string') return undefined
  return typeof item.vendorIcon === 'string' ? item.vendorIcon : undefined
}

function leadingIconFor(item: PaletteRow): string | undefined {
  if (!item || typeof item === 'string') return undefined
  return typeof item.icon === 'string' ? item.icon : undefined
}

/** The model id (prefixed with vendor for non-Google Antigravity entries), when it adds context. */
function modelSuffix(agent: AgentConfig): string | undefined {
  const model = agent.model
  const raw = model && model.toLowerCase() !== agent.label.toLowerCase() ? model : undefined
  const vendor = thirdPartyVendor(agent)
  if (vendor && raw) return `${vendor} · ${raw}`
  return vendor ?? raw
}

function buildGroups(): CommandPaletteGroup<AgentPaletteItem>[] {
  if (searching.value) {
    const searchBrands = showHiddenForSearch.value
      ? [...brandKeys.value, ...hiddenBrandKeys.value]
      : brandKeys.value
    return searchBrands.map(buildGroup)
  }
  if (!railVisible.value || !activeBrand.value) return brandKeys.value.map(buildGroup)
  if (activeBrand.value === QUICK_RAIL_KEY) return buildQuickGroups()
  return [buildGroup(activeBrand.value)]
}

/**
 * Keeps the previous array when the rows are unchanged. UCommandPalette
 * re-highlights its first row (scrolling the list to the top) whenever `groups`
 * changes identity, and the inputs rebuild with fresh-but-equal values all the
 * time: every settings write broadcasts the whole snapshot back, and catalogs
 * and capabilities refresh on their own.
 */
const groups = computed((previous?: CommandPaletteGroup<AgentPaletteItem>[]) => {
  const next = buildGroups()
  return previous && JSON.stringify(previous) === JSON.stringify(next) ? previous : next
})

const hiddenMatchesCount = computed(() => {
  if (!searching.value || showHiddenForSearch.value || hiddenBrandKeys.value.length === 0) {
    return 0
  }
  const query = searchTerm.value
  let count = 0
  for (const brand of hiddenBrandKeys.value) {
    const group = buildGroup(brand)
    for (const item of group.items ?? []) {
      if (item.disabled) continue
      if (matchesSearchQuery(query, [item.label, item.keywords])) {
        count += 1
      }
    }
  }
  return count
})

// ── Provider rail ────────────────────────────────────────────────────────

/**
 * Rail earns its space with multiple brands, Quick entries to switch to, or
 * hidden brands (so the bottom `+N hidden` trigger and brand context menu stay
 * reachable even when only one visible brand remains).
 */
const railVisible = computed(
  () =>
    !searching.value &&
    (brandKeys.value.length > 1 || quickCount.value > 0 || hiddenBrandKeys.value.length > 0)
)

function focusSearchInput(): void {
  popoverBodyRef.value?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true })
}

function keepSearchFocus(event: Event): void {
  event.preventDefault()
  if (open.value) focusSearchInput()
}

function railBrandLabel(brand: string): string {
  return BRAND_RAIL_LABELS[brand] ?? agentBrandLabel(brand)
}

function brandRailIcon(brand: string): string {
  return agentBrandIcon(brand) ?? agentsByBrand.value.get(brand)?.[0]?.icon ?? 'i-tabler-robot'
}

function selectRailBrand(brand: string): void {
  activeBrand.value = brand
  focusSearchInput()
}

function isBrandDraggable(brand: string): boolean {
  return !props.disabled && brand !== OTHER_BRAND
}

const brandDnd = useOrderedGroups<'rail'>({
  groups: () => ({ rail: reorderableBrandKeys.value }),
  save: (next) => {
    const merged = mergeBrandOrder(next.rail, brandOrderPref.value)
    void settingsStore.set(MODEL_PICKER_SETTING_KEYS.brandOrder, merged)
  },
  groupLabel: () => 'Providers'
})

function onBrandDragStart(event: DragEvent, brand: string): void {
  if (!isBrandDraggable(brand)) return
  brandDnd.onDragStart(event, brand)
}

function onBrandDragOver(event: DragEvent, brand: string): void {
  if (brand === OTHER_BRAND) {
    event.stopPropagation()
    brandDnd.onGroupOver(event, 'rail')
    return
  }
  const idx = reorderableBrandKeys.value.indexOf(brand)
  if (idx !== -1) brandDnd.onRowOver(event, 'rail', idx)
}

function onBrandDragEnd(): void {
  brandDnd.endDrag()
  focusSearchInput()
}

function onBrandDrop(event: DragEvent): void {
  brandDnd.onDrop(event)
  focusSearchInput()
}

function isDropTargetBefore(brand: string): boolean {
  if (brandDnd.dropGroup.value !== 'rail') return false
  if (brand === OTHER_BRAND) return brandDnd.dropIndex.value === null
  const idx = reorderableBrandKeys.value.indexOf(brand)
  return idx !== -1 && brandDnd.dropIndex.value === idx
}

function hideBrandFromRail(brand: string): void {
  if (props.disabled || !canHideBrand(brandKeys.value, brand)) return
  const nextHidden = hideBrand(hiddenBrandsPref.value, brandKeys.value, brand)
  void settingsStore.set(MODEL_PICKER_SETTING_KEYS.hiddenBrands, nextHidden)
}

function unhideBrandFromPopover(brand: string): void {
  const nextHidden = unhideBrand(hiddenBrandsPref.value, brand)
  void settingsStore.set(MODEL_PICKER_SETTING_KEYS.hiddenBrands, nextHidden)
  if (hiddenBrandKeys.value.length <= 1) {
    hiddenPopoverOpen.value = false
  }
  focusSearchInput()
}

function openManageBrands(): void {
  hiddenPopoverOpen.value = false
  open.value = false
  openSettingsAt({ section: 'providers' })
}

function enableHiddenForSearch(): void {
  showHiddenForSearch.value = true
  focusSearchInput()
}

function disableHiddenForSearch(): void {
  showHiddenForSearch.value = false
  focusSearchInput()
}

function brandContextMenuItems(brand: string): ContextMenuItem[][] {
  const reorderIdx = reorderableBrandKeys.value.indexOf(brand)
  const canMoveUp = !props.disabled && reorderIdx > 0
  const canMoveDown =
    !props.disabled && reorderIdx !== -1 && reorderIdx < reorderableBrandKeys.value.length - 1
  const canHide = !props.disabled && canHideBrand(brandKeys.value, brand)

  return [
    [
      {
        label: 'Move up',
        icon: 'i-tabler-arrow-up',
        disabled: !canMoveUp,
        onSelect: () => brandDnd.moveTo(brand, 'rail', reorderIdx - 1)
      },
      {
        label: 'Move down',
        icon: 'i-tabler-arrow-down',
        disabled: !canMoveDown,
        onSelect: () => brandDnd.moveTo(brand, 'rail', reorderIdx + 2)
      }
    ],
    [
      {
        label: `Hide ${railBrandLabel(brand)}`,
        icon: 'i-tabler-eye-off',
        disabled: !canHide,
        onSelect: () => hideBrandFromRail(brand)
      }
    ],
    [
      {
        label: 'Manage brands…',
        icon: 'i-tabler-adjustments-horizontal',
        onSelect: () => openManageBrands()
      }
    ]
  ]
}

function defaultBrand(): string | null {
  const keys = brandKeys.value
  if (!keys.length) return null
  const selected = selectedAgent.value?.brand
  if (selected && keys.includes(selected)) return selected
  return keys.find((brand) => brandAvailable(brand)) ?? keys[0]
}

function defaultRailKey(): string | null {
  if (quickCount.value > 0) return QUICK_RAIL_KEY
  return defaultBrand()
}

watch(
  open,
  (isOpen) => {
    hiddenPopoverOpen.value = false
    showHiddenForSearch.value = false
    pickedId.value = null
    if (isOpen) {
      searchTerm.value = ''
      paletteValue.value = props.selectedId ?? undefined
      highlightedId.value = null
      activeBrand.value = defaultRailKey()
      ensureLazyCatalogsLoaded()
    } else {
      highlightedId.value = null
    }
  },
  { immediate: true }
)

/**
 * Agent represented by the picker's current view (for the `#strip` tuning slot).
 * Tracks the highlighted row when it belongs to the active view, otherwise the
 * active rail brand (preferring the committed model when it's in that brand),
 * falling back to the committed model on Quick/search.
 */
const stripPreviewAgent = computed<AgentConfig | null>(() => {
  // A pick wins until the page changes: picking rebuilds the list (the active
  // row moves, Recent reorders) and UCommandPalette re-highlights row one, which
  // would flip the strip to that row's provider (Q2).
  const picked = pickedId.value ? getAgentById(pickedId.value) : undefined
  if (picked) return picked
  const highlighted = highlightedId.value ? (getAgentById(highlightedId.value) ?? null) : null
  const brand = activeBrand.value

  if (searching.value || !railVisible.value || !brand || brand === QUICK_RAIL_KEY) {
    return highlighted ?? selectedAgent.value ?? null
  }

  if (highlighted && (highlighted.brand ?? OTHER_BRAND) === brand) {
    return highlighted
  }
  if (selectedAgent.value && (selectedAgent.value.brand ?? OTHER_BRAND) === brand) {
    return selectedAgent.value
  }
  if (!brandAvailable(brand)) return null
  return brandDisplayAgents(brand)[0] ?? null
})

watch(activeBrand, () => {
  highlightedId.value = null
})

watch(searching, (isSearching) => {
  if (isSearching) {
    hiddenPopoverOpen.value = false
  } else {
    showHiddenForSearch.value = false
  }
})

/**
 * When the selected model belongs to a hidden brand and isn't already surfaced
 * in the active Quick page, show a one-line cue so the user can unhide it.
 */
const hiddenSelectedBrand = computed<string | null>(() => {
  if (searching.value || !selectedAgent.value) return null
  const brand = selectedAgent.value.brand ?? OTHER_BRAND
  if (!hiddenBrandSet.value.has(brand)) return null
  if (
    activeBrand.value === QUICK_RAIL_KEY &&
    quickLists.value.favorites.some((agent) => agent.id === selectedAgent.value?.id)
  ) {
    return null
  }
  return brand
})

function showHiddenSelectedBrand(): void {
  const brand = hiddenSelectedBrand.value
  if (!brand) return
  const nextHidden = unhideBrand(hiddenBrandsPref.value, brand)
  void settingsStore.set(MODEL_PICKER_SETTING_KEYS.hiddenBrands, nextHidden)
  activeBrand.value = brand
}

// A brand can disappear (Ollama stops, OpenRouter key removed, or hidden) while
// the popover is open — fall back rather than render an empty list.
watch(brandKeys, (keys) => {
  if (
    activeBrand.value &&
    activeBrand.value !== QUICK_RAIL_KEY &&
    !keys.includes(activeBrand.value)
  ) {
    activeBrand.value = defaultBrand()
  }
})

const quickRailItems = computed<NavigationMenuItem[][]>(() => [
  [
    {
      label: 'Quick',
      icon: 'i-tabler-star',
      active: activeBrand.value === QUICK_RAIL_KEY,
      onSelect: (event: Event) => {
        event.preventDefault()
        activeBrand.value = QUICK_RAIL_KEY
      }
    }
  ]
])

const searchPlaceholder = computed(() =>
  railVisible.value ? 'Search all models…' : 'Search models…'
)

const footerHint = computed(() => {
  if (searching.value) {
    return showHiddenForSearch.value
      ? 'Searching every provider (including hidden)'
      : 'Searching every provider'
  }
  const brand = activeBrand.value
  if (!brand) return ''
  if (brand === QUICK_RAIL_KEY) {
    const favCount = quickLists.value.favorites.length
    const recCount = quickLists.value.recent.length
    if (favCount === 0 && recCount === 0) return 'Star models for quick access'
    const parts: string[] = []
    if (favCount > 0) parts.push(`${favCount} ${favCount === 1 ? 'favorite' : 'favorites'}`)
    if (recCount > 0) parts.push(`${recCount} recent`)
    return parts.join(' · ')
  }
  const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
  if (cap && !brandAvailable(brand)) return capStore.hintFor(cap)
  if (catalogPending(brand) && lazyCatalogs.value[brand].loading)
    return `Discovering ${agentBrandLabel(brand)} models…`
  const hint = catalogHealthHint(brand)
  if (hint) return hint
  if (brandCurated(brand)) {
    const count = brandDisplayAgents(brand).length
    return `${count} featured · ${agentBrandLabel(brand)} · search for the full catalog`
  }
  const count = agentsByBrand.value.get(brand)?.length ?? 0
  const label = BRAND_RAIL_LABELS[brand] ?? agentBrandLabel(brand)
  return `${count} ${count === 1 ? 'model' : 'models'} · ${label}`
})

// ── Selection & Favorites ────────────────────────────────────────────────

function itemId(item: { id?: unknown } | string | null | undefined): string | undefined {
  if (typeof item === 'string') return item
  if (item && typeof item === 'object' && 'id' in item) return String(item.id)
  return undefined
}

function starableItemId(item: PaletteRow): string | undefined {
  const id = itemId(item)
  if (!id || id.startsWith('brand-')) return undefined
  return id
}

function isFavoriteItem(item: PaletteRow): boolean {
  const id = starableItemId(item)
  return id ? favoriteIdSet.value.has(id) : false
}

function trailingFor(
  item: { id?: unknown } | string | null | undefined
): AgentSelectorTrailingMeta | undefined {
  const id = itemId(item)
  if (!id) return undefined
  return trailingById.value.get(id)
}

function toggleFavorite(id: string): void {
  if (props.disabled || !id || id.startsWith('brand-')) return
  const nextFavorites = toggleFavoriteModel(favoriteIds.value, id)
  void settingsStore.set(MODEL_PICKER_SETTING_KEYS.favorites, nextFavorites)
}

function onPaletteHighlight(payload: { ref: HTMLElement; value: unknown } | undefined): void {
  const id = itemId(payload?.value as PaletteRow)
  highlightedId.value = id && !id.startsWith('brand-') ? id : null
}

function resolveHighlightedModelId(): string | null {
  const domEl = popoverBodyRef.value?.querySelector<HTMLElement>(
    '[role="option"][data-highlighted] [data-favorite-id]'
  )
  const domId = domEl?.getAttribute('data-favorite-id')
  if (domId && !domId.startsWith('brand-')) return domId
  return highlightedId.value
}

function onPopoverKeydown(event: KeyboardEvent): void {
  if (!open.value || props.disabled) return
  if (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'd'
  ) {
    const targetId = resolveHighlightedModelId()
    if (!targetId) return
    event.preventDefault()
    event.stopPropagation()
    toggleFavorite(targetId)
  }
}

function onPaletteSelect(value: unknown): void {
  const id = itemId(value as PaletteRow)
  // `brand-*` rows are placeholders (not installed / still loading).
  if (!id || id.startsWith('brand-') || props.listDisabled) return
  const nextRecent = recordRecentModel(recentIds.value, id)
  void settingsStore.set(MODEL_PICKER_SETTING_KEYS.recent, nextRecent)
  pickedId.value = id
  emit('select', id)
  // With a tuning strip, picking a model reveals its effort/context/mode, so the
  // sheet stays open; Escape or a click outside closes it (WS10-19).
  if (!slots.strip) open.value = false
}
</script>
