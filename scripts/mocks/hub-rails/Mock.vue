<template>
  <div
    class="relative flex h-dvh text-sm"
    @keydown.esc="side = null"
  >
    <Left
      :side="side"
      @new="newChat"
      @side="side = $event"
      @reply="reply"
    />
    <main class="flex min-w-0 flex-1 flex-col bg-default">
      <header class="flex items-center justify-between gap-2 px-3 py-2 sm:px-5 sm:py-3">
        <UDropdownMenu
          :items="historyItems"
          :content="{ align: 'start' }"
        >
          <UButton
            variant="ghost"
            color="neutral"
            trailing-icon="i-tabler-chevron-down"
            aria-label="Switch chat"
            class="min-w-0"
            :ui="{ label: 'truncate', trailingIcon: 'size-3.5 text-muted' }"
            :label="titles[chat]"
          />
        </UDropdownMenu>
        <Activity @reply="reply" />
      </header>
      <div
        ref="history"
        class="min-h-0 flex-1 overflow-auto"
      >
        <article
          :key="chat"
          class="mx-auto flex min-h-full max-w-3xl flex-col gap-7 px-5 py-7 text-base leading-7 sm:px-10 lg:py-12"
        >
          <template v-if="chat === 0">
            <p class="ms-auto max-w-[90%] rounded-2xl rounded-br-md bg-elevated px-4 py-2.5">
              We get three minutes to show Harbor on Friday. Where would you start?
            </p>
            <div class="flex items-start gap-3">
              <HubGlyph class="mt-1 size-5 shrink-0 text-primary" />
              <div class="space-y-3">
                <p>
                  Open on an empty chart. Sign up as the first customer and let the first point
                  appear while you’re talking.
                </p>
                <p>
                  Then switch to the full week and show when signups took off. I’d save the settings
                  tour for questions.
                </p>
              </div>
            </div>
            <p class="ms-auto max-w-[90%] rounded-2xl rounded-br-md bg-elevated px-4 py-2.5">
              Can we try that with the current build?
            </p>
            <div class="flex items-start gap-3">
              <HubGlyph class="mt-1 size-5 shrink-0 text-primary" />
              <p>
                Yes. The chart update is in, and Beacon has twelve test accounts ready. Vivi’s
                checking how the empty chart looks on a phone.
              </p>
            </div>
          </template>
          <template v-else-if="chat === 1">
            <p class="ms-auto max-w-[90%] rounded-xl bg-elevated px-4 py-2.5">
              Plan a 30-minute workshop for new contributors. Keep setup optional.
            </p>
            <p class="type-item-title flex items-center gap-2">
              <HubGlyph class="size-5 text-primary" />Codex · Hub chat
            </p>
            <div class="space-y-3 rounded-xl border border-default p-4">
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
          </template>
          <template v-else-if="current">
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
            <p>{{ current.detail ?? current.result }}</p>
          </template>
          <div
            v-else-if="!visibleMessages.length"
            class="my-auto flex flex-col items-center gap-4 text-center"
          >
            <HubGlyph class="size-9 text-primary" />
            <h1 class="text-xl font-medium text-highlighted">What’s on your mind?</h1>
          </div>
          <div
            v-for="(message, i) in visibleMessages"
            :key="i"
            class="ms-auto max-w-[90%] rounded-xl bg-elevated px-4 py-2"
          >
            <p
              v-if="message.to !== 'Hub'"
              class="type-supporting text-primary"
            >
              To {{ message.to }}
            </p>
            <p class="whitespace-pre-wrap wrap-anywhere">{{ message.body }}</p>
          </div>
        </article>
      </div>
      <div class="mx-auto w-full max-w-3xl px-4 pt-2 pb-6 sm:px-10 sm:pb-9">
        <div
          class="rounded-2xl border border-accented bg-muted/50 p-2.5 focus-within:border-primary/60"
        >
          <UTextarea
            v-model="draft"
            aria-label="Hub message"
            variant="none"
            :rows="2"
            class="w-full"
            placeholder="Message…"
            :ui="{ base: 'field-sizing-content min-h-14 max-h-40 resize-none text-base' }"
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
                size="sm"
                :color="target === 'Hub' ? 'neutral' : 'primary'"
                :variant="target === 'Hub' ? 'ghost' : 'soft'"
              />
            </UDropdownMenu>
            <UButton
              class="rounded-full"
              icon="i-tabler-arrow-up"
              aria-label="Send demo message"
              :disabled="!draft.trim()"
              @click="send"
            />
          </div>
        </div>
      </div>
    </main>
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
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import HubGlyph from '@renderer/components/hub/HubGlyph.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { usePopoverResize } from '@renderer/composables/usePopoverResize'
import Activity from './Activity.vue'
import Left from './Left.vue'
import { familiars, jobs, hubChats, source, type Work } from './fixtures'
const titles = ref([...hubChats])
const chat = ref(0)
const historyItems = computed(() =>
  titles.value.map((label, i) => ({
    label,
    icon: chat.value === i ? 'i-tabler-check' : 'i-tabler-message',
    onSelect: () => openChat(i)
  }))
)
const reviewState = ref('review')
const editing = ref(false)
const feedback = ref('')
const current = computed(() =>
  jobs.find((t) => t.space === null && t.title === hubChats[chat.value])
)
const target = ref('Hub')
const drafts = ref<Record<string, string>>({ '0:Hub': 'Let’s rehearse it once before Friday.' })
const draftKey = computed(() => chat.value + ':' + target.value)
const draft = computed({
  get: () => drafts.value[draftKey.value] ?? '',
  set: (text: string) => {
    drafts.value[draftKey.value] = text
  }
})
const messages = ref<{ chat: number; to: string; body: string }[]>([])
const visibleMessages = computed(() => messages.value.filter((m) => m.chat === chat.value))
const history = ref<HTMLElement>()
const side = ref<string | null>(null)
const active = computed(() => familiars.find((f) => f.name === side.value))
const sideUpdate = computed(() => {
  const job = jobs.find((t) => t.who === side.value)
  return job?.detail ?? job?.result
})
const notes = ref<Record<string, string>>({})
const threads = ref<Record<string, string[]>>({})
const { style, startResize, resetSize } = usePopoverResize({
  storageKey: 'mock-hub-rail-size',
  defaultSize: { width: 390, height: 480 },
  minSize: { width: 270, height: 230 }
})
async function showLatest(): Promise<void> {
  await nextTick()
  if (history.value) history.value.scrollTop = history.value.scrollHeight
}
onMounted(showLatest)
function newChat(): void {
  if (titles.value.at(-1) !== 'New chat') titles.value.push('New chat')
  openChat(titles.value.length - 1)
}
async function openChat(i: number): Promise<void> {
  chat.value = i
  target.value = 'Hub'
  side.value = null
  await showLatest()
}
function address(job: Work): string {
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
  side.value = null
  if (task.space === null) openChat(hubChats.indexOf(task.title))
  else target.value = address(task)
}
async function send(): Promise<void> {
  if (!draft.value.trim()) return
  if (titles.value[chat.value] === 'New chat')
    titles.value[chat.value] = draft.value.trim().slice(0, 42)
  messages.value.push({ chat: chat.value, to: target.value, body: draft.value })
  if (familiars.some((f) => f.name === target.value))
    (threads.value[target.value] ??= []).push(draft.value)
  draft.value = ''
  target.value = 'Hub'
  await showLatest()
}
function sendSide(): void {
  const name = side.value
  if (!name || !notes.value[name]?.trim()) return
  const lines = (threads.value[name] ??= [])
  lines.push(notes.value[name])
  notes.value[name] = ''
}
</script>
