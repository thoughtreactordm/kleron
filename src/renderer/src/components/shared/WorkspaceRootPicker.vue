<template>
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="{ align: contentAlign, sideOffset: 4 }"
    :ui="{ content: 'w-80 p-0 overflow-hidden' }"
  >
    <slot :open="open">
      <UTooltip :text="tooltip">
        <UButton
          icon="i-tabler-folder-root"
          :label="iconOnly ? undefined : label"
          :aria-label="iconOnly ? 'Working directory' : undefined"
          :trailing-icon="iconOnly ? undefined : 'i-tabler-chevron-down'"
          :variant="variant"
          color="neutral"
          size="xs"
          :block="block"
          :ui="block ? { base: 'justify-start' } : undefined"
          :disabled="disabled"
        />
      </UTooltip>
    </slot>

    <template #content>
      <UCommandPalette
        v-model:search-term="searchTerm"
        :groups="groups"
        :loading="refreshing"
        placeholder="Search workspace folders…"
        preserve-group-order
        :fuse="fuse"
        :ui="{
          root: 'max-h-72',
          input: '[&>input]:text-xs',
          viewport: `max-h-56 ${listClass}`,
          item: 'py-1.5'
        }"
        @update:model-value="onSelect"
      >
        <template #item-trailing="{ item }">
          <div class="flex items-center gap-1.5 shrink-0">
            <UBadge
              v-if="item.badge"
              :label="String(item.badge)"
              :color="item.badgeColor ?? 'neutral'"
              variant="subtle"
              size="xs"
            />
            <UIcon
              v-if="item.selected"
              name="i-tabler-check"
              class="size-3.5 text-primary shrink-0"
            />
          </div>
        </template>
        <template #empty>
          <div class="py-5 text-center text-xs text-muted">No matching folders</div>
        </template>
      </UCommandPalette>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import type { CommandPaletteItem } from '@nuxt/ui'
import { paletteFuse, usePaletteGroups } from '@renderer/composables/usePaletteGroups'
import type { WorkspaceFolder } from '@shared/workspace'
import { useWorkspaceStore } from '../../stores/workspace'

interface RootItem extends CommandPaletteItem {
  path: string
  selected: boolean
  badge?: string
  badgeColor?: 'primary' | 'neutral' | 'warning'
}

const props = withDefaults(
  defineProps<{
    roots: WorkspaceFolder[]
    selectedPath: string | null | undefined
    label: string
    tooltip: string
    variant?: 'ghost' | 'soft' | 'outline' | 'subtle'
    iconOnly?: boolean
    block?: boolean
    disabled?: boolean
    contentAlign?: 'start' | 'center' | 'end'
  }>(),
  {
    variant: 'ghost',
    iconOnly: false,
    block: false,
    disabled: false,
    contentAlign: 'start'
  }
)

const emit = defineEmits<{
  select: [path: string]
}>()

const workspaceStore = useWorkspaceStore()
const open = ref(false)
const searchTerm = ref('')
const fuse = paletteFuse(['label', 'description', 'suffix'], { resultLimit: 50 })

watch(open, (isOpen) => {
  if (!isOpen) searchTerm.value = ''
})

function shortenPath(p: string): string {
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/)
  if (parts.length <= 3) return p
  return `…/${parts.slice(-3).join('/')}`
}

const { groups, refreshing, listClass } = usePaletteGroups<CommandPaletteItem>({
  open: () => open.value,
  view: [() => searchTerm.value],
  build: () => {
    const pmRootId = workspaceStore.pmRootId
    const items: RootItem[] = props.roots.map((r) => {
      const isWorktree = r.id.startsWith('worktree:')
      const isPm = pmRootId === r.id
      const unavailable = r.available === false
      let badge: string | undefined
      let badgeColor: 'primary' | 'neutral' | 'warning' | undefined
      if (unavailable) {
        badge = 'In use'
        badgeColor = 'warning'
      } else if (isWorktree) {
        badge = 'Worktree'
        badgeColor = 'primary'
      } else if (isPm && props.roots.length > 1) {
        badge = 'PM'
        badgeColor = 'neutral'
      }
      return {
        label: r.name,
        description: shortenPath(r.path),
        icon: isWorktree ? 'i-tabler-git-branch' : 'i-tabler-folder',
        path: r.path,
        selected: props.selectedPath === r.path,
        badge,
        badgeColor
      }
    })

    return [{ id: 'roots', label: 'Working directories', items }]
  }
})

function onSelect(item: unknown): void {
  const entry = item as RootItem | undefined
  if (!entry?.path) return
  emit('select', entry.path)
  open.value = false
}
</script>
