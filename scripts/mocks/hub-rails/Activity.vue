<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'end', sideOffset: 8 }"
    @update:open="reset"
  >
    <UButton
      aria-label="Activity"
      :title="waiting ? 'Codex has a question' : 'Activity'"
      color="neutral"
      variant="ghost"
      class="relative"
      size="lg"
    >
      <UIcon
        name="i-tabler-bell"
        class="size-5"
      />
      <span
        v-if="waiting"
        class="absolute end-1.5 top-1.5 size-2 rounded-full bg-primary ring-2 ring-default"
      />
    </UButton>
    <template #content>
      <div class="max-h-[min(70vh,29rem)] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto p-2">
        <div
          v-if="confirmed"
          role="status"
          class="flex items-center gap-2 p-2 text-sm"
        >
          <UIcon
            name="i-tabler-check"
            class="text-success"
          />Sent to Codex · {{ answer }}
        </div>
        <template v-else-if="!browse && waiting">
          <div class="space-y-2 p-2">
            <p class="type-supporting text-muted">Codex in Harbor</p>
            <h3 class="type-panel-title text-highlighted">{{ waiting.question }}</h3>
            <p class="text-sm leading-6">{{ waiting.detail }}</p>
            <div class="flex flex-wrap gap-2 pt-1">
              <UButton
                v-for="(choice, i) in waiting.options"
                :key="choice"
                :label="choice"
                :color="i ? 'neutral' : 'primary'"
                :variant="i ? 'outline' : 'soft'"
                size="sm"
                @click="decide(choice)"
              />
            </div>
          </div>
          <UButton
            label="All activity"
            trailing-icon="i-tabler-chevron-right"
            size="xs"
            variant="ghost"
            color="neutral"
            @click="browse = true"
          />
        </template>
        <template v-else-if="selected">
          <UButton
            icon="i-tabler-arrow-left"
            label="Activity"
            variant="ghost"
            size="sm"
            color="neutral"
            @click="selected = null"
          />
          <div class="space-y-2 p-2">
            <p class="type-supporting text-muted">{{ source(selected) }} · {{ selected.who }}</p>
            <h3 class="type-panel-title text-highlighted">{{ selected.title }}</h3>
            <p class="text-sm leading-6">
              {{
                selected.question
                  ? 'You chose “' + answer + '”.'
                  : (selected.detail ?? selected.result)
              }}
            </p>
            <UButton
              :label="selected.space === null ? 'Open chat' : 'Reply'"
              icon="i-tabler-arrow-back-up"
              size="sm"
              variant="soft"
              @click="reply(selected)"
            />
          </div>
        </template>
        <template v-else>
          <UButton
            v-if="waiting"
            label="Codex has a question"
            icon="i-tabler-message-circle"
            variant="soft"
            block
            class="justify-start"
            @click="browse = false"
          />
          <div
            v-for="group in groups"
            :key="group.name"
          >
            <h3 class="type-supporting px-2 pt-3 pb-1 text-muted">{{ group.name }}</h3>
            <UButton
              v-for="task in group.tasks"
              :key="task.title"
              block
              color="neutral"
              variant="ghost"
              class="justify-between"
              @click="selected = task"
            >
              <span class="truncate">{{ task.title }}</span><span
                class="type-supporting text-muted"
                >{{ source(task) }}</span
              >
            </UButton>
          </div>
        </template>
      </div>
    </template>
  </UPopover>
</template>
<script setup lang="ts">
import { ref, computed } from 'vue'
import { jobs, source, type Work } from './fixtures'
const emit = defineEmits<{ reply: [task: Work] }>()
const open = ref(false)
const browse = ref(false)
const confirmed = ref(false)
function decide(choice: string): void {
  answer.value = choice
  confirmed.value = true
}
const answer = ref('')
const selected = ref<Work | null>(null)
const waiting = computed(() => (answer.value ? null : jobs.find((t) => t.question)))
const groups = computed(() => [
  { name: 'Running', tasks: jobs.filter((t) => t.detail && t !== waiting.value) },
  { name: 'Recently finished', tasks: jobs.filter((t) => !t.detail) }
])
function reset(): void {
  confirmed.value = false
  browse.value = false
  selected.value = null
}
function reply(task: Work): void {
  open.value = false
  emit('reply', task)
}
</script>
