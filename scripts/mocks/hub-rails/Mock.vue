<template>
  <div
    class="relative flex h-dvh gap-2 overflow-hidden bg-canvas p-2 text-sm sm:gap-4 sm:p-3"
    @keydown.esc="side = null"
  >
    <Backdrop />
    <Left
      v-model:open="expanded"
      :side="side"
      :attached="attached"
      :answer="answer"
      class="z-10"
      :class="
        expanded &&
        'max-[800px]:absolute max-[800px]:inset-y-0 max-[800px]:left-0 max-[800px]:bg-canvas max-[800px]:px-3 max-[800px]:shadow-lg'
      "
      @side="side = $event"
      @attach="toggleSpace"
      @reply="reply"
    />
    <main
      class="relative mx-auto flex min-w-0 max-w-4xl flex-1 flex-col gap-3"
      @dragover.prevent
      @drop.prevent="dropSpace"
    >
      <header class="flex items-center gap-3 px-1 py-2 sm:gap-4">
        <Logo
          width="48"
          height="48"
          sheen-once
          class="size-9 shrink-0 text-primary sm:size-12"
        />
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <h1
            class="font-brand text-xl font-semibold leading-none tracking-tight text-highlighted sm:text-2xl"
          >
            Kleron
          </h1>
          <p class="hidden truncate text-xs text-muted min-[490px]:block">{{ today }}</p>
        </div>
        <Activity
          v-model:answer="answer"
          @reply="reply"
        />
      </header>
      <div
        class="fx-panel flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-default bg-default"
      >
        <header class="flex items-center gap-2 border-b border-default px-3 py-2">
          <UDropdownMenu
            :items="historyItems"
            :content="{ align: 'start' }"
          >
            <UButton
              icon="i-tabler-messages"
              aria-label="Switch chat"
              :label="titles[chat] === 'New chat' ? 'Hub chats' : titles[chat]"
              color="neutral"
              variant="ghost"
              trailing-icon="i-tabler-chevron-down"
              size="sm"
              class="min-w-0"
              :ui="{ label: 'truncate' }"
            />
          </UDropdownMenu>
          <UButton
            class="ms-auto shrink-0"
            label="New chat"
            icon="i-tabler-plus"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="newChat"
          />
        </header>
        <div
          ref="history"
          class="min-h-0 flex-1 overflow-auto"
        >
          <article
            :key="chat"
            class="mx-auto flex min-h-full max-w-3xl flex-col gap-4 px-4 py-5 text-sm leading-6 sm:px-7"
          >
            <template v-if="chat === 0">
              <UChatMessage
                id="brief"
                role="user"
                :parts="[]"
                side="right"
                variant="soft"
                class="chat-msg-root"
              >
                <template #content>
                  <div class="mb-2 flex flex-wrap gap-2">
                    <UBadge
                      v-for="s in spaces.slice(0, 2)"
                      :key="s.name"
                      :label="s.name"
                      :icon="s.icon"
                      color="neutral"
                      variant="outline"
                    />
                  </div>
                  Are we ready to rehearse Friday’s demo? Check the build and the API. Hold off on
                  publishing.
                </template>
              </UChatMessage>
              <UChatMessage
                id="check"
                role="assistant"
                :parts="[]"
                side="left"
                variant="ghost"
                class="chat-msg-root"
                :ui="{ body: 'flex-1' }"
              >
                <template #content>
                  <div class="space-y-3">
                    <UButton
                      :icon="details ? 'i-tabler-chevron-down' : 'i-tabler-chevron-right'"
                      label="Checked Harbor and Beacon API"
                      color="neutral"
                      variant="link"
                      size="xs"
                      class="px-0"
                      :aria-expanded="details"
                      @click="details = !details"
                    />
                    <div
                      v-if="details"
                      class="space-y-1 border-l border-default ps-2"
                    >
                      <UButton
                        v-for="t in jobs.filter((t) => t.space !== null && t.space < 2)"
                        :key="t.title"
                        size="xs"
                        variant="ghost"
                        block
                        color="neutral"
                        class="justify-start text-left"
                        @click="reply(t)"
                      >
                        <span class="flex-1">{{ source(t) }} · {{ t.who }} · {{ t.title }}</span>
                        <UIcon
                          name="i-tabler-arrow-back-up"
                          class="size-3"
                        />
                      </UButton>
                    </div>
                    <p>
                      The new charts are in Harbor and Beacon has twelve test accounts ready. Claude
                      has passed 18 of 24 checks. Vivi’s still checking the layout on a phone.
                    </p>
                    <p>
                      Staging is rate-limited. We can rehearse with sample data now and switch back
                      to live signups before Friday.
                    </p>
                  </div>
                </template>
              </UChatMessage>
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
              <h1 class="text-xl font-medium text-highlighted">Start a Hub chat</h1>
              <p class="type-supporting text-muted">
                Add a Space from the left, or start with a question.
              </p>
            </div>
            <div
              v-for="(message, index) in visibleMessages"
              :key="index"
              class="ms-auto max-w-[90%] rounded-xl bg-elevated px-4 py-2"
            >
              <p
                v-if="message.to !== 'Hub'"
                class="type-supporting text-primary"
              >
                To {{ message.to }}
              </p>
              <div
                v-if="message.spaces.length"
                class="mb-2 flex flex-wrap gap-1"
              >
                <UBadge
                  v-for="i in message.spaces"
                  :key="i"
                  :label="spaces[i].name"
                  :icon="spaces[i].icon"
                  color="neutral"
                  variant="outline"
                />
              </div>
              <p class="whitespace-pre-wrap wrap-anywhere">{{ message.body }}</p>
            </div>
          </article>
        </div>
        <div class="p-2 sm:p-3">
          <UChatPrompt
            v-model="draft"
            aria-label="Hub message"
            placeholder="Message Kleron…"
            variant="subtle"
            :rows="2"
            :autoresize="false"
            :ui="{ base: 'field-sizing-content pe-14 min-h-14 max-h-40 resize-none' }"
            class="w-full"
            @submit="send"
          >
            <template
              v-if="target === 'Hub' && attached.length"
              #header
            >
              <div class="flex flex-wrap gap-1">
                <UButton
                  v-for="i in attached"
                  :key="i"
                  size="xs"
                  variant="subtle"
                  color="neutral"
                  :icon="spaces[i].icon"
                  :label="spaces[i].name"
                  trailing-icon="i-tabler-x"
                  :aria-label="'Remove ' + spaces[i].name"
                  @click="toggleSpace(i)"
                />
              </div>
            </template>
            <template #trailing
              ><UChatPromptSubmit
                aria-label="Send demo message"
                :disabled="!draft.trim()"
            /></template>
            <template #footer>
              <div class="flex w-full flex-wrap items-center gap-1">
                <Picker v-if="target === 'Hub'" />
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
              </div>
            </template>
          </UChatPrompt>
        </div>
      </div>
    </main>
    <section
      v-if="active"
      :style="style"
      :class="
        expanded
          ? 'left-4 min-[801px]:left-68 min-[801px]:max-w-[calc(100%-18rem)] xl:left-76 xl:max-w-[calc(100%-20rem)]'
          : 'left-18'
      "
      class="absolute bottom-3 z-20 flex max-h-[calc(100%-1.5rem)] max-w-[calc(100%-5rem)] flex-col rounded-xl border border-accented bg-default p-4 shadow-2xl"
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
import { useMediaQuery } from '@vueuse/core'
import Logo from '@renderer/components/layout/Logo.vue'
import Backdrop from './Backdrop.vue'
import Picker from '../composer-picker/FlowA.vue'
import { state as picker } from '../composer-picker/fixtures'
import HubGlyph from '@renderer/components/hub/HubGlyph.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { usePopoverResize } from '@renderer/composables/usePopoverResize'
import Activity from './Activity.vue'
import Left from './Left.vue'
import { familiars, jobs, hubChats, spaces, source, type Work } from './fixtures'
const wide = useMediaQuery('(min-width: 801px)')
const pinned = ref<boolean>()
const expanded = computed({
  get: () => pinned.value ?? wide.value,
  set: (value: boolean) => {
    pinned.value = value
  }
})
const today = new Date().toLocaleDateString(undefined, {
  weekday: 'long',
  month: 'long',
  day: 'numeric'
})
const details = ref(false)
const answer = ref('')
picker.mode = 'default'
const titles = ref([...hubChats])
const chat = ref(0)
const historyItems = computed(() =>
  titles.value.map((label, i) => ({
    label,
    icon: chat.value === i ? 'i-tabler-check' : 'i-tabler-message',
    onSelect: () => openChat(i)
  }))
)
const context = ref<Record<number, number[]>>({ 0: [0] })
const attached = computed(() => context.value[chat.value] ?? [])
function toggleSpace(i: number): void {
  target.value = 'Hub'
  context.value[chat.value] = attached.value.includes(i)
    ? attached.value.filter((id) => id !== i)
    : [...attached.value, i]
  if (!wide.value) expanded.value = false
}
function dropSpace(event: DragEvent): void {
  const raw = event.dataTransfer?.getData('application/x-kleron-space')
  if (!raw) return
  const i = Number(raw)
  if (spaces[i] && !attached.value.includes(i)) toggleSpace(i)
}
const reviewState = ref('review')
const editing = ref(false)
const feedback = ref('')
const current = computed(() =>
  jobs.find((t) => t.space === null && t.title === hubChats[chat.value])
)
const target = ref('Hub')
const drafts = ref<Record<string, string>>({
  '0:Hub': 'Ask Vivi to check the signup flow on mobile too.'
})
const draftKey = computed(() => chat.value + ':' + target.value)
const draft = computed({
  get: () => drafts.value[draftKey.value] ?? '',
  set: (text: string) => {
    drafts.value[draftKey.value] = text
  }
})
const messages = ref<{ chat: number; to: string; body: string; spaces: number[] }[]>([])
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
  if (!wide.value) expanded.value = false
  if (task.space === null) openChat(hubChats.indexOf(task.title))
  else target.value = address(task)
}
async function send(): Promise<void> {
  if (!draft.value.trim()) return
  if (titles.value[chat.value] === 'New chat')
    titles.value[chat.value] = draft.value.trim().slice(0, 42)
  messages.value.push({
    chat: chat.value,
    to: target.value,
    body: draft.value,
    spaces: target.value === 'Hub' ? attached.value : []
  })
  if (familiars.some((f) => f.name === target.value))
    (threads.value[target.value] ??= []).push(draft.value)
  if (target.value === 'Hub') delete context.value[chat.value]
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
