<template>
  <section class="flex min-w-0 flex-col rounded-xl border border-default bg-elevated/40">
    <!-- Variant header -->
    <header class="flex items-start justify-between gap-2 border-b border-default px-3.5 py-2.5">
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <span class="type-micro font-medium text-primary">{{ variant.optionLabel }}</span>
          <UBadge
            :label="`${totalRailPx}px total`"
            color="neutral"
            variant="subtle"
            size="xs"
          />
        </div>
        <h2 class="type-item-title truncate text-highlighted">{{ variant.title }}</h2>
        <p class="type-micro truncate text-muted">{{ variant.subtitle }}</p>
      </div>
    </header>

    <!-- Geometry measurement bar (Option 3 inspector) -->
    <div
      v-if="showGuides"
      class="flex items-center border-b border-dashed border-default bg-canvas/80 px-2 py-1 text-[11px] font-mono tabular-nums text-muted"
    >
      <div
        class="flex shrink-0 items-center justify-center rounded bg-primary/10 px-1 py-0.5 text-primary"
        :style="{ width: `${variant.railWidthPx}px` }"
      >
        {{ variant.railWidthPx }}px
      </div>
      <div
        v-if="showDockviewRail"
        class="flex shrink-0 items-center justify-center rounded bg-accented/60 px-1 py-0.5 text-toned"
        :style="{ width: `${DOCKVIEW_COLLAPSED_RAIL_PX}px` }"
      >
        {{ DOCKVIEW_COLLAPSED_RAIL_PX }}
      </div>
      <span class="ms-2 truncate text-dimmed">
        avatar {{ variant.avatarSize }}px ·
        {{ variant.avatarBadge === false ? 'portrait' : 'badge' }}
      </span>
    </div>

    <!-- Real TopMenu bar (h-[2.2rem] = 35.2px) + SpacesStrip + Dockview rail + workspace card -->
    <div class="relative flex flex-col overflow-hidden bg-canvas">
      <!-- TopMenu bar -->
      <div
        class="relative z-20 flex h-[2.2rem] shrink-0 items-center bg-canvas"
        :class="logoAlignment === 'current' ? 'gap-2 px-2' : 'pe-2'"
      >
        <!-- Logo cell: aligned to strip width when open; optionally slides back to w-13 (x=26px) in lockstep when hidden -->
        <div
          class="flex h-full shrink-0 items-center justify-center transition-[width] duration-200 ease-out"
          :class="[logoCellClass, showGuides && 'ring-1 ring-inset ring-primary/40']"
        >
          <UTooltip
            :text="stripOpen ? 'Spaces (click to hide strip)' : 'Spaces (click to show strip)'"
            :content="{ side: 'bottom' }"
          >
            <UButton
              color="neutral"
              variant="link"
              aria-label="Spaces"
              class="h-full w-9 justify-center rounded-lg p-0 text-primary hover:text-primary active:text-primary"
              :class="logoDrop ? 'items-start pt-[6px]' : 'items-center'"
              @click="stripOpen = !stripOpen"
            >
              <span
                class="flex origin-top transition-transform duration-200 ease-out will-change-transform"
                :style="logoTransformStyle"
              >
                <Logo
                  :width="logoSize"
                  :height="logoSize"
                />
              </span>
            </UButton>
          </UTooltip>
        </div>

        <!-- Top menu items (Spaces, File, Edit, View) matching TopMenu.vue -->
        <div class="flex min-w-0 items-center overflow-hidden">
          <UButton
            v-for="item in TOP_MENU_ITEMS"
            :key="item"
            :label="item"
            color="neutral"
            variant="ghost"
            size="sm"
            :ui="{ label: 'font-light text-xs' }"
            class="shrink-0"
          />
        </div>

        <!-- Right-side compact mode/settings chrome hint -->
        <div class="ms-auto flex shrink-0 items-center gap-0.5 text-muted">
          <UIcon
            name="i-lucide-settings"
            class="size-3.5"
          />
        </div>
      </div>

      <!-- Vertical centre-axis guide line (Option 3 + logo alignment check) -->
      <div
        v-if="showGuides"
        class="pointer-events-none absolute inset-y-0 z-30 border-l border-dashed border-primary/70"
        :style="{ left: `${logoCenterPx}px` }"
        aria-hidden="true"
      />

      <!-- Below TopMenu: SpacesStrip + Dockview collapsed edge rail + workspace card -->
      <div class="relative flex h-[520px] overflow-hidden bg-canvas">
        <!-- Real SpacesStrip layout geometry (smooth width collapse matching App.vue) -->
        <div
          class="shrink-0 overflow-hidden transition-[width] duration-200 ease-out"
          :class="stripOpen ? variant.railWidthClass : 'w-0'"
        >
          <nav
            :aria-label="`Spaces (${variant.title})`"
            class="relative flex h-full flex-col items-center gap-1.5 bg-canvas pb-2 transition-[padding] duration-200"
            :class="[
              variant.railWidthClass,
              isDropped ? 'pt-3.5' : 'pt-2',
              showGuides && 'ring-1 ring-inset ring-primary/35'
            ]"
          >
            <!-- Hub button with real UTooltip -->
            <UTooltip
              text="Hub"
              :content="{ side: 'right' }"
            >
              <UButton
                aria-label="Hub"
                color="neutral"
                variant="ghost"
                class="justify-center p-0"
                :class="variant.spaceButtonClass"
              >
                <HubGlyph :class="variant.hubGlyphClass" />
              </UButton>
            </UTooltip>

            <div
              class="my-0.5 border-t border-default"
              :class="variant.dividerClass"
              aria-hidden="true"
            />

            <!-- Pinned spaces -->
            <div class="flex flex-col items-center gap-1.5">
              <UChip
                v-for="space in pinnedSpaces"
                :key="space.id"
                :show="space.live && spaceChipStatus(space) !== 'idle'"
                :color="spaceChipStatus(space) === 'needs-you' ? 'warning' : 'success'"
                size="sm"
                position="top-right"
                inset
                :ui="{ base: 'ring-0 forced-color-adjust-none' }"
              >
                <UTooltip
                  :text="space.name"
                  :content="{ side: 'right' }"
                >
                  <UButton
                    :aria-label="space.name"
                    color="neutral"
                    variant="ghost"
                    class="justify-center p-0"
                    :class="[variant.spaceButtonClass, spaceTileClass(space)]"
                  >
                    <SpaceMark
                      :space="space"
                      :size="variant.spaceMarkSize"
                    />
                  </UButton>
                </UTooltip>
              </UChip>
            </div>

            <div
              class="my-0.5 border-t border-default"
              :class="variant.dividerClass"
              aria-hidden="true"
            />

            <!-- Unpinned spaces -->
            <div class="flex flex-col items-center gap-1.5">
              <UChip
                v-for="space in unpinnedSpaces"
                :key="space.id"
                :show="false"
                size="sm"
                position="top-right"
                inset
              >
                <UTooltip
                  :text="space.name"
                  :content="{ side: 'right' }"
                >
                  <UButton
                    :aria-label="space.name"
                    color="neutral"
                    variant="ghost"
                    class="justify-center p-0"
                    :class="[variant.spaceButtonClass, spaceTileClass(space)]"
                  >
                    <SpaceMark
                      :space="space"
                      :size="variant.spaceMarkSize"
                    />
                  </UButton>
                </UTooltip>
              </UChip>
            </div>

            <div class="flex-1" />

            <div
              class="my-0.5 border-t border-default"
              :class="variant.dividerClass"
              aria-hidden="true"
            />

            <!-- Familiar tiles with real FamiliarAvatar, UChip, and interactive hover-peek geometry -->
            <div class="flex flex-col items-center gap-1.5">
              <UChip
                v-for="fam in displayedFamiliars"
                :key="fam.id"
                :show="
                  activePeekId !== fam.id && (fam.state === 'working' || fam.state === 'needs-you')
                "
                :text="fam.state === 'needs-you' ? fam.askCount : undefined"
                :color="fam.state === 'needs-you' ? 'warning' : 'success'"
                :size="fam.state === 'needs-you' ? 'xl' : 'sm'"
                position="top-right"
                inset
                :ui="{ base: 'ring-0 forced-color-adjust-none' }"
              >
                <UButton
                  :aria-label="`${fam.name}, ${fam.doing}`"
                  color="neutral"
                  variant="ghost"
                  class="justify-center p-0 transition-[box-shadow,background-color,opacity]"
                  :class="[
                    variant.familiarButtonClass,
                    fam.state === 'asleep' && activePeekId !== fam.id && 'opacity-50',
                    activePeekId === fam.id && 'bg-default ring-1 ring-primary/50 shadow-sm',
                    showGuides && 'outline outline-1 outline-dashed outline-warning/50'
                  ]"
                  @pointerenter="hoverPeekId = fam.id"
                  @pointerleave="hoverPeekId = null"
                  @click="pinnedPeekId = pinnedPeekId === fam.id ? null : fam.id"
                >
                  <FamiliarAvatar
                    :look="fam.look"
                    :expression="fam.expression"
                    :size="variant.avatarSize"
                    :badge="variant.avatarBadge"
                    :gaze="variant.avatarGaze"
                    :seed="`${variant.id}-${fam.id}`"
                  />
                </UButton>
              </UChip>
            </div>
          </nav>
        </div>

        <!-- Dockview collapsed left edge rail (38px bare strip with vertical tabs) -->
        <aside
          v-if="showDockviewRail"
          aria-label="Dockview collapsed left edge rail"
          class="flex shrink-0 flex-col items-center gap-3 py-3 text-muted"
          :class="showGuides && 'bg-accented/20 ring-1 ring-inset ring-default'"
          :style="{ width: `${DOCKVIEW_COLLAPSED_RAIL_PX}px` }"
        >
          <div
            v-for="tab in DOCKVIEW_EDGE_TABS"
            :key="tab.id"
            class="flex flex-col items-center gap-1.5 rounded-md px-1 py-1.5 text-xs"
            :class="tab.active ? 'text-highlighted' : 'text-dimmed'"
          >
            <UIcon
              :name="tab.icon"
              class="size-3.5 shrink-0"
            />
            <span
              class="select-none text-[11px] font-medium tracking-wide"
              style="writing-mode: vertical-rl"
            >
              {{ tab.label }}
            </span>
          </div>
        </aside>

        <!-- Workspace main panel card (shows adjacency & chunkiness feel) -->
        <div class="flex min-w-0 flex-1 py-2 pe-2">
          <div
            class="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-default bg-default"
          >
            <div class="flex items-center gap-2 border-b border-default px-3 py-2">
              <UIcon
                name="i-lucide-message-square"
                class="size-3.5 text-muted"
              />
              <span class="type-micro truncate font-medium text-highlighted">Workspace · Chat</span>
              <span class="ms-auto type-micro text-dimmed">ws60/integration</span>
            </div>
            <div class="flex flex-1 flex-col gap-2.5 p-3 text-xs text-muted">
              <div class="rounded-lg bg-elevated/60 p-2.5">
                <div class="font-medium text-default">Hover or click any Familiar</div>
                <p class="mt-1 leading-relaxed text-muted">
                  Inspects hover-peek trigger geometry, UChip overlap, and rail balance next to the
                  38px Dockview edge rail.
                </p>
              </div>
              <div class="mt-auto space-y-1.5 rounded-lg border border-dashed border-default p-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="truncate text-dimmed">Strip width</span>
                  <span class="shrink-0 font-mono text-default">{{ variant.railWidthPx }}px</span>
                </div>
                <div class="flex items-center justify-between gap-2">
                  <span class="truncate text-dimmed">Dockview rail</span>
                  <span class="shrink-0 font-mono text-default">
                    {{ showDockviewRail ? `${DOCKVIEW_COLLAPSED_RAIL_PX}px` : '0px' }}
                  </span>
                </div>
                <div class="flex items-center justify-between gap-2 border-t border-default pt-1.5">
                  <span class="truncate text-dimmed">Avatar</span>
                  <span class="shrink-0 font-mono text-default">
                    {{ variant.avatarSize }}px
                    {{ variant.avatarBadge === false ? 'portrait' : 'badge' }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Anchored hover-peek card preview (Option 3 trigger geometry) -->
        <div
          v-if="activeFamiliar"
          class="pointer-events-none absolute bottom-3 z-20 w-64 rounded-xl border border-default bg-default p-3 shadow-lg"
          :style="{ left: `${variant.railWidthPx + 4}px` }"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2">
              <FamiliarAvatar
                :look="activeFamiliar.look"
                :expression="activeFamiliar.expression"
                :size="44"
                :badge="false"
                :seed="`peek-${variant.id}-${activeFamiliar.id}`"
              />
              <div class="min-w-0">
                <div class="type-item-title truncate text-highlighted">
                  {{ activeFamiliar.name }}
                </div>
                <div class="type-micro truncate text-muted">{{ activeFamiliar.doing }}</div>
              </div>
            </div>
            <UBadge
              :label="
                activeFamiliar.state === 'needs-you'
                  ? `${activeFamiliar.askCount} asks`
                  : activeFamiliar.state
              "
              :color="
                activeFamiliar.state === 'needs-you'
                  ? 'warning'
                  : activeFamiliar.state === 'working'
                    ? 'success'
                    : 'neutral'
              "
              variant="soft"
              size="xs"
              class="shrink-0"
            />
          </div>
          <p class="mt-2 type-micro text-muted">{{ activeFamiliar.outcome }}</p>
        </div>
      </div>
    </div>

    <!-- Footer trade-off note -->
    <footer class="border-t border-default px-3.5 py-2 type-micro text-muted">
      {{ variant.note }}
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import Logo from '@renderer/components/layout/Logo.vue'
import HubGlyph from '@renderer/components/hub/HubGlyph.vue'
import SpaceMark from '@renderer/components/hub/SpaceMark.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { StripSpace } from '@renderer/composables/useSpacesStrip'
import {
  DOCKVIEW_COLLAPSED_RAIL_PX,
  DOCKVIEW_EDGE_TABS,
  MOCK_FAMILIARS,
  MOCK_SPACES,
  type MockFamiliar,
  type RailVariant
} from './fixtures'

const TOP_MENU_ITEMS = ['Spaces', 'File', 'Edit', 'View'] as const

const props = defineProps<{
  variant: RailVariant
  showDockviewRail: boolean
  showGuides: boolean
  chipPreset: 'mixed' | 'working' | 'needs-you' | 'idle'
  previewPeek: boolean
  logoAlignment: 'aligned' | 'current'
  logoSize: number
  logoDrop: boolean
  logoSlideOnHide: boolean
}>()

const stripOpen = ref(true)
const hoverPeekId = ref<string | null>(null)
const pinnedPeekId = ref<string | null>(null)

const isDropped = computed(() => props.logoDrop && stripOpen.value)

/** Top-anchored scale (origin-top at y=6px): expands cleanly downward into the strip when open
 *  (e.g. 32px -> y=6..38px) and contracts cleanly to 24px (y=6..30px, centered in 35.2px) when hidden. */
const logoTransformStyle = computed(() => {
  if (!props.logoDrop) return undefined
  if (stripOpen.value) return { transform: 'scale(1)' }
  const tuckedScale = Math.min(1, Number((24 / props.logoSize).toFixed(4)))
  return { transform: `scale(${tuckedScale})` }
})

const logoCellClass = computed(() => {
  if (props.logoAlignment === 'current') return 'w-9'
  if (props.logoSlideOnHide && !stripOpen.value) return 'w-13'
  return props.variant.railWidthClass
})

const logoCenterPx = computed(() => {
  if (props.logoAlignment === 'current') return 26
  if (props.logoSlideOnHide && !stripOpen.value) return 26
  return props.variant.railWidthPx / 2
})

const pinnedSpaces = computed(() => MOCK_SPACES.filter((s) => s.pinned))
const unpinnedSpaces = computed(() => MOCK_SPACES.filter((s) => !s.pinned))

const displayedFamiliars = computed<MockFamiliar[]>(() => {
  if (props.chipPreset === 'mixed') return [...MOCK_FAMILIARS]
  return MOCK_FAMILIARS.map((f, idx) => {
    if (props.chipPreset === 'working') {
      return { ...f, state: 'working', expression: 'working', askCount: undefined }
    }
    if (props.chipPreset === 'needs-you') {
      return { ...f, state: 'needs-you', expression: 'needs', askCount: idx + 1 }
    }
    return { ...f, state: 'idle', expression: 'idle', askCount: undefined }
  })
})

const activePeekId = computed(() => {
  if (pinnedPeekId.value) return pinnedPeekId.value
  if (hoverPeekId.value) return hoverPeekId.value
  if (props.previewPeek) return 'rydia'
  return null
})

const activeFamiliar = computed(
  () => displayedFamiliars.value.find((f) => f.id === activePeekId.value) ?? null
)

const totalRailPx = computed(
  () => props.variant.railWidthPx + (props.showDockviewRail ? DOCKVIEW_COLLAPSED_RAIL_PX : 0)
)

function spaceChipStatus(space: StripSpace): 'needs-you' | 'running' | 'idle' {
  if (space.attention.length > 0) return 'needs-you'
  if (space.agents.length > 0) return 'running'
  return 'idle'
}

function spaceTileClass(space: StripSpace): string {
  if (space.id === 'kleron') return 'bg-default ring ring-primary/50 text-primary'
  if (space.live) return 'bg-default ring ring-default text-toned hover:text-highlighted'
  return 'text-dimmed hover:bg-default hover:ring hover:ring-default hover:text-toned'
}
</script>
