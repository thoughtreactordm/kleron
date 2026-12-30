<template>
  <section class="flex min-h-0 flex-col gap-2">
    <div
      v-if="needs.length"
      class="max-h-[45%] shrink-0 overflow-auto rounded-xl border border-warning/35 bg-default"
    >
      <header
        class="sticky top-0 z-10 flex items-center gap-2 bg-default px-3 pt-3 pb-2 text-warning"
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
        v-for="job in needs"
        :key="job.id"
        class="border-b border-default px-3 pb-3 last:border-0"
      >
        <UButton
          block
          variant="link"
          color="neutral"
          class="justify-between px-0 text-left"
          @click="expanded = expanded === job.id ? -1 : job.id"
        >
          <span class="type-supporting text-muted"
            >{{ spaces[job.space].name }} · {{ job.who }} · {{ job.time }}</span
          >
          <UIcon :name="expanded === job.id ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'" />
        </UButton>
        <p class="type-item-title text-highlighted">{{ job.question }}</p>
        <p
          v-if="expanded === job.id"
          class="type-supporting mt-1 leading-5 text-muted"
        >
          {{ job.detail }}
        </p>
        <div class="mt-2 flex flex-wrap gap-1">
          <UButton
            v-for="(choice, i) in job.options"
            :key="choice"
            size="xs"
            :color="i ? 'neutral' : 'warning'"
            :variant="i ? 'outline' : 'soft'"
            :label="choice"
            @click="emit('answer', job.id, choice)"
          />
        </div>
      </div>
    </div>
    <div class="min-h-0 flex-1 overflow-auto rounded-xl border border-default bg-default">
      <header class="flex items-center gap-2 px-3 pt-4 pb-2">
        <UIcon
          :name="['i-tabler-activity', 'i-tabler-layout-grid', 'i-tabler-route'][view]"
          class="size-4 text-primary"
        />
        <h2 class="type-panel-title flex-1 text-highlighted">
          {{ ['Activity', 'Spaces', 'Plans'][view] }}
        </h2>
        <span class="type-supporting text-muted">{{
          running.length ? running.length + ' running' : needs.length ? 'Waiting' : 'All clear'
        }}</span>
      </header>
      <div
        v-for="group in groups"
        :key="group.name"
        class="mx-2 border-default py-1"
        :class="view === 1 ? 'my-2 rounded-xl border bg-muted/40 p-1' : 'border-b last:border-0'"
      >
        <UButton
          color="neutral"
          variant="ghost"
          block
          class="gap-2 text-left"
          :aria-expanded="!folded[group.name]"
          @click="folded[group.name] = !folded[group.name]"
        >
          <UIcon
            v-if="view === 1"
            :name="spaces[group.index].icon"
            :class="spaces[group.index].color"
          />
          <span class="type-item-title flex-1 text-highlighted">{{ group.name }}</span>
          <span class="type-supporting text-muted tabular-nums">{{ group.count }}</span>
          <UIcon
            :name="folded[group.name] ? 'i-tabler-chevron-right' : 'i-tabler-chevron-down'"
            class="size-3 text-muted"
          />
        </UButton>
        <div
          v-if="view === 1 && folded[group.name]"
          class="mx-2 mb-2 space-y-1"
        >
          <p class="type-supporting flex items-center gap-2">
            <UIcon
              :name="group.list[0].state === 'done' ? 'i-tabler-circle-check' : 'i-tabler-activity'"
              :class="
                group.list[0].state === 'done'
                  ? 'text-success'
                  : group.list[0].state === 'waiting'
                    ? 'text-warning'
                    : 'text-info'
              "
            />
            {{
              group.list[0].state === 'done'
                ? group.list[0].result
                : group.list[0].who + ' · ' + group.list[0].title
            }}
          </p>
          <p class="type-supporting text-muted">
            {{ group.list.filter((t) => t.state === 'done').length }} finished · Updated
            {{ group.list[0].time }} ago
          </p>
        </div>
        <div
          v-if="view === 2"
          class="mx-2 mb-2 flex gap-1"
          :aria-label="group.count"
        >
          <span
            v-for="task in group.list"
            :key="task.id"
            class="h-1 flex-1 rounded-full"
            :class="
              task.state === 'done'
                ? 'bg-success'
                : task.state === 'waiting'
                  ? 'bg-warning'
                  : 'bg-info/50'
            "
          />
        </div>
        <div
          v-if="view === 2"
          class="mx-2 mb-2 rounded-lg bg-elevated/60 p-2"
        >
          <p class="type-supporting mb-1 flex items-center gap-2 text-primary">
            <UIcon
              name="i-tabler-arrow-forward-up"
              class="size-4"
            />
            {{ nextStep(group.index, group.list) }}
          </p>
          <p
            v-if="group.index === 0"
            class="type-supporting text-muted"
          >
            Ask before publishing
          </p>
        </div>
        <template v-if="!folded[group.name]">
          <div
            v-for="task in group.list"
            :key="task.id"
            class="rounded-lg"
            :class="selected === task.id && 'bg-elevated/60'"
          >
            <UButton
              color="neutral"
              variant="ghost"
              block
              class="items-start gap-2 py-2 text-left"
              :aria-expanded="selected === task.id"
              @click="selected = selected === task.id ? -1 : task.id"
            >
              <UIcon
                v-if="task.state === 'done'"
                name="i-tabler-circle-check"
                class="mt-0.5 size-4 text-success"
              />
              <UIcon
                v-else-if="task.state === 'waiting'"
                name="i-tabler-alert-circle"
                class="mt-0.5 size-4 text-warning"
              />
              <UIcon
                v-else
                name="i-tabler-loader-2"
                class="mt-0.5 size-4 text-info motion-safe:animate-[spin_4s_linear_infinite]"
              />
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="type-item-title">{{ task.title }}</span>
                <span class="type-supporting text-muted"
                  >{{ view === 1 ? '' : spaces[task.space].name + ' · ' }}{{ task.who
                  }}{{ task.state === 'waiting' ? ' · Needs you' : '' }}</span
                >
              </span>
              <span class="type-supporting text-muted tabular-nums">{{ task.time }}</span>
            </UButton>
            <div
              v-if="selected === task.id"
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
                label="Reply"
                variant="soft"
                icon="i-tabler-arrow-back-up"
                @click="emit('reply', task)"
              />
            </div>
          </div>
        </template>
      </div>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { spaces, plans, type Work } from './fixtures'
const props = defineProps<{ view: number; work: Work[] }>()
const emit = defineEmits<{ answer: [id: number, choice: string]; reply: [task: Work] }>()
const expanded = ref(0)
const selected = ref(-1)
const folded = reactive<Record<string, boolean>>({
  ...Object.fromEntries(spaces.map((s) => [s.name, true])),
  [plans[1]]: true
})
function nextStep(index: number, list: Work[]): string {
  if (list.some((t) => t.state === 'waiting'))
    return index ? 'Waiting on link review' : 'Waiting on your decision'
  if (list.every((t) => t.state === 'done'))
    return index ? 'Review the audit' : 'Ready for sign-off'
  return index ? 'Next · Draft fixes after review' : 'Auto · Run preview after checks'
}
const needs = computed(() => props.work.filter((t) => t.state === 'waiting'))
const running = computed(() => props.work.filter((t) => t.state === 'running'))
const groups = computed(() => {
  const done = props.work.filter((t) => t.state === 'done')
  if (props.view === 0)
    return [running.value, done]
      .map((list, index) => ({
        name: index ? 'Recent results' : 'Running',
        index,
        list,
        count: String(list.length)
      }))
      .filter((g) => g.list.length)
  const bySpace = props.view === 1
  return (bySpace ? spaces.map((s) => s.name) : plans)
    .map((name, index) => {
      const list = props.work.filter((t) => (bySpace ? t.space : t.plan) === index)
      const finished = list.filter((t) => t.state === 'done').length
      const count = bySpace
        ? finished === list.length
          ? 'Done'
          : list.length - finished + ' open'
        : finished + ' / ' + list.length + ' done'
      return { name, index, list, count }
    })
    .filter((group) => group.list.length)
})
</script>
