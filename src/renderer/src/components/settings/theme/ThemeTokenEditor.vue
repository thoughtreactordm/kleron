<template>
  <section
    class="flex h-full min-h-0 flex-col"
    aria-label="Theme tokens"
  >
    <header class="flex shrink-0 flex-col gap-2 border-b border-default px-4 py-3">
      <div class="flex items-center gap-2">
        <UInput
          v-model="query"
          icon="i-lucide-search"
          size="sm"
          class="min-w-0 flex-1"
          placeholder="Search tokens by name, description, or keyword"
          aria-label="Search theme tokens"
          spellcheck="false"
        />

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

      <p class="type-micro text-dimmed">
        Editing
        <span class="text-muted">{{ themeLabel }}</span>
        in
        <span class="text-muted">{{ currentTheme.mode }}</span>
        mode. Overrides sit on top of whichever theme and mode are showing, and are kept when you
        switch away.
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
      class="min-h-0 flex-1 overflow-y-auto"
      role="list"
      aria-label="Theme tokens"
    >
      <div
        v-if="catalog.rows.length === 0"
        class="px-4 py-10 text-center type-supporting text-dimmed"
      >
        <template v-if="overriddenOnly && query.trim().length === 0">
          Nothing is overridden. Every token is the theme's own.
        </template>
        <template v-else>
          Nothing matches “{{ query.trim() }}”. Search runs over names, descriptions, keywords and
          custom property names.
        </template>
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
import { useMediaQuery } from '@vueuse/core'
import { computed, ref } from 'vue'
import TokenEditorRow from './TokenEditorRow.vue'
import { buildTokenRows, groupTokenIds } from './tokenRows'
import { currentTheme } from '@renderer/composables/useThemeSync'
import {
  CONTRAST_PAIRS,
  findContrastFailures,
  findTheme,
  withOverride,
  withoutOverride,
  type ContrastFinding,
  type RampSpec,
  type ThemeOverrides
} from '@shared/theme'

/**
 * The token editor — everything `theme.overrides` means to a user.
 *
 * Two things are worth knowing about how it works, because neither is visible
 * in the markup:
 *
 * 1. **There is no apply button and no preview mode, and building one would be
 *    a bug.** The settings store is reactive and `useThemeSync` watches
 *    `theme.overrides`, so writing an override repaints on the next tick.
 *    Preview is not a feature here; it is the absence of one.
 * 2. **Effective values are read from the painted theme, not resolved again.**
 *    `currentTheme` is what is on screen — including the theme's own ramp where
 *    an override failed, and including the reduced-motion clamp. A second
 *    resolution here could disagree with the window behind the dialog, and the
 *    user would have no way to tell which was lying.
 */
const props = defineProps<{
  modelValue: ThemeOverrides
  disabled?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [ThemeOverrides] }>()

const query = ref('')
const overriddenOnly = ref(false)

const resolved = computed(() => currentTheme.value.resolved)
const tokens = computed(() => resolved.value.tokens)
const unknownIds = computed(() => resolved.value.unknown)
const unresolved = computed(() => new Set(resolved.value.unresolved))

const themeLabel = computed(
  () => findTheme(currentTheme.value.themeId)?.label ?? currentTheme.value.themeId
)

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
 * No confirmation. This clears one key, every row it clears is on screen with
 * its own revert beside it, and the count in the label says exactly how much is
 * about to go.
 */
function revertEverything(): void {
  if (catalog.value.overridden === 0 && unknownIds.value.length === 0) return
  emit('update:modelValue', {})
}

const storedCount = computed(() => Object.keys(props.modelValue).length)
</script>
