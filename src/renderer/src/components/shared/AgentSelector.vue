<template>
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="{ align: 'start', sideOffset: 4 }"
    :ui="{ content: 'w-[min(22rem,calc(100vw-2rem))] p-0 overflow-hidden' }"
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
        :icon="selectedIcon"
        :label="selectedLabel"
        trailing-icon="i-lucide-chevron-down"
        :variant="variant"
        :color="color"
        :size="size"
        :disabled="disabled"
        :class="block ? 'w-full justify-between' : undefined"
      />
    </slot>

    <template #content>
      <UCommandPalette
        v-model="paletteValue"
        v-model:search-term="searchTerm"
        :groups="groups"
        :disabled="disabled"
        placeholder="Search models…"
        value-key="id"
        preserve-group-order
        :fuse="{
          fuseOptions: {
            ignoreLocation: true,
            threshold: 0.2,
            keys: ['label', 'suffix', 'keywords']
          },
          resultLimit: 40,
          matchAllWhenSearchEmpty: true
        }"
        :ui="{
          root: 'min-h-0',
          input: '[&>input]:text-sm',
          viewport: 'max-h-72'
        }"
        @update:model-value="onPaletteSelect"
      >
        <template #item-trailing="{ item }">
          <AgentSelectorTrailing
            :meta="trailingFor(item)"
            :selected="itemId(item) === selectedId"
          />
        </template>

        <template #empty>
          <div class="flex flex-col items-center justify-center py-6 gap-1 text-muted">
            <UIcon
              name="i-lucide-search-x"
              class="size-5"
            />
            <span class="text-sm">No models match</span>
          </div>
        </template>
      </UCommandPalette>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { BRAND_CAPABILITY, CAPABILITY_META } from '@shared/capabilities'
import type { AgentConfig } from '@renderer/types'
import AgentSelectorTrailing, {
  type AgentSelectorBadge,
  type AgentSelectorTrailingMeta
} from './AgentSelectorTrailing.vue'

type AgentBrand = NonNullable<AgentConfig['brand']>

interface AgentPaletteItem extends CommandPaletteItem {
  id: string
  keywords?: string
}

const BRAND_LABELS: Record<string, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  ollama: 'Ollama',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  kimi: 'Kimi'
}

/** Stable provider order in the palette. */
const BRAND_ORDER: string[] = [
  'claude',
  'openai',
  'cursor',
  'ollama',
  'openrouter',
  'kimi',
  'other'
]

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
  }>(),
  {
    selectedId: null,
    disabled: false,
    size: 'sm',
    variant: 'ghost',
    color: 'neutral',
    block: false
  }
)

const emit = defineEmits<{
  select: [id: string]
}>()

const { agents, getAgentById, isAgentAvailable } = useAgentConfig()

// Open state is a model so a parent (e.g. a keyboard shortcut in
// AgentSelectorBar) can pop the picker without a mouse; defaults closed for the
// many callers that drive it purely via its trigger button.
const open = defineModel<boolean>('open', { default: false })
const searchTerm = ref('')
const paletteValue = ref<string | undefined>(undefined)

watch(
  () => props.selectedId,
  (id) => {
    paletteValue.value = id ?? undefined
  },
  { immediate: true }
)

watch(open, (isOpen) => {
  if (isOpen) {
    searchTerm.value = ''
    paletteValue.value = props.selectedId ?? undefined
  }
})

const filteredAgents = computed(() => {
  if (!props.brands?.length) return agents.value
  const allowed = new Set(props.brands)
  return agents.value.filter((agent) => agent.brand && allowed.has(agent.brand))
})

const selectedAgent = computed(() =>
  props.selectedId ? getAgentById(props.selectedId) : undefined
)

const selectedIcon = computed(() => selectedAgent.value?.icon ?? 'i-lucide-bot')

const selectedLabel = computed(() => {
  if (selectedAgent.value) return selectedAgent.value.label
  if (props.brands?.length === 1) {
    const brand = props.brands[0]
    return `Select ${BRAND_LABELS[brand] ?? brand} model`
  }
  return 'Select agent'
})

function brandAvailable(brand: string): boolean {
  const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
  if (!cap) return true
  const sample = filteredAgents.value.find((a) => a.brand === brand)
  return sample ? isAgentAvailable(sample) : true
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
      icon: 'i-lucide-eye',
      tooltip: 'Vision / image input'
    })
  }

  const tools =
    cap?.supportsToolUse ??
    agent.supportsToolUse ??
    (agent.brand === 'ollama' || agent.brand === 'openrouter' || agent.brand === 'kimi'
      ? false
      : agent.brand != null)
  if (tools) {
    badges.push({
      key: 'tools',
      icon: 'i-lucide-wrench',
      tooltip: 'Tool use'
    })
  }

  const effort = cap?.supportsReasoningEffort ?? agent.supportsEffort ?? false
  if (effort) {
    badges.push({
      key: 'effort',
      icon: 'i-lucide-brain',
      tooltip: 'Adjustable reasoning effort'
    })
  }

  return badges
}

function sortBrands(brands: string[]): string[] {
  return [...brands].sort((a, b) => {
    const ai = BRAND_ORDER.indexOf(a)
    const bi = BRAND_ORDER.indexOf(b)
    return (ai === -1 ? BRAND_ORDER.length : ai) - (bi === -1 ? BRAND_ORDER.length : bi)
  })
}

const trailingById = computed(() => {
  const map = new Map<string, AgentSelectorTrailingMeta>()
  for (const agent of filteredAgents.value) {
    map.set(agent.id, {
      badges: capabilityBadges(agent),
      metered: !!agent.metered,
      available: isAgentAvailable(agent)
    })
  }
  for (const brand of Object.keys(BRAND_LABELS)) {
    const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
    if (cap && !brandAvailable(brand)) {
      map.set(`brand-${brand}-unavailable`, {
        badges: [],
        metered: false,
        available: false,
        unavailableHint: CAPABILITY_META[cap].hint
      })
    }
  }
  return map
})

const groups = computed((): CommandPaletteGroup<AgentPaletteItem>[] => {
  const byBrand = new Map<string, AgentConfig[]>()
  for (const agent of filteredAgents.value) {
    const brand = agent.brand ?? 'other'
    const list = byBrand.get(brand) ?? []
    list.push(agent)
    byBrand.set(brand, list)
  }

  return sortBrands(Array.from(byBrand.keys())).map((brand) => {
    const brandAgents = byBrand.get(brand) ?? []
    const brandLabel = BRAND_LABELS[brand] ?? brand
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
            icon: brandAgents[0]?.icon ?? 'i-lucide-bot',
            disabled: true,
            keywords: `${brandLabel} not installed`
          }
        ]
      }
    }

    return {
      id: `brand-${brand}`,
      label: brandLabel,
      items: brandAgents.map(
        (agent): AgentPaletteItem => ({
          id: agent.id,
          label: agent.label,
          icon: agent.icon ?? 'i-lucide-bot',
          suffix: brandLabel,
          active: agent.id === props.selectedId,
          keywords: [agent.label, brandLabel, agent.model, agent.id].filter(Boolean).join(' ')
        })
      )
    }
  })
})

function itemId(item: { id?: unknown } | string | null | undefined): string | undefined {
  if (typeof item === 'string') return item
  if (item && typeof item === 'object' && 'id' in item) return String(item.id)
  return undefined
}

function trailingFor(
  item: { id?: unknown } | string | null | undefined
): AgentSelectorTrailingMeta | undefined {
  const id = itemId(item)
  if (!id) return undefined
  return trailingById.value.get(id)
}

function onPaletteSelect(value: unknown): void {
  const id =
    typeof value === 'string'
      ? value
      : value && typeof value === 'object' && 'id' in value
        ? String((value as { id: unknown }).id)
        : undefined
  if (!id || id.endsWith('-unavailable')) return
  emit('select', id)
  open.value = false
}
</script>
