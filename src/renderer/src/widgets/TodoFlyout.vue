<template>
  <div class="flex h-full flex-col bg-elevated">
    <div class="flex items-center justify-between border-b border-default px-4 py-3">
      <div>
        <p class="text-xs font-semibold uppercase tracking-wide text-muted">Todo</p>
        <p class="text-sm text-default">{{ todoStore.tooltip }}</p>
      </div>
      <UTooltip text="Close">
        <button
          class="rounded p-0.5 text-muted transition-colors hover:bg-accented hover:text-default cursor-pointer"
          title="Close"
          @click="$emit('close')"
        >
          <UIcon
            name="i-lucide-x"
            class="size-3.5"
          />
        </button>
      </UTooltip>
    </div>

    <form
      class="flex items-center gap-2 border-b border-default px-4 py-3"
      @submit.prevent="submitTask"
    >
      <UFieldGroup size="sm">
        <UInput
          v-model="draft"
          class="flex-1"
          placeholder="Add a task"
        />
        <UButton
          type="submit"
          icon="i-lucide-plus"
          label="Add"
          variant="subtle"
        />
      </UFieldGroup>
    </form>

    <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      <div
        v-if="todoStore.sortedTasks.length === 0"
        class="flex h-full flex-col items-center justify-center gap-2 text-center"
      >
        <UIcon
          name="i-lucide-list-checks"
          class="size-8 text-muted"
        />
        <p class="text-sm text-muted">No tasks yet</p>
      </div>

      <div
        v-else
        class="space-y-2"
      >
        <div
          v-for="task in todoStore.sortedTasks"
          :key="task.id"
          class="flex items-start gap-2 rounded-md border border-default bg-default px-3 py-2"
        >
          <UTooltip :text="task.done ? 'Mark incomplete' : 'Mark complete'">
            <button
              class="mt-0.5 rounded-sm text-muted transition-colors hover:text-default cursor-pointer"
              :title="task.done ? 'Mark incomplete' : 'Mark complete'"
              @click="todoStore.toggleTask(task.id)"
            >
              <UIcon
                :name="task.done ? 'i-lucide-circle-check' : 'i-lucide-circle'"
                class="size-4"
              />
            </button>
          </UTooltip>
          <p
            class="min-w-0 flex-1 text-sm leading-relaxed"
            :class="task.done ? 'text-muted line-through' : 'text-default'"
          >
            {{ task.text }}
          </p>
          <UTooltip text="Delete">
            <button
              class="rounded p-0.5 text-muted transition-colors hover:bg-accented hover:text-error cursor-pointer"
              title="Delete"
              @click="todoStore.removeTask(task.id)"
            >
              <UIcon
                name="i-lucide-trash-2"
                class="size-3.5"
              />
            </button>
          </UTooltip>
        </div>
      </div>
    </div>

    <div class="flex items-center justify-between border-t border-default px-4 py-3">
      <UButton
        size="xs"
        variant="ghost"
        color="neutral"
        icon="i-lucide-eraser"
        label="Clear Completed"
        :disabled="todoStore.doneCount === 0"
        @click="todoStore.clearCompleted()"
      />
      <UButton
        size="xs"
        icon="i-lucide-pin"
        label="Pin to Chat"
        @click="todoStore.pinSnapshot()"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useTodoWidgetStore } from '@renderer/stores/todoWidget'

defineEmits<{ close: [] }>()

const todoStore = useTodoWidgetStore()
const draft = ref('')

function submitTask(): void {
  if (!draft.value.trim()) return
  todoStore.addTask(draft.value)
  draft.value = ''
}
</script>
