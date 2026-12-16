<template>
  <UContextMenu
    :items="menuItems"
    :modal="false"
  >
    <div
      v-bind="$attrs"
      role="group"
      :aria-label="group.name"
      :draggable="draggable || undefined"
      data-chat-group-header
      :data-chat-group-id="group.id"
      :data-chat-group-collapsed="isCollapsed ? 'true' : 'false'"
      :class="[
        'group/header flex min-h-6 items-center gap-1.5 rounded-md px-1.5 py-0.5 select-none transition-colors',
        !isDropTarget && headerGradientClass,
        isDragging && 'opacity-40',
        isDropTarget && 'bg-primary/10 ring-1 ring-inset ring-primary/40',
        dropPosition === 'before' && 'shadow-[inset_0_2px_0_var(--ui-primary)]',
        dropPosition === 'after' && 'shadow-[inset_0_-2px_0_var(--ui-primary)]'
      ]"
    >
      <!-- Collapse chevron (matches fixed History section header) -->
      <UButton
        variant="link"
        color="neutral"
        size="xs"
        :aria-expanded="!isCollapsed"
        :aria-label="toggleAriaLabel"
        data-chat-group-toggle
        :class="['shrink-0 p-0 hover:text-default', chevronClass]"
        @click="emit('toggle')"
      >
        <UIcon
          :name="isCollapsed ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
          class="size-3.5"
          aria-hidden="true"
        />
      </UButton>

      <!-- Lucide / Emoji badge (also anchors the Icon & color picker) -->
      <ChatGroupIconPicker
        v-model:open="iconPickerOpen"
        size="2xs"
        :icon-kind="group.iconKind"
        :icon-value="group.iconValue"
        :color="group.color ?? null"
        :trigger-aria-label="`Change icon and color for ${group.name}`"
        @select="(selection) => emit('update-icon', selection)"
      />

      <!-- Group name & chat count (styled like fixed category section labels) -->
      <button
        type="button"
        :aria-expanded="!isCollapsed"
        :aria-label="toggleAriaLabel"
        class="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        data-chat-group-label
        @click="emit('toggle')"
      >
        <span
          :class="[
            'min-w-0 truncate type-section-label [text-box-trim:trim-both] [text-box-edge:cap_alphabetic]',
            headerLabelClass
          ]"
        >
          {{ group.name }}
        </span>
        <span
          :class="[
            'shrink-0 type-section-label tabular-nums [text-box-trim:trim-both] [text-box-edge:cap_alphabetic]',
            headerMetaClass
          ]"
          :aria-label="chatCountLabel"
          data-chat-group-count
        >
          {{ chatCount }}
        </span>
      </button>

      <!-- Live status indicators (especially informative when collapsed) -->
      <div
        v-if="needsInputCount > 0 || runningCount > 0"
        class="flex shrink-0 items-center gap-1"
        data-chat-group-status
      >
        <UTooltip
          v-if="needsInputCount > 0"
          :text="needsInputLabel"
        >
          <span
            role="status"
            :aria-label="needsInputLabel"
            data-chat-group-needs-input
            class="size-2 shrink-0 rounded-full bg-warning"
          />
        </UTooltip>

        <UBadge
          v-if="isCollapsed && runningCount > 0"
          color="primary"
          variant="subtle"
          size="xs"
          role="status"
          :aria-label="runningLabel"
          data-chat-group-running-pill
          class="shrink-0 animate-pulse"
        >
          {{ runningCount }} running
        </UBadge>

        <UTooltip
          v-else-if="runningCount > 0"
          :text="runningLabel"
        >
          <span
            role="status"
            :aria-label="runningLabel"
            data-chat-group-running-dot
            class="size-2 shrink-0 animate-pulse rounded-full bg-primary"
          />
        </UTooltip>
      </div>

      <!-- Hover / focus overflow menu -->
      <UDropdownMenu
        :items="menuItems"
        :modal="false"
        :content="{ align: 'end' }"
      >
        <UButton
          icon="i-lucide-ellipsis"
          variant="ghost"
          color="neutral"
          size="xs"
          square
          :aria-label="`Group actions for ${group.name}`"
          data-chat-group-menu-trigger
          class="shrink-0 opacity-0 transition-opacity group-hover/header:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          @click.stop
        />
      </UDropdownMenu>
    </div>
  </UContextMenu>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ChatGroup } from '@shared/chatDb'
import ChatGroupIconPicker, { type ChatGroupIconSelection } from './ChatGroupIconPicker.vue'
import { chatGroupColorMeta } from '@renderer/utils/chatGroupPresentation'

defineOptions({ inheritAttrs: false })

/**
 * Shared collapsible group header reused by `AgentsPanel` and `ChatSidebar`
 * (spec-agents-panel-3 §6.1, AP2, AP3).
 */
const props = withDefaults(
  defineProps<{
    group: ChatGroup
    chatCount: number
    runningCount?: number
    needsInputCount?: number
    /** Override collapsed state; defaults to `group.collapsed`. */
    collapsed?: boolean
    /** Whether multi-chat `Open all` is available (false in Lite / single-chat mode). */
    canOpenAll?: boolean
    /** Enable native HTML5 drag handle on the header for group reordering. */
    draggable?: boolean
    isDragging?: boolean
    /** Highlight when a dragged chat is hovering over this group header. */
    isDropTarget?: boolean
    /** Insertion line when another group is being dragged above/below this header. */
    dropPosition?: 'before' | 'after' | null
  }>(),
  {
    runningCount: 0,
    needsInputCount: 0,
    collapsed: undefined,
    canOpenAll: true,
    draggable: false,
    isDragging: false,
    isDropTarget: false,
    dropPosition: null
  }
)

const emit = defineEmits<{
  toggle: []
  'open-all': []
  'new-chat': []
  rename: []
  'edit-icon': []
  'update-icon': [selection: ChatGroupIconSelection]
  delete: []
}>()

const iconPickerOpen = ref(false)
const colorMeta = computed(() => chatGroupColorMeta(props.group.color))
const headerGradientClass = computed(() => colorMeta.value?.headerGradientClass ?? null)
const headerLabelClass = computed(() => colorMeta.value?.headerLabelClass ?? 'text-dimmed')
const headerMetaClass = computed(() => colorMeta.value?.headerMetaClass ?? 'text-muted')
const chevronClass = computed(() => colorMeta.value?.headerMetaClass ?? 'text-dimmed')

const isCollapsed = computed(() =>
  props.collapsed !== undefined ? props.collapsed : props.group.collapsed
)

const toggleAriaLabel = computed(
  () => `${isCollapsed.value ? 'Expand' : 'Collapse'} ${props.group.name}`
)

const chatCountLabel = computed(
  () => `${props.chatCount} ${props.chatCount === 1 ? 'chat' : 'chats'}`
)

const needsInputLabel = computed(
  () =>
    `${props.needsInputCount} ${props.needsInputCount === 1 ? 'chat needs' : 'chats need'} input`
)

const runningLabel = computed(
  () => `${props.runningCount} ${props.runningCount === 1 ? 'chat' : 'chats'} running`
)

function handleEditIcon(): void {
  iconPickerOpen.value = true
  emit('edit-icon')
}

const menuItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Open all',
      icon: 'i-lucide-panels-top-left',
      disabled: !props.canOpenAll || props.chatCount === 0,
      onSelect: () => emit('open-all')
    },
    {
      label: 'New chat in group',
      icon: 'i-lucide-plus',
      onSelect: () => emit('new-chat')
    }
  ],
  [
    {
      label: 'Rename',
      icon: 'i-lucide-pencil',
      onSelect: () => emit('rename')
    },
    {
      label: 'Icon & color',
      icon: 'i-lucide-palette',
      onSelect: handleEditIcon
    }
  ],
  [
    {
      label: 'Delete group',
      icon: 'i-lucide-trash-2',
      color: 'error',
      onSelect: () => emit('delete')
    }
  ]
])
</script>
