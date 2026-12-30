<template>
  <section class="flex min-h-0 flex-col gap-2">
    <div
      v-if="needs.length"
      class="max-h-[47%] shrink-0 overflow-auto rounded-xl border border-warning/35 bg-default"
    >
      <header
        class="sticky top-0 z-10 flex items-center gap-2 bg-default px-3 pt-3 pb-1 text-warning"
      >
        <UIcon
          name="i-tabler-alert-circle"
          class="size-4"
        />
        <h2 class="type-panel-title">Needs you</h2>
        <UBadge
          :label="needs.length"
          size="sm"
          color="warning"
          variant="soft"
        />
      </header>
      <div
        v-for="task in needs"
        :key="task.id"
        class="border-b border-default px-3 py-2.5 last:border-0"
      >
        <p class="type-supporting text-muted">
          {{ source(task) }} · {{ task.who }} · {{ task.time }}
        </p>
        <p class="type-item-title mt-1 text-highlighted">{{ task.question }}</p>
        <p
          v-if="task.options"
          class="type-supporting mt-1 leading-5 text-muted"
        >
          {{ task.detail }}
        </p>
        <div class="mt-2 flex flex-wrap gap-1">
          <UButton
            v-if="!task.options"
            icon="i-tabler-file-description"
            label="Review in chat"
            size="xs"
            variant="soft"
            color="warning"
            @click="emit('reply', task)"
          />
          <UButton
            v-for="(choice, i) in task.options"
            :key="choice"
            size="xs"
            :color="i ? 'neutral' : 'warning'"
            :variant="i ? 'outline' : 'soft'"
            :label="choice"
            @click="emit('answer', task.id, choice)"
          />
        </div>
      </div>
    </div>
    <div class="min-h-0 flex-1 overflow-auto rounded-xl border border-default bg-default">
      <header class="flex items-center gap-2 px-3 pt-3 pb-2">
        <UIcon
          :name="quiet && !needs.length ? 'i-tabler-circle-check' : 'i-tabler-activity'"
          class="size-4"
          :class="quiet && !needs.length ? 'text-success' : 'text-primary'"
        />
        <h2 class="type-panel-title flex-1 text-highlighted">
          {{ quiet && !needs.length ? 'All clear' : 'Activity' }}
        </h2>
        <span class="type-supporting text-muted">{{
          quiet ? done.length + ' finished' : running.length + ' running'
        }}</span>
      </header>
      <div class="px-2 pb-2">
        <UFieldGroup
          v-if="!quiet || !recap"
          size="xs"
          class="mb-2 flex px-1"
        >
          <UButton
            v-for="option in ['All', 'Hub', 'Spaces', 'Familiars']"
            :key="option"
            :label="option"
            :color="filter === option ? 'primary' : 'neutral'"
            :variant="filter === option ? 'soft' : 'outline'"
            class="flex-1 justify-center"
            @click="filter = option"
          />
        </UFieldGroup>
        <p
          v-else
          class="type-supporting px-1 pb-3 text-muted"
        >
          Since your last visit
        </p>
        <div
          v-for="group in groups"
          :key="group.name"
          class="border-t border-default py-1"
        >
          <UButton
            color="neutral"
            variant="ghost"
            block
            class="gap-2 text-left"
            :aria-expanded="isOpen(group.name)"
            @click="folded[group.name] = isOpen(group.name)"
          >
            <UIcon
              v-if="recap"
              :name="'icon' in group ? group.icon : 'i-tabler-messages'"
              class="size-4 text-muted"
            />
            <span class="type-item-title flex-1 text-highlighted">{{ group.name }}</span>
            <span class="type-supporting text-muted tabular-nums">{{ group.list.length }}</span>
            <UIcon
              :name="isOpen(group.name) ? 'i-tabler-chevron-down' : 'i-tabler-chevron-right'"
              class="size-3 text-muted"
            />
          </UButton>
          <p
            v-if="'summary' in group"
            class="type-supporting mx-2 mb-3 leading-5 text-muted"
          >
            {{ group.summary }}
          </p>
          <template v-if="isOpen(group.name)">
            <div
              v-for="task in group.list"
              :key="task.id"
              class="rounded-lg"
              :class="expanded(task.id) && !quiet && 'bg-elevated/60'"
            >
              <UButton
                color="neutral"
                variant="ghost"
                block
                class="items-start gap-2 py-2 text-left"
                :aria-expanded="expanded(task.id)"
                @click="selected[task.id] = !expanded(task.id)"
              >
                <UIcon
                  :name="task.state === 'done' ? 'i-tabler-circle-check' : 'i-tabler-loader-2'"
                  class="mt-0.5 size-4"
                  :class="
                    task.state === 'done'
                      ? 'text-success'
                      : 'text-info motion-safe:animate-[spin_4s_linear_infinite]'
                  "
                />
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="type-item-title">{{ task.title }}</span>
                  <span class="type-supporting text-muted"
                    ><span :class="task.space === null && 'text-primary'">{{ source(task) }}</span>
                    · {{ task.who }}{{ isFamiliar(task) ? ' · Familiar' : '' }}</span
                  >
                </span>
                <span class="type-supporting text-muted tabular-nums">{{ task.time }}</span>
              </UButton>
              <div
                v-if="expanded(task.id)"
                class="ps-8 pe-2 pb-2"
              >
                <p class="type-supporting mb-1 leading-5">
                  {{
                    task.state === 'done'
                      ? task.result
                      : task.answer
                        ? 'Sent “' + task.answer + '” to ' + task.who + '.'
                        : task.detail
                  }}
                </p>
                <UButton
                  size="xs"
                  :label="task.space === null ? 'Open chat' : 'Reply'"
                  variant="soft"
                  icon="i-tabler-arrow-back-up"
                  @click="emit('reply', task)"
                />
              </div>
            </div>
          </template>
        </div>
        <p
          v-if="!groups.length"
          class="type-supporting p-3 text-muted"
        >
          No matching activity.
        </p>
      </div>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { familiars, source, type Work } from './fixtures'
const props = defineProps<{ work: Work[]; quiet: boolean; recap: boolean }>()
const emit = defineEmits<{ answer: [id: number, choice: string]; reply: [task: Work] }>()
const filter = ref('All')
const selected = reactive<Record<number, boolean>>({})
function expanded(id: number): boolean {
  return selected[id] ?? (props.quiet && !props.recap)
}
const folded = reactive<Record<string, boolean>>({})
function isOpen(name: string): boolean {
  return !(folded[name] ?? props.recap)
}
function isFamiliar(task: Work): boolean {
  return familiars.some((f) => f.name === task.who)
}
const needs = computed(() => props.work.filter((t) => t.state === 'waiting'))
const visible = computed(() =>
  props.work.filter(
    (t) =>
      filter.value === 'All' ||
      (filter.value === 'Hub'
        ? t.space === null
        : filter.value === 'Spaces'
          ? t.space !== null
          : isFamiliar(t))
  )
)
const running = computed(() => visible.value.filter((t) => t.state === 'running'))
const done = computed(() => visible.value.filter((t) => t.state === 'done'))
const groups = computed(() => {
  const all = props.recap
    ? [
        {
          name: 'Friday demo',
          icon: 'i-tabler-link',
          summary: 'The demo build is ready. All 24 API checks and both layouts passed.',
          list: done.value.filter((t) => t.linked)
        },
        {
          name: 'Hub conversations',
          icon: 'i-tabler-messages',
          summary: 'Three names shortlisted and five launch checklists compared.',
          list: done.value.filter((t) => t.space === null)
        },
        {
          name: 'Documentation',
          icon: 'i-tabler-notebook',
          summary: 'Pip and Rydia flagged two outdated links across 46 pages.',
          list: done.value.filter((t) => t.space === 2)
        }
      ]
    : [
        { name: 'Running', list: running.value },
        { name: 'Recent results', list: done.value }
      ]
  return all.filter((group) => group.list.length)
})
</script>
