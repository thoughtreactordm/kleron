<template>
  <nav
    aria-label="Spaces"
    class="flex w-16 flex-col items-center gap-1.5 bg-canvas pt-1.5 pb-2"
    @pointerenter="hovering = true"
    @pointerleave="hovering = false"
    @focusin="focusWithin = true"
    @focusout="onFocusOut"
    @keydown.esc="emit('close')"
  >
    <UTooltip
      text="Hub"
      :content="{ side: 'right' }"
    >
      <UButton
        aria-label="Hub"
        :color="atHub ? 'primary' : 'neutral'"
        :variant="atHub ? 'soft' : 'ghost'"
        class="size-11 justify-center rounded-lg p-0"
        @click="emit('hub')"
      >
        <HubGlyph class="size-5" />
      </UButton>
    </UTooltip>

    <div
      class="fx-divider-h my-0.5 w-6 border-t border-default"
      aria-hidden="true"
    />

    <div
      v-if="pinned.length"
      class="flex flex-col items-center gap-1.5"
    >
      <!-- Right-click: the same menu as the Hub column's cards, so a space's
           settings are reachable with the column folded. Outside the tile's
           peek trigger, on a real element (UContextMenu drops $attrs). -->
      <UContextMenu
        v-for="space in pinned"
        :key="space.id"
        :items="menuFor(space)"
        :content="{ onCloseAutoFocus: (e: Event) => e.preventDefault() }"
        @update:open="onMenu(space.id, $event)"
      >
        <div>
          <SpaceTile
            :space="space"
            :current="space.id === currentId"
            :here="space.id === currentId && !atHub"
            :quiet="menuId === space.id"
            @peek="onPeek(space.id, $event)"
            @select="emit('select', space.id)"
            @toggle-pin="emit('toggle-pin', space.id)"
            @suspend="emit('suspend', space.id)"
            @close="emit('close-space', space.id)"
          />
        </div>
      </UContextMenu>
    </div>

    <div
      v-if="pinned.length && others.length"
      class="fx-divider-h my-0.5 w-6 border-t border-default"
      aria-hidden="true"
    />

    <div
      v-if="others.length"
      class="flex flex-col items-center gap-1.5"
    >
      <!-- Right-click: the same menu as the Hub column's cards, so a space's
           settings are reachable with the column folded. Outside the tile's
           peek trigger, on a real element (UContextMenu drops $attrs). -->
      <UContextMenu
        v-for="space in others"
        :key="space.id"
        :items="menuFor(space)"
        :content="{ onCloseAutoFocus: (e: Event) => e.preventDefault() }"
        @update:open="onMenu(space.id, $event)"
      >
        <div>
          <SpaceTile
            :space="space"
            :current="space.id === currentId"
            :here="space.id === currentId && !atHub"
            :quiet="menuId === space.id"
            @peek="onPeek(space.id, $event)"
            @select="emit('select', space.id)"
            @toggle-pin="emit('toggle-pin', space.id)"
            @suspend="emit('suspend', space.id)"
            @close="emit('close-space', space.id)"
          />
        </div>
      </UContextMenu>
    </div>

    <div class="flex-1" />

    <slot name="bottom" />
  </nav>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import HubGlyph from './HubGlyph.vue'
import SpaceTile from './SpaceTile.vue'
import type { ContextMenuItem } from '@nuxt/ui'
import { orderStrip, type StripSpace } from '@renderer/composables/useSpacesStrip'
import { useSpaceMenu } from '@renderer/composables/useSpaceMenu'

const props = defineProps<{
  spaces: StripSpace[]
  currentId: string | null
  atHub: boolean
}>()

const emit = defineEmits<{
  hub: []
  close: []
  select: [id: string]
  'toggle-pin': [id: string]
  suspend: [id: string]
  /** End the space (H24); `close` already means closing the strip. */
  'close-space': [id: string]
}>()

const spaceMenu = useSpaceMenu()
const menuFor = (space: StripSpace): ContextMenuItem[][] =>
  spaceMenu.items(space, { open: () => emit('select', space.id) })

// The peek would hang half-hidden behind the menu: hold it shut meanwhile.
// Closing doesn't hand focus back to the tile either, or focus would open it.
const menuId = ref<string | null>(null)
function onMenu(id: string, open: boolean): void {
  if (open) menuId.value = id
  else if (menuId.value === id) menuId.value = null
}

// Freeze the unpinned order while the user is aiming at the strip, so a tile
// never moves just as it's clicked. The peek popover is portaled outside the
// strip, so an open peek (or right-click menu) counts as "aiming" too.
const hovering = ref(false)
const focusWithin = ref(false)
const openPeek = ref<string | null>(null)
const frozen = computed(
  () => hovering.value || focusWithin.value || openPeek.value !== null || menuId.value !== null
)

function onFocusOut(e: FocusEvent): void {
  const next = e.relatedTarget as Node | null
  if (!next || !(e.currentTarget as HTMLElement).contains(next)) focusWithin.value = false
}

function onPeek(id: string, open: boolean): void {
  if (open) openPeek.value = id
  else if (openPeek.value === id) openPeek.value = null
}

const ordered = computed(() => orderStrip(props.spaces))
const pinned = computed(() => ordered.value.pinned)

const othersOrder = ref<string[]>(ordered.value.others.map((s) => s.id))
watch([() => ordered.value.others.map((s) => s.id).join(','), frozen], () => {
  if (!frozen.value) othersOrder.value = ordered.value.others.map((s) => s.id)
})

const others = computed(() => {
  const byId = new Map(ordered.value.others.map((s) => [s.id, s]))
  const kept = othersOrder.value.filter((id) => byId.has(id))
  const added = [...byId.keys()].filter((id) => !kept.includes(id))
  return [...kept, ...added].map((id) => byId.get(id)!)
})
</script>
