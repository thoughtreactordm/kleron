<template>
  <!-- Reusable icon, emoji, and accent-color picker body (shared by popover & modal inline mode) -->
  <DefinePickerBody>
    <div
      :class="inline ? 'w-full space-y-3.5' : 'w-88 space-y-3.5 p-3.5'"
      data-chat-group-icon-popover
      @click.stop
    >
      <UTabs
        v-model="activeTab"
        :items="tabItems"
        :content="false"
        size="sm"
        variant="link"
        class="w-full"
      />

      <!-- Tabler icon grid -->
      <div
        v-if="activeTab === 'tabler'"
        class="space-y-2.5"
        data-chat-group-icons-panel
      >
        <UInput
          v-model="iconQuery"
          icon="i-tabler-search"
          size="sm"
          placeholder="Search icons…"
          aria-label="Search icons"
          data-chat-group-icon-search
          class="w-full"
        />

        <div
          v-if="filteredIcons.length > 0"
          role="listbox"
          aria-label="Icons"
          class="grid max-h-56 grid-cols-6 gap-1.5 overflow-y-auto p-1"
        >
          <UButton
            v-for="item in filteredIcons"
            :key="item.name"
            variant="ghost"
            :color="isIconSelected(item.name) ? 'primary' : 'neutral'"
            size="md"
            square
            role="option"
            :aria-selected="isIconSelected(item.name)"
            :aria-label="item.label"
            :title="item.label"
            :data-chat-group-icon-option="item.name"
            :class="[
              'h-10 w-full justify-center',
              isIconSelected(item.name) && 'bg-primary/15 ring-1 ring-inset ring-primary'
            ]"
            @click="selectIcon(item.name)"
          >
            <UIcon
              :name="item.name"
              :class="['size-5', iconColorClass]"
              aria-hidden="true"
            />
          </UButton>
        </div>
        <p
          v-else
          class="py-6 text-center text-xs text-dimmed"
          data-chat-group-icon-empty
        >
          No icons match "{{ iconQuery.trim() }}"
        </p>
      </div>

      <!-- Emoji curated + free-input picker -->
      <div
        v-else
        class="space-y-2.5"
        data-chat-group-emoji-panel
      >
        <div class="flex items-center gap-2">
          <UInput
            v-model="customEmoji"
            icon="i-tabler-search"
            size="sm"
            placeholder="Search or paste any emoji…"
            aria-label="Custom emoji"
            data-chat-group-emoji-input
            class="min-w-0 flex-1"
            @keydown.enter.prevent="applyCustomEmoji"
          />
          <UButton
            label="Use"
            size="sm"
            variant="soft"
            color="primary"
            :disabled="!normalizedCustomEmoji"
            data-chat-group-emoji-apply
            @click="applyCustomEmoji"
          />
        </div>

        <div
          v-if="filteredEmojis.length > 0"
          role="listbox"
          aria-label="Emojis"
          class="grid max-h-56 grid-cols-6 gap-1.5 overflow-y-auto p-1"
        >
          <UButton
            v-for="item in filteredEmojis"
            :key="item.emoji"
            variant="ghost"
            :color="isEmojiSelected(item.emoji) ? 'primary' : 'neutral'"
            size="md"
            square
            role="option"
            :aria-selected="isEmojiSelected(item.emoji)"
            :aria-label="item.label"
            :title="item.label"
            :data-chat-group-emoji-option="item.emoji"
            :class="[
              'h-10 w-full justify-center text-xl leading-none',
              isEmojiSelected(item.emoji) && 'bg-primary/15 ring-1 ring-inset ring-primary'
            ]"
            @click="selectEmoji(item.emoji)"
          >
            {{ item.emoji }}
          </UButton>
        </div>
        <p
          v-else
          class="py-6 text-center text-xs text-dimmed"
          data-chat-group-emoji-empty
        >
          No emojis match "{{ customEmoji.trim() }}" — click Use to apply directly.
        </p>
      </div>

      <!-- Optional semantic color swatches -->
      <div class="border-t border-default pt-3">
        <div class="mb-2 flex items-center justify-between">
          <span class="type-micro text-dimmed">Accent color</span>
          <span class="type-micro text-muted">{{ activeColorLabel }}</span>
        </div>
        <div
          role="radiogroup"
          aria-label="Group color"
          class="flex items-center gap-2.5 p-0.5"
        >
          <button
            type="button"
            role="radio"
            :aria-checked="resolvedColor === null"
            aria-label="Default color"
            title="Default color"
            data-chat-group-color="none"
            :class="[
              'flex size-6 items-center justify-center rounded-full border border-default bg-elevated transition-transform hover:scale-105 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary',
              resolvedColor === null && 'ring-2 ring-primary ring-offset-2 ring-offset-default'
            ]"
            @click="selectColor(null)"
          >
            <UIcon
              name="i-tabler-ban"
              class="size-3.5 text-dimmed"
              aria-hidden="true"
            />
          </button>

          <button
            v-for="opt in CHAT_GROUP_COLOR_OPTIONS"
            :key="opt.value"
            type="button"
            role="radio"
            :aria-checked="resolvedColor === opt.value"
            :aria-label="opt.label"
            :title="opt.label"
            :data-chat-group-color="opt.value"
            :class="[
              'size-6 rounded-full transition-transform hover:scale-105 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary',
              opt.swatchClass,
              resolvedColor === opt.value && 'ring-2 ring-primary ring-offset-2 ring-offset-default'
            ]"
            @click="selectColor(opt.value)"
          />
        </div>
      </div>
    </div>
  </DefinePickerBody>

  <!-- Inline mode (e.g. inside NewChatGroupModal) -->
  <ReusePickerBody v-if="inline" />

  <!-- Popover mode (default, e.g. inside ChatGroupHeader) -->
  <UPopover
    v-else
    v-model:open="popoverOpen"
    :content="{ align: 'start', sideOffset: 6 }"
  >
    <slot :open="popoverOpen">
      <UTooltip
        :text="triggerAriaLabel"
        :disabled="popoverOpen"
      >
        <UButton
          variant="ghost"
          color="neutral"
          :size="size"
          square
          :disabled="disabled"
          :aria-label="triggerAriaLabel"
          data-chat-group-icon-trigger
          @click.stop
        >
          <span
            v-if="iconKind === 'emoji' && iconValue"
            class="text-base leading-none"
            aria-hidden="true"
          >
            {{ iconValue }}
          </span>
          <UIcon
            v-else
            :name="iconValue || DEFAULT_CHAT_GROUP_ICON"
            :class="['size-4 shrink-0', iconColorClass]"
            aria-hidden="true"
          />
        </UButton>
      </UTooltip>
    </slot>

    <template #content>
      <ReusePickerBody />
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { createReusableTemplate } from '@vueuse/core'
import type { TabsItem } from '@nuxt/ui'
import type { ChatGroupColor, ChatGroupIconKind } from '@shared/chatDb'
import {
  CHAT_GROUP_COLOR_OPTIONS,
  DEFAULT_CHAT_GROUP_ICON,
  chatGroupColorMeta,
  filterChatGroupEmojis,
  filterChatGroupIcons,
  normalizeCustomEmoji
} from '@renderer/utils/chatGroupPresentation'

export interface ChatGroupIconSelection {
  iconKind: ChatGroupIconKind
  iconValue: string
  color: ChatGroupColor | null
}

/**
 * Shared icon, emoji, and semantic color picker for chat groups (spec-agents-panel-3 §6.1, AP3).
 * Used by both `AgentsPanel` and `ChatSidebar` via `ChatGroupHeader`, and inline in `NewChatGroupModal`.
 */
const props = withDefaults(
  defineProps<{
    iconKind?: ChatGroupIconKind
    iconValue?: string
    color?: string | null
    /** Render the picker body directly without a trigger/popover (e.g. inside a modal). */
    inline?: boolean
    /** Controlled popover open state (`v-model:open`). Omit for uncontrolled mode. */
    open?: boolean
    disabled?: boolean
    size?: '2xs' | 'xs' | 'sm'
    triggerAriaLabel?: string
  }>(),
  {
    iconKind: 'tabler',
    iconValue: DEFAULT_CHAT_GROUP_ICON,
    color: null,
    inline: false,
    open: undefined,
    disabled: false,
    size: 'xs',
    triggerAriaLabel: 'Choose group icon and color'
  }
)

const emit = defineEmits<{
  select: [selection: ChatGroupIconSelection]
  'update:open': [open: boolean]
}>()

const [DefinePickerBody, ReusePickerBody] = createReusableTemplate()

const internalOpen = ref(false)
const popoverOpen = computed<boolean>({
  get: () => (props.open !== undefined ? props.open : internalOpen.value),
  set: (next) => {
    internalOpen.value = next
    emit('update:open', next)
  }
})

const activeTab = ref<ChatGroupIconKind>(props.iconKind)
const iconQuery = ref('')
const customEmoji = ref('')

const tabItems: TabsItem[] = [
  { label: 'Icons', value: 'tabler', icon: 'i-tabler-category' },
  { label: 'Emoji', value: 'emoji', icon: 'i-tabler-mood-smile' }
]

watch(popoverOpen, (isOpen) => {
  if (!isOpen) return
  activeTab.value = props.iconKind
  iconQuery.value = ''
  customEmoji.value = ''
})

const filteredIcons = computed(() => filterChatGroupIcons(iconQuery.value))
const filteredEmojis = computed(() => filterChatGroupEmojis(customEmoji.value))
const normalizedCustomEmoji = computed(() => normalizeCustomEmoji(customEmoji.value))

const colorMeta = computed(() => chatGroupColorMeta(props.color))
const resolvedColor = computed<ChatGroupColor | null>(() => colorMeta.value?.value ?? null)
const iconColorClass = computed(() => colorMeta.value?.textClass ?? 'text-muted')
const activeColorLabel = computed(() => colorMeta.value?.label ?? 'Default')

function isIconSelected(name: string): boolean {
  return props.iconKind === 'tabler' && (props.iconValue || DEFAULT_CHAT_GROUP_ICON) === name
}

function isEmojiSelected(emoji: string): boolean {
  return props.iconKind === 'emoji' && props.iconValue === emoji
}

function selectIcon(name: string): void {
  emit('select', {
    iconKind: 'tabler',
    iconValue: name,
    color: resolvedColor.value
  })
}

function selectEmoji(emoji: string): void {
  emit('select', {
    iconKind: 'emoji',
    iconValue: emoji,
    color: resolvedColor.value
  })
}

function applyCustomEmoji(): void {
  const emoji = normalizedCustomEmoji.value
  if (!emoji) return
  selectEmoji(emoji)
  customEmoji.value = ''
}

function selectColor(color: ChatGroupColor | null): void {
  emit('select', {
    iconKind: props.iconKind,
    iconValue:
      props.iconKind === 'emoji' ? props.iconValue : props.iconValue || DEFAULT_CHAT_GROUP_ICON,
    color
  })
}
</script>
