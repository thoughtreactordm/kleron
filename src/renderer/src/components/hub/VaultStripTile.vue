<template>
  <!-- Hub Vault access on the folded Spaces Strip: hover peeks recent Vault items; clicking opens
       a joined tab popover inside a Space (with full preview, search & drag-to-pin) or toggles
       docked SideChat Vault when folded on the Hub. -->
  <PeekPopover
    ref="popoverRef"
    v-model:pinned="pinnedOpen"
    side="right"
    align="end"
    @peek="onPeek"
  >
    <template #default="{ triggerRef, tabClass, open }">
      <button
        :ref="triggerRef"
        type="button"
        aria-label="Hub Vault"
        :aria-expanded="isActive"
        data-spaces-strip-vault
        class="relative flex size-11 cursor-pointer items-center justify-center rounded-lg text-muted transition-[color,background-color,border-color,border-radius,box-shadow] hover:bg-elevated/70 hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
        :class="[
          open
            ? ''
            : isActive
              ? 'bg-default text-highlighted ring ring-primary/50'
              : 'bg-transparent',
          tabClass
        ]"
        @click="onClick"
      >
        <UIcon
          name="i-tabler-archive"
          class="size-5"
          aria-hidden="true"
        />
        <span
          v-if="hubVault.totalCount.value > 0"
          class="pointer-events-none absolute right-1 bottom-1 flex min-w-4 items-center justify-center rounded-full bg-elevated px-1 type-micro tabular-nums leading-4 text-muted ring-1 ring-default"
        >
          {{ hubVault.totalCount.value > 99 ? '99+' : hubVault.totalCount.value }}
        </span>
      </button>
    </template>

    <template #body>
      <div class="flex flex-col gap-2 p-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <UIcon
              name="i-tabler-archive"
              class="size-4 shrink-0 text-muted"
            />
            <span class="type-item-title truncate text-highlighted">Hub Vault</span>
          </div>
          <span class="type-micro tabular-nums text-dimmed">
            {{ hubVault.totalCount.value }} items
          </span>
        </div>

        <ul
          v-if="recentItems.length > 0"
          class="flex flex-col gap-1"
        >
          <li
            v-for="item in recentItems"
            :key="`${item.kind}:${item.id}`"
          >
            <button
              type="button"
              class="flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-elevated/70"
              @click="void openSpecific(item.kind, item.id)"
            >
              <img
                v-if="item.thumbnailUrl"
                :src="item.thumbnailUrl"
                :alt="item.title"
                class="size-6 shrink-0 rounded object-cover ring-1 ring-default/70"
              />
              <span
                v-else
                class="flex size-6 shrink-0 items-center justify-center rounded"
                :class="item.iconTone"
              >
                <UIcon
                  :name="item.icon"
                  class="size-3.5"
                />
              </span>
              <span class="min-w-0 flex-1 truncate text-xs text-highlighted">
                {{ item.title }}
              </span>
            </button>
          </li>
        </ul>
        <p
          v-else
          class="type-micro text-dimmed"
        >
          Shared notes, artifacts, and files across Hub and Spaces.
        </p>

        <p class="type-micro text-dimmed">
          Click to {{ atHub ? 'open Vault' : 'browse & drag-pin to chat' }}.
        </p>
      </div>
    </template>

    <template
      v-if="!atHub"
      #pinned
    >
      <div
        class="h-[min(32rem,calc(100vh-5rem))] w-96 max-w-[calc(100vw-5rem)] overflow-hidden rounded-xl"
      >
        <SideChatHubVaultView
          :item-kind="selectedItem?.kind"
          :item-id="selectedItem?.id"
          embedded-popover
          @close="pinnedOpen = false"
        />
      </div>
    </template>
  </PeekPopover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { HubVaultItemKind } from '@shared/hubVault'
import PeekPopover from './PeekPopover.vue'
import SideChatHubVaultView from './SideChatHubVaultView.vue'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useHubVault, vaultArtifactIcon, vaultFileIcon } from '@renderer/composables/useHubVault'

const props = defineProps<{
  atHub: boolean
}>()

const hubVault = useHubVault()
const sideChat = useHubSideChat()
const popoverRef = ref<InstanceType<typeof PeekPopover> | null>(null)
const pinnedOpen = ref(false)
const selectedItem = ref<{ kind: HubVaultItemKind; id: string } | null>(null)

void hubVault.ensureLoaded()

const isActive = computed(() =>
  props.atHub ? sideChat.target.value?.kind === 'vault' : pinnedOpen.value
)

watch(
  () => props.atHub,
  (now) => {
    if (now) pinnedOpen.value = false
  }
)

watch(pinnedOpen, (open) => {
  if (!open) selectedItem.value = null
})

function onPeek(open: boolean): void {
  if (open) void hubVault.ensureLoaded()
}

function onClick(): void {
  if (props.atHub) {
    popoverRef.value?.dismiss()
    if (sideChat.target.value?.kind === 'vault') sideChat.close()
    else sideChat.openVault()
    return
  }
  selectedItem.value = null
  const next = !pinnedOpen.value
  if (next && sideChat.isOpen.value) sideChat.close()
  pinnedOpen.value = next
}

async function openSpecific(kind: HubVaultItemKind, id: string): Promise<void> {
  if (props.atHub) {
    popoverRef.value?.dismiss()
    sideChat.openVault({ itemKind: kind, itemId: id })
    return
  }
  if (await hubVault.openInSpacePanel(kind, id)) {
    popoverRef.value?.dismiss()
    if (sideChat.isOpen.value) sideChat.close()
    pinnedOpen.value = false
    return
  }
  if (sideChat.isOpen.value) sideChat.close()
  selectedItem.value = { kind, id }
  pinnedOpen.value = true
}

const recentItems = computed(() => {
  const items: Array<{
    kind: HubVaultItemKind
    id: string
    title: string
    icon: string
    iconTone: string
    thumbnailUrl?: string
    sortKey: number
  }> = []

  for (const f of hubVault.files.value) {
    const visual = vaultFileIcon(f.name)
    items.push({
      kind: 'file',
      id: f.relPath,
      title: f.name,
      icon: visual.icon,
      iconTone: visual.tone,
      thumbnailUrl: f.thumbnailUrl,
      sortKey: f.mtimeMs
    })
  }
  for (const w of hubVault.wiki.value) {
    items.push({
      kind: 'wiki',
      id: w.name,
      title: w.title || w.name,
      icon: 'i-tabler-notes',
      iconTone: 'text-warning bg-warning/10',
      sortKey: Date.parse(w.updated) || 0
    })
  }
  for (const a of hubVault.artifacts.value) {
    const visual = vaultArtifactIcon(a.type)
    items.push({
      kind: 'artifact',
      id: a.id,
      title: a.title || a.id,
      icon: visual.icon,
      iconTone: visual.tone,
      sortKey: Date.parse(a.updated) || 0
    })
  }

  items.sort((a, b) => b.sortKey - a.sortKey)
  return items.slice(0, 4)
})
</script>
