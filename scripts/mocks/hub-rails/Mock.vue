<template>
  <div
    class="flex h-dvh flex-col text-sm"
    @keydown.esc="side = null"
  >
    <header class="flex flex-wrap items-center gap-2 border-b border-default bg-default px-3 py-2">
      <HubGlyph class="size-5 text-primary" />
      <h1 class="type-panel-title me-auto text-highlighted">
        Hub 2.0 <span class="type-supporting ms-1 text-muted">Rail study</span>
      </h1>
      <UFieldGroup size="xs">
        <UButton
          v-for="(name, i) in [...views.map((v) => v.label), 'Compare']"
          :key="name"
          :label="name"
          :variant="mode === i ? 'soft' : 'outline'"
          :color="mode === i ? 'primary' : 'neutral'"
          :aria-pressed="mode === i"
          @click="choose(i)"
        />
      </UFieldGroup>
      <USelect
        v-model="scenario"
        :items="scenarios"
        size="xs"
        aria-label="Scenario"
        class="w-32"
        @update:model-value="reset"
      />
      <UButton
        icon="i-tabler-refresh"
        size="xs"
        aria-label="Reset demo"
        title="Reset demo"
        variant="ghost"
        color="neutral"
        @click="reset"
      />
    </header>
    <div
      v-if="mode === 3"
      class="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3"
    >
      <div
        v-for="(option, i) in views"
        :key="i"
        class="flex min-w-72 flex-1 flex-col gap-2"
      >
        <UButton
          variant="ghost"
          color="neutral"
          block
          class="justify-between text-left"
          @click="choose(i)"
        >
          <span class="flex flex-col gap-1"
            ><strong class="type-panel-title text-primary">{{ option.label }}</strong
            ><span class="type-supporting text-muted">{{ option.hint }}</span></span
          >
          <UIcon name="i-tabler-arrow-up-right" />
        </UButton>
        <Rail
          class="flex-1"
          :view="i"
          :work="work"
          @answer="answer"
          @reply="reply($event, i)"
        />
      </div>
    </div>
    <div
      v-else
      class="relative flex min-h-0 flex-1 gap-2 p-2"
    >
      <nav class="flex w-14 shrink-0 flex-col items-center gap-2 overflow-y-auto py-1">
        <UButton
          color="primary"
          variant="soft"
          class="size-11 justify-center rounded-xl"
          title="Show all Spaces"
          aria-label="Show all Spaces"
          @click="filterSpace(-1)"
        >
          <HubGlyph class="size-6" />
        </UButton>
        <div class="my-1 w-6 border-t border-default" />
        <UTooltip
          v-for="(s, i) in spaces"
          :key="s.name"
          :text="'Filter work · ' + s.name"
          :content="{ side: 'right' }"
        >
          <UChip
            color="warning"
            :show="work.some((t) => t.space === i && t.state === 'waiting')"
          >
            <UButton
              class="size-11 justify-center rounded-xl"
              :aria-label="s.name"
              :class="s.color"
              color="neutral"
              :variant="space === i ? 'soft' : 'outline'"
              @click="filterSpace(i)"
              ><UIcon
                :name="s.icon"
                class="size-5"
            /></UButton>
          </UChip>
        </UTooltip>
        <div class="mt-auto mb-1 w-6 border-t border-default pt-1" />
        <UTooltip
          v-for="f in familiars"
          :key="f.name"
          :text="'Chat with ' + f.name"
          :content="{ side: 'right' }"
        >
          <UButton
            color="neutral"
            :variant="side === f.name ? 'soft' : 'ghost'"
            :aria-label="'Chat with ' + f.name"
            class="size-12 justify-center rounded-xl p-0"
            @click="side = side === f.name ? null : f.name"
          >
            <FamiliarAvatar
              :look="f.look"
              :size="44"
              :badge="false"
              :gaze="160"
              :seed="f.id"
              :expression="
                work.some((t) => t.who === f.name && t.state === 'running') ? 'working' : 'idle'
              "
            />
          </UButton>
        </UTooltip>
      </nav>
      <main
        class="fx-panel flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-default bg-default"
        :class="showRail && 'max-[740px]:hidden'"
      >
        <header class="flex items-center gap-2 border-b border-default px-4 py-3">
          <UIcon
            name="i-tabler-messages"
            class="size-4 text-muted"
          />
          <h2 class="type-panel-title flex-1 truncate text-highlighted">Friday demo</h2>
          <UButton
            :icon="
              showRail
                ? 'i-tabler-layout-sidebar-right-collapse'
                : 'i-tabler-layout-sidebar-right-expand'
            "
            :label="!showRail && pending ? pending + ' need you' : undefined"
            :aria-label="showRail ? 'Hide rail' : 'Show rail'"
            variant="ghost"
            :color="!showRail && pending ? 'warning' : 'neutral'"
            size="sm"
            @click="showRail = !showRail"
          />
        </header>
        <div
          ref="history"
          class="min-h-0 flex-1 overflow-auto"
        >
          <article class="mx-auto flex max-w-2xl flex-col gap-5 p-5 leading-6 lg:p-8">
            <p
              class="ms-auto max-w-[90%] rounded-xl rounded-br-sm bg-elevated px-4 py-2.5 text-highlighted"
            >
              Get Harbor and Beacon ready for Friday’s demo. Test everything, but check with me
              before publishing.
            </p>
            <div class="flex items-center gap-2">
              <HubGlyph class="size-5 text-primary" />
              <span class="type-item-title text-highlighted">Hub</span>
              <span class="type-supporting text-muted">10:24 AM</span>
            </div>
            <p class="-mt-3">
              I’ve split the work across both Spaces. Codex has the demo build, Claude is testing
              the API, and Vivi is checking the layouts.
            </p>
            <div class="rounded-xl border border-default px-4 py-3">
              <div class="flex items-center gap-2">
                <UIcon
                  name="i-tabler-route"
                  class="size-4 text-primary"
                />
                <h3 class="type-item-title flex-1 text-highlighted">Friday demo</h3>
                <span class="type-supporting text-muted"
                  >{{ demo.filter((t) => t.state === 'done').length }} of
                  {{ demo.length }} done</span
                >
              </div>
              <div class="my-3 flex gap-1.5">
                <span
                  v-for="task in demo"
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
                v-for="(s, i) in spaces.slice(0, 2)"
                :key="s.name"
                class="flex flex-wrap items-center gap-2 py-1.5"
              >
                <UIcon
                  :name="s.icon"
                  :class="s.color"
                  class="size-4"
                />
                <span class="type-item-title flex-1">{{ s.name }}</span>
                <span class="type-supporting text-muted">{{ summary(i) }}</span>
              </div>
              <p
                class="type-supporting mt-2 flex items-center gap-2 border-t border-default pt-3 text-muted"
              >
                <UIcon
                  name="i-tabler-lock"
                  class="size-4"
                />Publishing needs your approval
              </p>
            </div>
            <div
              v-for="(message, i) in messages"
              :key="i"
              class="ms-auto max-w-[90%] rounded-xl bg-elevated px-4 py-2"
            >
              <p class="type-supporting text-primary">To {{ message.to }}</p>
              <p class="whitespace-pre-wrap wrap-anywhere">{{ message.body }}</p>
            </div>
          </article>
        </div>
        <div class="mx-auto w-full max-w-2xl p-3">
          <div
            class="rounded-xl border border-accented bg-muted/50 p-2 focus-within:border-primary/60"
          >
            <UTextarea
              v-model="draft"
              aria-label="Hub message"
              variant="none"
              :rows="2"
              class="w-full"
              placeholder="Ask or direct work…"
              @keydown.enter.exact.prevent="send"
            />
            <div class="flex items-center justify-between gap-1">
              <UDropdownMenu
                :items="recipients"
                :content="{ side: 'top', align: 'start' }"
              >
                <UButton
                  :label="target"
                  class="min-w-0"
                  :ui="{ label: 'truncate' }"
                  icon="i-tabler-at"
                  trailing-icon="i-tabler-chevron-down"
                  size="xs"
                  :color="target === 'Hub' ? 'neutral' : 'primary'"
                  variant="soft"
                />
              </UDropdownMenu>
              <UButton
                size="sm"
                icon="i-tabler-arrow-up"
                aria-label="Send demo message"
                :disabled="!draft.trim()"
                @click="send"
              />
            </div>
          </div>
        </div>
      </main>
      <aside
        v-if="showRail"
        class="flex w-[clamp(19rem,30vw,26rem)] flex-col gap-2 max-[740px]:w-auto max-[740px]:flex-1"
      >
        <div class="flex items-center gap-1 min-[741px]:hidden">
          <UButton
            label="Hub chat"
            icon="i-tabler-chevron-left"
            size="xs"
            variant="ghost"
            color="neutral"
            @click="showRail = false"
          />
        </div>
        <UButton
          v-if="space >= 0"
          :label="(mode === 2 ? 'Plans involving ' : '') + spaces[space].name"
          trailing-icon="i-tabler-x"
          size="sm"
          variant="soft"
          class="justify-between"
          @click="space = -1"
        />
        <Rail
          :key="mode + '-' + space + '-' + scenario"
          class="flex-1"
          :view="mode"
          :work="filtered"
          @answer="answer"
          @reply="reply($event, mode)"
        />
      </aside>
      <section
        v-if="active"
        :style="style"
        class="absolute bottom-3 left-18 z-20 flex max-h-[calc(100%-1.5rem)] max-w-[calc(100%-5rem)] flex-col rounded-xl border border-accented bg-default p-4 shadow-2xl"
      >
        <div
          role="separator"
          aria-label="Resize height"
          class="absolute inset-x-3 top-0 h-2 cursor-ns-resize"
          @pointerdown="startResize('top', $event)"
          @dblclick="resetSize"
        />
        <div
          role="separator"
          aria-label="Resize width"
          aria-orientation="vertical"
          class="absolute inset-y-3 right-0 flex w-2 cursor-ew-resize items-center"
          @pointerdown="startResize('right', $event)"
          @dblclick="resetSize"
        >
          <span class="h-10 w-1 rounded-full bg-accented" />
        </div>
        <div
          role="separator"
          aria-label="Resize side chat"
          class="absolute top-0 right-0 size-4 cursor-nesw-resize"
          @pointerdown="startResize('top-right', $event)"
          @dblclick="resetSize"
        />
        <header class="flex items-center gap-2 border-b border-default pb-3">
          <FamiliarAvatar
            :look="active.look"
            expression="idle"
            :size="36"
          />
          <h2 class="type-panel-title flex-1 text-highlighted">{{ active.name }}</h2>
          <UButton
            icon="i-tabler-x"
            aria-label="Close side chat"
            variant="ghost"
            color="neutral"
            @click="side = null"
          />
        </header>
        <div class="flex-1 overflow-auto py-4 leading-6">
          <p>{{ sideUpdate }}</p>
          <p
            v-for="(line, i) in threads[active.name]"
            :key="i"
            class="ms-auto mt-3 w-fit max-w-[90%] rounded-xl bg-elevated px-3 py-2 wrap-anywhere"
          >
            {{ line }}
          </p>
        </div>
        <div class="flex items-end gap-1">
          <UTextarea
            v-model="notes[active.name]"
            :placeholder="'Message ' + active.name"
            :rows="2"
            class="flex-1"
            @keydown.enter.exact.prevent="sendSide"
          />
          <UButton
            icon="i-tabler-arrow-up"
            aria-label="Send side message"
            :disabled="!notes[active.name]?.trim()"
            @click="sendSide"
          />
        </div>
      </section>
    </div>
    <footer
      class="type-supporting flex flex-wrap items-center gap-1 border-t border-default px-4 py-2 text-muted"
    >
      <span v-if="mode === 3"
        >Decisions sync across all three. Choose a heading to see it in the Hub.</span
      >
      <template v-else
        ><span class="font-medium text-default">{{ views[mode].hint }}</span> Select a job to reply,
        a Space to filter or a face to chat.</template
      >
      <span class="ms-auto">Simulated work</span>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import HubGlyph from '@renderer/components/hub/HubGlyph.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { usePopoverResize } from '@renderer/composables/usePopoverResize'
import Rail from './Rail.vue'
import { familiars, jobs, spaces, scenarios, stateOf, views, type Work } from './fixtures'

const mode = ref(0)
const scenario = ref(scenarios[0])
const space = ref(-1)
const showRail = ref(true)
const answers = ref<Record<number, string>>({})
const work = computed(() => stateOf(scenario.value, answers.value))
const filtered = computed(() => {
  if (space.value < 0) return work.value
  const local = work.value.filter((t) => t.space === space.value)
  if (mode.value !== 2) return local
  return work.value.filter((t) => local.some((match) => match.plan === t.plan))
})
const pending = computed(() => work.value.filter((t) => t.state === 'waiting').length)
const demo = computed(() => work.value.filter((t) => t.plan === 0))
function summary(index: number): string {
  const tasks = demo.value.filter((t) => t.space === index)
  const open = tasks.filter((t) => t.state !== 'done')
  return open.some((t) => t.state === 'waiting')
    ? 'Needs you'
    : open.length
      ? open.length + ' running'
      : 'Checks passed'
}
const target = ref('Hub')
const initial = 'Can we show the new charts first?'
const drafts = ref<Record<string, string>>({ Hub: initial })
const draft = computed({
  get: () => drafts.value[target.value] ?? '',
  set: (text: string) => {
    drafts.value[target.value] = text
  }
})
const messages = ref<{ to: string; body: string }[]>([])
const history = ref<HTMLElement>()
const side = ref<string | null>(null)
const active = computed(() => familiars.find((f) => f.name === side.value))
const sideUpdate = computed(() => {
  const task = work.value.find((t) => t.who === side.value)
  return task?.state === 'done'
    ? task.result
    : task?.question && task.state === 'waiting'
      ? task.question
      : task?.detail
})
const notes = ref<Record<string, string>>({})
const threads = ref<Record<string, string[]>>({})
const { style, startResize, resetSize } = usePopoverResize({
  storageKey: 'mock-hub-rail-size',
  defaultSize: { width: 390, height: 480 },
  minSize: { width: 270, height: 230 }
})
function filterSpace(i: number): void {
  space.value = space.value === i ? -1 : i
  showRail.value = true
}
function choose(i: number): void {
  mode.value = i
  space.value = -1
  showRail.value = true
  side.value = null
}
function reset(): void {
  answers.value = {}
  drafts.value = { Hub: initial }
  target.value = 'Hub'
  messages.value = []
  notes.value = {}
  threads.value = {}
  choose(mode.value)
}
function answer(id: number, choice: string): void {
  answers.value[id] = choice
}
function address(job: (typeof jobs)[number]): string {
  return spaces[job.space].name + ' · ' + job.who + ' · ' + job.title
}
const recipients = [
  [
    {
      label: 'Hub',
      icon: 'i-tabler-message',
      onSelect: () => {
        target.value = 'Hub'
      }
    }
  ],
  [
    { label: 'Familiars', type: 'label' as const },
    ...familiars.map((f) => ({
      label: f.name,
      icon: 'i-tabler-paw',
      onSelect: () => {
        target.value = f.name
      }
    }))
  ],
  [
    { label: 'Space chats', type: 'label' as const },
    ...jobs
      .filter((t) => !familiars.some((f) => f.name === t.who))
      .map((job) => ({
        label: address(job),
        onSelect: () => {
          target.value = address(job)
        }
      }))
  ]
]
function reply(task: Work, i: number): void {
  if (mode.value !== i) choose(i)
  target.value = address(task)
  if (window.innerWidth <= 740) showRail.value = false
}
async function send(): Promise<void> {
  if (!draft.value.trim()) return
  messages.value.push({ to: target.value, body: draft.value })
  if (familiars.some((f) => f.name === target.value))
    (threads.value[target.value] ??= []).push(draft.value)
  draft.value = ''
  target.value = 'Hub'
  await nextTick()
  if (history.value) history.value.scrollTop = history.value.scrollHeight
}
function sendSide(): void {
  const name = side.value
  if (!name || !notes.value[name]?.trim()) return
  const lines = (threads.value[name] ??= [])
  lines.push(notes.value[name])
  notes.value[name] = ''
}
</script>
