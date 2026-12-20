<template>
  <section
    class="flex flex-col overflow-hidden rounded-lg border border-default bg-default"
    aria-label="Theme tokens"
  >
    <header class="flex shrink-0 flex-col gap-2 border-b border-default px-4 py-3">
      <div class="flex flex-wrap items-center gap-2">
        <UInput
          v-model="query"
          icon="i-lucide-search"
          size="sm"
          class="min-w-48 flex-1"
          placeholder="Search tokens by name, description, or keyword"
          aria-label="Search theme tokens"
          spellcheck="false"
        >
          <template
            v-if="query.length > 0"
            #trailing
          >
            <UButton
              color="neutral"
              variant="link"
              size="xs"
              icon="i-lucide-x"
              aria-label="Clear token search"
              @click="query = ''"
            />
          </template>
        </UInput>

        <UTooltip text="Show only the tokens you have overridden">
          <UButton
            :color="overriddenOnly ? 'primary' : 'neutral'"
            :variant="overriddenOnly ? 'soft' : 'ghost'"
            size="xs"
            icon="i-lucide-filter"
            :label="`Yours (${catalog.overridden})`"
            :aria-pressed="overriddenOnly"
            class="shrink-0"
            @click="overriddenOnly = !overriddenOnly"
          />
        </UTooltip>

        <UTooltip
          v-if="storedCount > 0"
          text="Drop every override and go back to the theme as it ships"
        >
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-lucide-rotate-ccw"
            :label="`Revert all (${storedCount})`"
            class="shrink-0"
            @click="revertEverything"
          />
        </UTooltip>
      </div>

      <UTabs
        :model-value="activeGroup"
        :items="categoryTabs"
        :content="false"
        variant="link"
        color="primary"
        size="xs"
        :ui="{ list: 'overflow-x-auto border-b-0 -mx-1 px-1', trigger: 'shrink-0' }"
        @update:model-value="onSelectCategory"
      />

      <div
        v-if="isCrossCategoryFilter"
        class="flex items-center justify-between gap-2 type-micro text-muted"
      >
        <span>Showing matches across all categories</span>
        <UButton
          color="neutral"
          variant="link"
          size="xs"
          label="Clear filter"
          class="shrink-0 p-0"
          @click="clearFilters"
        />
      </div>

      <p class="type-micro text-dimmed">
        Editing
        <span class="text-muted">{{ themeLabel }}</span>
        in
        <span class="text-muted">{{ currentTheme.mode }}</span>
        mode. Changes apply live to the app and preview.
        <template v-if="desktopSynced">
          Your desktop supplies colors; other overrides still apply.
        </template>
      </p>

      <p
        v-if="systemReducedMotion"
        class="type-micro text-warning"
      >
        Your system asks for reduced motion, so transition timing is held at zero whatever is set
        here. The values are kept and will apply if that preference changes.
      </p>
    </header>

    <div
      class="max-h-[32rem] overflow-y-auto divide-y divide-default/40"
      role="list"
      aria-label="Theme tokens"
    >
      <div
        v-if="catalog.rows.length === 0"
        class="flex flex-col items-center gap-2 px-4 py-10 text-center type-supporting text-dimmed"
      >
        <p v-if="overriddenOnly && query.trim().length === 0">
          Nothing is overridden. Every token is the theme's own.
        </p>
        <p v-else>
          Nothing matches “{{ query.trim() }}”. Search runs over names, descriptions, keywords and
          custom property names.
        </p>
        <UButton
          v-if="isCrossCategoryFilter"
          color="neutral"
          variant="soft"
          size="xs"
          label="Clear filter"
          @click="clearFilters"
        />
      </div>

      <TokenEditorRow
        v-for="row in catalog.rows"
        v-else
        :key="row.key"
        :row="row"
        :tokens="tokens"
        :overrides="modelValue"
        :warnings="warningsById.get(row.key)"
        :unresolved="unresolved.has(row.key)"
        :disabled="disabled"
        role="listitem"
        class="min-h-15"
        @set="set"
        @revert="revert"
        @revert-group="revertGroup"
      />
    </div>

    <!--
      The contrast summary is a count, not a gatekeeper. Refusing the write would
      make a deliberately low-contrast theme unauthorable, and a footer that said
      "cannot save" would be that refusal wearing a friendlier hat.
    -->
    <footer
      class="flex shrink-0 items-center gap-2 border-t border-default px-4 py-2 type-micro"
      aria-live="polite"
    >
      <template v-if="findings.length > 0">
        <UIcon
          name="i-lucide-contrast"
          class="size-4 shrink-0 text-warning"
        />
        <span class="min-w-0 flex-1 truncate text-warning">
          {{ findings.length }}
          {{ findings.length === 1 ? 'pairing is' : 'pairings are' }}
          under WCAG AA — {{ findings.map((finding) => finding.pair.where).join('; ') }}.
        </span>
      </template>
      <template v-else>
        <UIcon
          name="i-lucide-check"
          class="size-4 shrink-0 text-success"
        />
        <span class="min-w-0 flex-1 truncate text-muted">
          Every checked pairing meets WCAG 2.1 AA.
        </span>
      </template>

      <span class="shrink-0 text-dimmed">
        {{ catalog.matched }} {{ catalog.matched === 1 ? 'row' : 'rows' }}
        <template v-if="catalog.filtered">shown</template>
      </span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import type { TabsItem } from '@nuxt/ui'
import { useMediaQuery } from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import TokenEditorRow from './TokenEditorRow.vue'
import { ORPHAN_GROUP_ID, buildTokenRows, countOverridesByGroup, groupTokenIds } from './tokenRows'
import { currentTheme } from '@renderer/composables/useThemeSync'
import {
  CONTRAST_PAIRS,
  TOKEN_GROUPS,
  findContrastFailures,
  findTheme,
  withOverride,
  withoutOverride,
  type ContrastFinding,
  type RampSpec,
  type ThemeOverrides
} from '@shared/theme'

/**
 * The inline categorized token editor — everything `theme.overrides` means to a user.
 *
 * Two things are worth knowing about how it works, because neither is visible
 * in the markup:
 *
 * 1. **There is no apply button and no preview mode, and building one would be
 *    a bug.** The settings store is reactive and `useThemeSync` watches
 *    `theme.overrides`, so writing an override repaints on the next tick.
 * 2. **Effective values are read from the painted theme, not resolved again.**
 *    `currentTheme` is what is on screen — including the theme's own ramp where
 *    an override failed, and including the reduced-motion clamp.
 */
const props = defineProps<{
  modelValue: ThemeOverrides
  disabled?: boolean
  desktopSynced?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [ThemeOverrides] }>()

const query = ref('')
const overriddenOnly = ref(false)
const activeGroup = ref<string>(TOKEN_GROUPS[0].id)

const resolved = computed(() => currentTheme.value.resolved)
const tokens = computed(() => resolved.value.tokens)
const unknownIds = computed(() => resolved.value.unknown)
const unresolved = computed(() => new Set(resolved.value.unresolved))

const themeLabel = computed(
  () => findTheme(currentTheme.value.themeId)?.label ?? currentTheme.value.themeId
)

watch(unknownIds, (ids) => {
  if (activeGroup.value === ORPHAN_GROUP_ID && ids.length === 0) {
    activeGroup.value = TOKEN_GROUPS[0].id
  }
})

const overridesByGroup = computed(() => countOverridesByGroup(props.modelValue, unknownIds.value))

const categoryTabs = computed<TabsItem[]>(() => {
  const tabs: TabsItem[] = TOKEN_GROUPS.map((group) => {
    const count = overridesByGroup.value[group.id] ?? 0
    return {
      value: group.id,
      label: group.label,
      badge:
        count > 0
          ? { label: String(count), color: 'primary' as const, variant: 'subtle' as const }
          : undefined
    }
  })
  if (unknownIds.value.length > 0) {
    tabs.push({
      value: ORPHAN_GROUP_ID,
      label: 'Not in this theme',
      badge: {
        label: String(overridesByGroup.value[ORPHAN_GROUP_ID] ?? unknownIds.value.length),
        color: 'warning' as const,
        variant: 'subtle' as const
      }
    })
  }
  return tabs
})

const isCrossCategoryFilter = computed(() => query.value.trim().length > 0 || overriddenOnly.value)

function onSelectCategory(next: string | number): void {
  activeGroup.value = String(next)
  if (isCrossCategoryFilter.value) {
    clearFilters()
  }
}

function clearFilters(): void {
  query.value = ''
  overriddenOnly.value = false
}

/**
 * Which tokens the user has moved, which is also what `findContrastFailures`
 * uses to apportion blame. A pairing that was already short before they touched
 * anything is the theme's problem, not theirs, and the finding says so.
 */
const changed = computed(() => new Set(Object.keys(props.modelValue)))

const findings = computed(() => findContrastFailures(tokens.value, CONTRAST_PAIRS, changed.value))

/**
 * A finding names two tokens and either could be the one to fix, so it is filed
 * under both. Blamed rows come first, so the row the user just changed shows its
 * own consequence rather than a warning about a token they have not opened.
 */
const warningsById = computed(() => {
  const byToken = new Map<string, ContrastFinding[]>()
  for (const finding of findings.value) {
    for (const id of [finding.pair.foreground, finding.pair.background]) {
      const list = byToken.get(id) ?? []
      if (finding.blame === id) list.unshift(finding)
      else list.push(finding)
      byToken.set(id, list)
    }
  }
  return byToken
})

const catalog = computed(() =>
  buildTokenRows({
    overrides: props.modelValue,
    unknown: unknownIds.value,
    groupId: isCrossCategoryFilter.value ? null : activeGroup.value,
    query: query.value,
    overriddenOnly: overriddenOnly.value
  })
)

/**
 * Said on the surface that would otherwise look broken. Motion tokens are
 * clamped after overrides, so a user who sets a duration here and sees nothing
 * move is looking at an accessibility preference working correctly.
 */
const systemReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

function set(id: string, value: string | RampSpec): void {
  emit('update:modelValue', withOverride(props.modelValue, id, value))
}

/**
 * `withoutOverride` returns the same object when there was nothing to remove,
 * so reverting a token that was never overridden does not spend a write.
 */
function revert(id: string): void {
  const next = withoutOverride(props.modelValue, id)
  if (next !== props.modelValue) emit('update:modelValue', next)
}

function revertGroup(groupId: string): void {
  let next = props.modelValue
  for (const id of groupTokenIds(groupId, props.modelValue, unknownIds.value)) {
    next = withoutOverride(next, id)
  }
  if (next !== props.modelValue) emit('update:modelValue', next)
}

/*
 * No confirmation. This clears one key, every row it clears is reachable with
 * its own revert beside it, and the count in the label says exactly how much is
 * about to go.
 */
function revertEverything(): void {
  if (storedCount.value === 0) return
  emit('update:modelValue', {})
}

const storedCount = computed(() => Object.keys(props.modelValue).length)
</script>
