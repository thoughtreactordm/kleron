<template>
  <div
    class="flex h-dvh flex-col text-sm"
    @keydown.esc="side = null"
  >
    <header class="flex flex-wrap items-center gap-2 border-b border-default bg-default px-3 py-2">
      <HubGlyph class="size-5 text-primary" />
      <h1 class="type-panel-title me-auto text-highlighted">
        Hub 2.0 <span class="type-supporting ms-1 text-muted">Activity study</span>
      </h1>
      <UFieldGroup size="xs">
        <UButton
          v-for="(label, i) in ['Live work', 'All clear']"
          :key="label"
          :label="label"
          :color="quiet === !!i ? 'primary' : 'neutral'"
          :variant="quiet === !!i ? 'soft' : 'outline'"
          @click="scene(!!i, mode)"
        />
      </UFieldGroup>
      <span class="type-supporting text-muted">When quiet</span>
      <UFieldGroup size="xs">
        <UButton
          v-for="(v, i) in quietViews"
          :key="i"
          :label="v.label"
          :color="quiet && mode === i ? 'primary' : 'neutral'"
          :variant="quiet && mode === i ? 'soft' : 'outline'"
          @click="scene(true, i)"
        />
      </UFieldGroup>
      <UButton
        icon="i-tabler-bell-plus"
        label="Incoming review"
        size="xs"
        variant="outline"
        :color="reviewState === 'review' ? 'warning' : 'neutral'"
        @click="incoming"
      />
      <UButton
        icon="i-tabler-refresh"
        size="xs"
        variant="ghost"
        color="neutral"
        aria-label="Reset demo"
        @click="reset"
      />
    </header>
    <div class="relative flex min-h-0 flex-1 gap-2 p-2">
      <Left
        :open="left"
        :chat="chat"
        :side="side"
        :work="work"
        :class="
          left &&
          'max-[980px]:absolute max-[980px]:inset-y-0 max-[980px]:left-0 max-[980px]:z-10 max-[980px]:bg-default max-[980px]:shadow-xl'
        "
        @toggle="left = !left"
        @chat="openChat"
        @side="side = $event"
        @reply="reply"
      />
      <main
        class="fx-panel flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-default bg-default"
        :class="showRail && 'max-[740px]:hidden'"
      >
        <header class="flex items-center gap-2 border-b border-default px-4 py-3">
          <UIcon
            name="i-tabler-messages"
            class="size-4 text-muted"
          />
          <UButton
            v-if="chat !== 0"
            icon="i-tabler-arrow-left"
            aria-label="Back to Friday demo"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="openChat(0)"
          />
          <h2 class="type-panel-title flex-1 truncate text-highlighted">{{ hubChats[chat] }}</h2>
          <UButton
            v-if="showRail"
            icon="i-tabler-layout-sidebar-right-collapse"
            aria-label="Hide rail"
            color="neutral"
            variant="ghost"
            size="sm"
            @click="showRail = false"
          />
        </header>
        <div
          ref="history"
          class="min-h-0 flex-1 overflow-auto"
        >
          <article
            :key="chat"
            class="mx-auto flex max-w-2xl flex-col gap-5 p-5 leading-6 lg:p-8"
          >
            <template v-if="chat === 0">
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
                    name="i-tabler-link"
                    class="size-4 text-primary"
                  />
                  <h3 class="type-item-title flex-1 text-highlighted">Linked work</h3>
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
                <UButton
                  v-for="t in demo"
                  :key="t.id"
                  color="neutral"
                  variant="ghost"
                  block
                  size="sm"
                  class="justify-start text-start"
                  @click="reply(t)"
                >
                  <UIcon
                    :name="
                      t.state === 'done'
                        ? 'i-tabler-circle-check'
                        : t.state === 'waiting'
                          ? 'i-tabler-alert-circle'
                          : 'i-tabler-loader-2'
                    "
                    :class="
                      t.state === 'done'
                        ? 'text-success'
                        : t.state === 'waiting'
                          ? 'text-warning'
                          : 'text-info'
                    "
                  />
                  <span class="truncate">{{ t.title }}</span><span
                    class="type-supporting ms-auto text-muted"
                    >{{ source(t) }}</span
                  >
                  <UIcon
                    name="i-tabler-arrow-back-up"
                    class="size-3"
                  />
                </UButton>
              </div>
            </template>
            <template v-else-if="chat === 1">
              <p class="ms-auto max-w-[90%] rounded-xl bg-elevated px-4 py-2.5">
                Plan a 30-minute workshop for new contributors. Keep setup optional.
              </p>
              <p class="type-item-title flex items-center gap-2">
                <HubGlyph class="size-5 text-primary" />Codex · Hub chat
              </p>
              <div
                v-if="reviewState"
                class="space-y-3 rounded-xl border border-default p-4"
              >
                <UBadge
                  label="Plan Mode"
                  icon="i-tabler-file-description"
                  variant="soft"
                />
                <h3 class="type-panel-title text-highlighted">First contribution workshop</h3>
                <ol class="list-inside list-decimal space-y-2">
                  <li>Walk through a real issue and its acceptance criteria (5 min).</li>
                  <li>Pair on a fix using a prepared checkout (15 min).</li>
                  <li>Review the patch and share setup instructions (10 min).</li>
                </ol>
                <template v-if="reviewState === 'review'">
                  <p class="type-supporting text-muted">
                    Approval applies to this chat. Codex will wait for your next message.
                  </p>
                  <div class="flex flex-wrap gap-2">
                    <UButton
                      size="sm"
                      label="Approve plan"
                      @click="reviewState = 'approved'"
                    />
                    <UButton
                      size="sm"
                      label="Request changes"
                      color="neutral"
                      variant="outline"
                      @click="editing = !editing"
                    />
                  </div>
                  <template v-if="editing">
                    <UTextarea
                      v-model="feedback"
                      class="w-full"
                      placeholder="What should change?"
                    />
                    <UButton
                      label="Send feedback"
                      :disabled="!feedback.trim()"
                      @click="reviewState = 'revised'"
                    />
                  </template>
                </template>
                <p
                  v-else
                  class="text-success"
                >
                  {{
                    reviewState === 'approved'
                      ? 'Approved. Ready for your next message.'
                      : 'Changes requested · ' + feedback
                  }}
                </p>
              </div>
              <UButton
                v-else
                label="Simulate plan ready"
                icon="i-tabler-bell-plus"
                class="self-start"
                variant="soft"
                @click="incoming"
              />
            </template>
            <template v-else>
              <p class="ms-auto max-w-[90%] rounded-xl bg-elevated px-4 py-2.5">
                {{
                  chat === 2
                    ? 'Suggest three names for a coastal project tracker.'
                    : 'Look for common gaps in release checklists for desktop apps.'
                }}
              </p>
              <p class="type-item-title flex items-center gap-2">
                <HubGlyph class="size-5 text-primary" />{{ current?.who }} · Hub chat
              </p>
              <p>{{ current?.state === 'done' ? current.result : current?.detail }}</p>
            </template>
            <div
              v-for="(message, i) in messages.filter((m) => m.chat === chat)"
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
        <Rail
          :key="mode + '-' + quiet"
          class="flex-1"
          :quiet="quiet"
          :recap="quiet && mode === 0"
          :work="work"
          @answer="answer"
          @reply="reply"
        />
      </aside>
      <div
        v-else
        class="flex flex-col items-center gap-4 pt-1"
      >
        <UChip
          :show="pending > 0"
          :text="pending"
          size="xl"
          inset
          color="warning"
        >
          <UButton
            aria-label="Open activity"
            title="Open activity"
            :icon="pending ? 'i-tabler-alert-circle' : 'i-tabler-activity'"
            :color="pending ? 'warning' : 'neutral'"
            variant="soft"
            @click="showRail = true"
          />
        </UChip>
        <UButton
          v-if="quiet"
          color="neutral"
          variant="ghost"
          class="flex-col"
          aria-label="See results"
          @click="showRail = true"
          ><UIcon
            name="i-tabler-circle-check"
            class="size-4 text-success"
          />{{ work.length - pending }}</UButton
        >
      </div>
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
      <span>{{
        quiet
          ? quietViews[mode].hint
          : 'Expand a Space for its threads. Try Incoming review to see a Hub-only decision.'
      }}</span>
      <span class="ms-auto">Simulated work</span>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import HubGlyph from '@renderer/components/hub/HubGlyph.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { usePopoverResize } from '@renderer/composables/usePopoverResize'
import Rail from './Rail.vue'
import Left from './Left.vue'
import { familiars, jobs, hubChats, quietViews, source, stateOf, type Work } from './fixtures'
const mode = ref(0)
const quiet = ref(false)
const wide = useMediaQuery('(min-width: 981px)')
const leftPreference = ref<boolean>()
const left = computed({
  get: () => leftPreference.value ?? wide.value,
  set: (open: boolean) => {
    leftPreference.value = open
  }
})
const chat = ref(0)
const reviewState = ref('')
const editing = ref(false)
const feedback = ref('')
const showRail = ref(true)
const answers = ref<Record<number, string>>({})
const work = computed(() => stateOf(quiet.value, answers.value, reviewState.value))
const current = computed(() => work.value.find((t) => t.title === hubChats[chat.value]))
const pending = computed(() => work.value.filter((t) => t.state === 'waiting').length)
const demo = computed(() => work.value.filter((t) => t.linked))
const target = ref('Hub')
const initial = 'Can we show the new charts first?'
const drafts = ref<Record<string, string>>({ [hubChats[0]]: initial })
const draftKey = computed(() => (target.value === 'Hub' ? hubChats[chat.value] : target.value))
const draft = computed({
  get: () => drafts.value[draftKey.value] ?? '',
  set: (text: string) => {
    drafts.value[draftKey.value] = text
  }
})
const messages = ref<{ chat: number; to: string; body: string }[]>([])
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
function scene(clear: boolean, i: number): void {
  mode.value = i
  showRail.value = !(clear && i === 1)
  quiet.value = clear
  if (!wide.value && left.value) left.value = false
  side.value = null
}
function incoming(): void {
  reviewState.value = 'review'
  editing.value = false
  feedback.value = ''
  if (!wide.value && left.value) left.value = false
}
function openChat(i: number): void {
  chat.value = i
  target.value = 'Hub'
  side.value = null
  if (!wide.value && left.value) left.value = false
  if (window.innerWidth <= 740) showRail.value = false
  if (history.value) history.value.scrollTop = 0
}
function reset(): void {
  answers.value = {}
  drafts.value = { [hubChats[0]]: initial }
  target.value = 'Hub'
  messages.value = []
  notes.value = {}
  threads.value = {}
  reviewState.value = ''
  chat.value = 0
  leftPreference.value = undefined
  scene(false, 0)
}
function answer(id: number, choice: string): void {
  answers.value[id] = choice
}
function address(job: Pick<Work, 'space' | 'title' | 'who'>): string {
  return source(job) + ' · ' + job.who + ' · ' + job.title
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
      .filter((t) => t.space !== null && !familiars.some((f) => f.name === t.who))
      .map((job) => ({
        label: address(job),
        onSelect: () => {
          target.value = address(job)
        }
      }))
  ]
]
function reply(task: Work): void {
  if (task.space === null) return openChat(hubChats.indexOf(task.title))
  target.value = address(task)
  if (!wide.value && left.value) left.value = false
  if (window.innerWidth <= 740) showRail.value = false
}
async function send(): Promise<void> {
  if (!draft.value.trim()) return
  messages.value.push({ chat: chat.value, to: target.value, body: draft.value })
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
