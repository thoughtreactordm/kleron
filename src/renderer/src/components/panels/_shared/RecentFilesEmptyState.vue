<template>
  <PanelEmpty
    :icon="icon"
    :title="title"
    :description="description"
  >
    <template
      v-if="groups.length > 0 || $slots.primary"
      #action
    >
      <div
        class="flex w-full flex-col items-stretch gap-4"
        :class="wide ? 'max-w-md' : 'max-w-sm'"
      >
        <div
          v-if="$slots.primary"
          class="flex justify-center"
        >
          <slot name="primary" />
        </div>

        <div
          v-for="group in groups"
          :key="group.label"
          class="flex flex-col gap-1 text-left"
        >
          <p class="type-supporting text-dimmed px-2">{{ group.label }}</p>
          <UButton
            v-for="entry in group.entries"
            :key="entry.key"
            color="neutral"
            variant="ghost"
            class="justify-between"
            v-bind="auxOpenListeners((intent) => emit('open', entry.value, intent))"
            @click="emit('open', entry.value)"
          >
            <span class="flex min-w-0 items-center gap-2">
              <UIcon
                :name="entry.icon"
                class="size-4 shrink-0 text-dimmed"
              />
              <span class="truncate">{{ entry.label }}</span>
              <span
                v-if="entry.detail"
                class="type-supporting truncate text-dimmed"
              >
                {{ entry.detail }}
              </span>
            </span>
            <span
              v-if="entry.stamp !== undefined"
              class="type-supporting text-dimmed ml-2 shrink-0"
            >
              {{ timeAgo(entry.stamp) }}
            </span>
          </UButton>
        </div>
      </div>
    </template>
  </PanelEmpty>
</template>

<script setup lang="ts" generic="T">
/**
 * The "pick up where you left off" empty state the Editor, Media, Artifact and
 * Wiki panels share: a message, an optional primary action, and groups of
 * recent entries. Each panel supplies its own entries and open handler.
 */
import { timeAgo } from '@renderer/utils/timeAgo'
import { auxOpenListeners, type OpenIntent } from '@renderer/utils/auxOpen'
import PanelEmpty from './PanelEmpty.vue'
import type { RecentGroup } from '@renderer/composables/useRecentDiskFiles'

withDefaults(
  defineProps<{
    icon: string
    title: string
    description?: string
    groups: RecentGroup<T>[]
    /** `max-w-md` list for file paths with directory labels; `max-w-sm` otherwise. */
    wide?: boolean
  }>(),
  { description: undefined, wide: false }
)

/** `intent` is set for a middle-click (Q5); see `PanelScopeDeck`. */
const emit = defineEmits<{ open: [value: T, intent?: OpenIntent] }>()
</script>
