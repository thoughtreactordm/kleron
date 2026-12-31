<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'start', side: 'top', sideOffset: 6 }"
    :ui="{ content: 'w-72 p-1.5' }"
  >
    <UTooltip
      :text="selected ? `Sending to ${selected.name}` : 'Route message to a Familiar'"
      :disabled="open"
    >
      <UButton
        :color="selected ? 'primary' : 'neutral'"
        :variant="selected ? 'soft' : 'ghost'"
        size="xs"
        :disabled="disabled"
        :aria-label="selected ? `Target Familiar: ${selected.name}` : 'Choose a Familiar'"
        data-hub-familiar-selector
        class="max-w-36"
      >
        <template #leading>
          <FamiliarAvatar
            v-if="selected"
            :look="squadLook(selected)"
            expression="idle"
            :size="16"
          />
          <UIcon
            v-else
            name="i-tabler-paw"
            class="size-3.5 text-muted"
          />
        </template>
        <span class="truncate">{{ selected ? selected.name : 'Familiar' }}</span>
        <template #trailing>
          <UIcon
            name="i-tabler-chevron-down"
            class="size-3 opacity-60"
          />
        </template>
      </UButton>
    </UTooltip>

    <template #content>
      <div class="flex flex-col gap-0.5">
        <button
          type="button"
          class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer"
          :class="
            !modelValue ? 'bg-elevated text-highlighted' : 'text-default hover:bg-elevated/60'
          "
          @click="choose(null)"
        >
          <UIcon
            name="i-tabler-sparkles"
            class="size-4 shrink-0 text-muted"
          />
          <div class="min-w-0 flex-1">
            <div class="font-medium">Hub agent</div>
            <div class="type-micro text-dimmed truncate">Default Hub conversation</div>
          </div>
          <UIcon
            v-if="!modelValue"
            name="i-tabler-check"
            class="size-3.5 shrink-0 text-primary"
          />
        </button>

        <USeparator class="my-1" />

        <div class="max-h-60 overflow-y-auto flex flex-col gap-0.5">
          <button
            v-for="familiar in familiars"
            :key="familiar.id"
            type="button"
            class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer"
            :class="
              modelValue === familiar.id
                ? 'bg-elevated text-highlighted'
                : 'text-default hover:bg-elevated/60'
            "
            :data-familiar-option="familiar.id"
            @click="choose(familiar.id)"
          >
            <FamiliarAvatar
              :look="squadLook(familiar)"
              expression="idle"
              :size="18"
            />
            <div class="min-w-0 flex-1">
              <div class="font-medium truncate">{{ familiar.name }}</div>
              <div class="type-micro text-dimmed truncate">{{ familiar.outcome }}</div>
            </div>
            <UIcon
              v-if="modelValue === familiar.id"
              name="i-tabler-check"
              class="size-3.5 shrink-0 text-primary"
            />
          </button>
        </div>

        <div class="mt-1 border-t border-default/60 px-2 pt-1.5 type-micro text-dimmed">
          Tip: type <span class="font-mono text-muted">@name</span> or
          <span class="font-mono text-muted">!name</span> to address a Familiar inline.
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { FamiliarId } from '@shared/familiar/squad'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import { squadLook } from '@renderer/composables/useSquadCard'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'

const props = defineProps<{
  familiars: SquadRosterEntry[]
  modelValue: FamiliarId | null
  disabled?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: FamiliarId | null]
}>()

const open = ref(false)
const selected = computed(() => props.familiars.find((f) => f.id === props.modelValue) ?? null)

function choose(id: FamiliarId | null): void {
  emit('update:modelValue', id)
  open.value = false
}
</script>
