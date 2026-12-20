<template>
  <UCollapsible
    v-model:open="expanded"
    class="overflow-hidden rounded-lg border border-default bg-canvas"
    data-theme-preview-strip
  >
    <UButton
      color="neutral"
      variant="ghost"
      class="flex w-full items-center justify-between gap-2 rounded-none bg-elevated/40 px-3 py-2 text-left"
      :class="expanded ? 'border-b border-default' : ''"
      :aria-expanded="expanded"
      data-preview-toggle
    >
      <div class="flex min-w-0 items-center gap-2">
        <UIcon
          name="i-lucide-eye"
          class="size-4 shrink-0 text-muted"
        />
        <span class="text-xs font-semibold text-highlighted">Live preview</span>
        <span class="truncate type-micro text-dimmed">
          {{ themeLabel }} · {{ currentTheme.mode }}
        </span>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <UBadge
          v-for="badge in activePolishBadges"
          :key="badge"
          :label="badge"
          color="primary"
          variant="subtle"
          size="sm"
        />
        <UBadge
          v-if="activePolishBadges.length === 0"
          label="Flat"
          color="neutral"
          variant="soft"
          size="sm"
        />
        <UIcon
          :name="expanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
          class="size-4 shrink-0 text-muted"
        />
      </div>
    </UButton>

    <template #content>
      <div class="grid grid-cols-1 gap-2.5 p-3 md:grid-cols-3">
        <!-- Tile 1: Controls & Active Panel Border -->
        <div
          class="fx-panel space-y-2.5 rounded-md border border-accented bg-default p-2.5"
          data-preview-tile="controls"
        >
          <div class="flex items-center justify-between gap-2 type-micro text-dimmed">
            <span class="font-medium text-muted">Controls</span>
            <span>Active border</span>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <UButton
              color="primary"
              variant="solid"
              size="xs"
              label="Primary"
            />
            <UButton
              color="neutral"
              variant="subtle"
              size="xs"
              label="Subtle"
            />
            <UButton
              color="neutral"
              variant="outline"
              size="xs"
              label="Outline"
            />
          </div>

          <UInput
            v-model="sampleInput"
            size="xs"
            icon="i-lucide-search"
            placeholder="Focus to test ring…"
            aria-label="Preview search input"
            class="w-full"
          />

          <div class="flex flex-wrap items-center gap-1">
            <UBadge
              label="Primary"
              color="primary"
              variant="subtle"
              size="sm"
            />
            <UBadge
              label="Success"
              color="success"
              variant="subtle"
              size="sm"
            />
            <UBadge
              label="Warning"
              color="warning"
              variant="subtle"
              size="sm"
            />
            <UBadge
              label="Error"
              color="error"
              variant="subtle"
              size="sm"
            />
          </div>

          <UTabs
            v-model="sampleTab"
            :items="PREVIEW_TABS"
            :content="false"
            variant="pill"
            color="neutral"
            size="xs"
            class="w-full"
          />
        </div>

        <!-- Tile 2: Mini Chat Card & Glass Overlay -->
        <div
          class="fx-panel flex flex-col justify-between gap-2 rounded-md border border-default bg-default p-2.5"
          data-preview-tile="chat"
        >
          <div class="flex items-center justify-between gap-2 type-micro text-dimmed">
            <span class="font-medium text-muted">Chat turn</span>
            <span>Inactive border</span>
          </div>

          <div class="space-y-1.5">
            <div class="ms-4 rounded-md bg-elevated px-2 py-1 type-micro text-highlighted">
              Refine borders and contrast.
            </div>
            <div
              class="chat-card fx-card space-y-1 rounded-md border border-default bg-elevated/60 px-2.5 py-2"
            >
              <div class="flex items-center gap-1.5">
                <UIcon
                  name="i-lucide-sparkles"
                  class="size-3.5 shrink-0 text-primary"
                />
                <span class="type-micro font-medium text-highlighted">Assistant</span>
                <UBadge
                  label="Live"
                  color="info"
                  variant="soft"
                  size="sm"
                />
              </div>
              <p class="type-micro text-muted">
                Token edits repaint surfaces, rims, and chat cards right away.
              </p>
            </div>
          </div>

          <div
            class="relative overflow-hidden rounded-md border border-default bg-primary/20 p-1.5"
          >
            <span
              class="pointer-events-none absolute -end-2 -top-2 size-10 rounded-full bg-secondary/40"
              aria-hidden="true"
            />
            <div
              class="fx-overlay relative rounded border border-default bg-elevated/80 px-2 py-1 type-micro text-default"
            >
              Overlay · Glass layer
            </div>
          </div>
        </div>

        <!-- Tile 3: 4-Line Syntax Snippet & Border Pair -->
        <div
          class="fx-panel flex flex-col justify-between gap-2 rounded-md border border-default bg-default p-2.5"
          data-preview-tile="code"
        >
          <div class="flex items-center justify-between gap-2 type-micro text-dimmed">
            <span class="font-medium text-muted">Syntax & borders</span>
            <span class="truncate">{{ syntaxPaletteLabel }}</span>
          </div>

          <pre
            class="chat-card-pre overflow-x-auto rounded-md border border-default bg-muted/60 px-2.5 py-2 font-mono type-micro leading-relaxed"
            data-preview-syntax
          ><code class="block"><span :style="{ color: syntaxColors.comment }">// Live theme preview</span>
<span :style="{ color: syntaxColors.keyword }">const</span> <span :style="{ color: syntaxColors.variable }">radius</span><span :style="{ color: syntaxColors.punctuation }">:</span> <span :style="{ color: syntaxColors.type }">number</span> <span :style="{ color: syntaxColors.operator }">=</span> <span :style="{ color: syntaxColors.number }">8</span>
<span :style="{ color: syntaxColors.keyword }">export function</span> <span :style="{ color: syntaxColors.function }">apply</span><span :style="{ color: syntaxColors.punctuation }">(</span><span :style="{ color: syntaxColors.variable }">id</span><span :style="{ color: syntaxColors.punctuation }">:</span> <span :style="{ color: syntaxColors.type }">string</span><span :style="{ color: syntaxColors.punctuation }">) {</span>
  <span :style="{ color: syntaxColors.keyword }">return</span> <span :style="{ color: syntaxColors.function }">format</span><span :style="{ color: syntaxColors.punctuation }">(</span><span :style="{ color: syntaxColors.variable }">id</span><span :style="{ color: syntaxColors.punctuation }">,</span> <span :style="{ color: syntaxColors.variable }">radius</span><span :style="{ color: syntaxColors.punctuation }">) }</span></code></pre>

          <div class="grid grid-cols-2 gap-1.5">
            <div
              class="rounded border border-primary/60 bg-elevated px-2 py-0.5 text-center type-micro text-highlighted"
            >
              Active
            </div>
            <div
              class="rounded border border-default bg-default px-2 py-0.5 text-center type-micro text-muted"
            >
              Inactive
            </div>
          </div>
        </div>
      </div>
    </template>
  </UCollapsible>
</template>

<script setup lang="ts">
import type { TabsItem } from '@nuxt/ui'
import { computed, ref } from 'vue'
import { findTheme } from '@shared/theme'
import { resolveRoleColors } from '@renderer/codemirror/theme/roles'
import { resolveVariant } from '@renderer/codemirror/theme/selection'
import { currentTheme } from '@renderer/composables/useThemeSync'
import { useSettingsStore } from '@renderer/stores/settings'
import { POLISH_KEYS } from '@renderer/theme/polish'

const PREVIEW_TABS: TabsItem[] = [
  { value: 'ui', label: 'UI' },
  { value: 'chat', label: 'Chat' },
  { value: 'code', label: 'Code' }
]

const settingsStore = useSettingsStore()

const expanded = ref(true)
const sampleInput = ref('Search tokens')
const sampleTab = ref('ui')

const themeLabel = computed(
  () => findTheme(currentTheme.value.themeId)?.label ?? currentTheme.value.themeId
)

const activePolishBadges = computed(() => {
  const badges: string[] = []
  if (settingsStore.get(POLISH_KEYS.depth)) badges.push('Depth')
  if (settingsStore.get(POLISH_KEYS.sheen)) badges.push('Sheen')
  if (settingsStore.get(POLISH_KEYS.glass)) badges.push('Glass')
  return badges
})

const syntaxPaletteLabel = computed(() => settingsStore.get('editor.syntaxPalette'))

const syntaxColors = computed(() =>
  resolveRoleColors(
    settingsStore.get('editor.syntaxPalette'),
    resolveVariant(currentTheme.value.mode, settingsStore.get('theme.darkSurface'))
  )
)
</script>
