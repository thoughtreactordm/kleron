<template>
  <!-- One squad ask in Needs you (spec-familiar-squad R23, U2), answered in
       place. The row opens the job's chat when it has one. -->
  <div class="flex flex-col">
    <component
      :is="ask.job?.chatId ? UButton : 'div'"
      v-bind="
        ask.job?.chatId ? { color: 'neutral', variant: 'ghost', 'aria-label': 'Open job chat' } : {}
      "
      class="flex items-start gap-2.5 px-1.5 py-1.5 text-start font-normal"
      @click="openJob"
    >
      <span
        v-if="routing"
        class="flex size-6 shrink-0 items-center justify-center rounded-md bg-elevated text-warning"
      >
        <UIcon
          name="i-lucide-split"
          class="size-3.5"
        />
      </span>
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="line-clamp-2 text-sm text-default">{{ ask.label }}</span>
        <span class="truncate text-xs text-muted">{{ context }}</span>
      </span>
    </component>

    <div
      class="flex flex-col gap-1.5 pb-1.5"
      :class="routing ? 'ps-10' : 'ps-1.5'"
    >
      <UTextarea
        v-if="editing"
        v-model="draft"
        autoresize
        :rows="3"
        :maxrows="10"
        size="sm"
        class="me-1.5"
        aria-label="The draft to send"
      />
      <blockquote
        v-else-if="quote"
        class="me-1.5 line-clamp-4 border-s-2 border-default ps-2 text-xs whitespace-pre-line text-muted"
      >
        {{ quote }}
      </blockquote>
      <span
        v-if="ask.ask.kind === 'delete'"
        class="truncate font-mono text-xs text-muted"
        >{{ ask.ask.target }}</span
      >
      <UTextarea
        v-if="hinting"
        v-model="hint"
        autoresize
        autofocus
        :rows="2"
        :maxrows="6"
        size="sm"
        class="me-1.5"
        placeholder="What should it try differently?"
        aria-label="Your hint"
      />
      <p
        v-if="ask.error"
        class="text-xs text-error"
      >
        {{ ask.error }}
      </p>

      <div class="flex flex-wrap gap-1.5">
        <!-- route: the app asks who takes the card -->
        <template v-if="ask.ask.kind === 'route'">
          <UButton
            v-for="f in ask.options"
            :key="f.id"
            :label="f.name"
            size="xs"
            color="neutral"
            variant="soft"
            :loading="busy === f.id"
            :disabled="!!busy"
            @click="pick(f)"
          >
            <template #leading>
              <FamiliarAvatar
                :look="squadLook(f)"
                expression="idle"
                :size="16"
              />
            </template>
          </UButton>
        </template>

        <template v-else-if="ask.ask.kind === 'post'">
          <UButton
            icon="i-lucide-send"
            label="Send"
            size="xs"
            color="primary"
            variant="soft"
            :loading="busy === 'do'"
            :disabled="!!busy || (editing && !draft.trim())"
            @click="send"
          />
          <UButton
            v-if="!editing"
            icon="i-lucide-pencil"
            label="Edit"
            size="xs"
            color="neutral"
            variant="soft"
            :disabled="!!busy"
            @click="startEdit"
          />
          <UButton
            v-else
            label="Cancel"
            size="xs"
            color="neutral"
            variant="ghost"
            :disabled="!!busy"
            @click="editing = false"
          />
          <UButton
            label="Dismiss"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="busy === 'dismiss'"
            :disabled="!!busy"
            @click="act('dismiss')"
          />
        </template>

        <template v-else-if="ask.ask.kind === 'delete'">
          <UButton
            icon="i-lucide-trash-2"
            label="Delete"
            size="xs"
            color="error"
            variant="soft"
            :loading="busy === 'do'"
            :disabled="!!busy"
            @click="act('do')"
          />
          <UButton
            label="Keep"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="busy === 'dismiss'"
            :disabled="!!busy"
            @click="act('dismiss')"
          />
        </template>

        <template v-else-if="ask.ask.kind === 'spend'">
          <UButton
            icon="i-lucide-check"
            label="Allow once"
            size="xs"
            color="primary"
            variant="soft"
            :loading="busy === 'do'"
            :disabled="!!busy"
            @click="act('do')"
          />
          <UPopover v-model:open="raising">
            <UButton
              icon="i-lucide-trending-up"
              label="Raise allowance"
              size="xs"
              color="neutral"
              variant="soft"
              :loading="busy === 'raise'"
              :disabled="!!busy"
            />
            <template #content>
              <div class="flex w-56 flex-col gap-2 p-3">
                <span class="text-xs text-muted">The squad's weekly allowance</span>
                <UInputNumber
                  v-model="allowance"
                  :min="0"
                  :step="1"
                  size="sm"
                  :format-options="{ style: 'currency', currency: 'USD' }"
                />
                <UButton
                  label="Raise"
                  size="xs"
                  color="primary"
                  block
                  :disabled="allowance <= currentAllowance"
                  @click="raise"
                />
              </div>
            </template>
          </UPopover>
          <UButton
            label="Wait"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="busy === 'dismiss'"
            :disabled="!!busy"
            @click="act('dismiss')"
          />
        </template>

        <!-- U17's ways out, once the job really is stuck; a running job's own
             note is just read. Take over comes with job chats (WS37-13). -->
        <template v-else-if="ask.ask.kind === 'stuck' && ask.job?.state === 'stuck'">
          <template v-if="hinting">
            <UButton
              icon="i-lucide-rotate-ccw"
              label="Retry"
              size="xs"
              color="primary"
              variant="soft"
              :loading="busy === 'retry'"
              :disabled="!!busy || !hint.trim()"
              @click="retry"
            />
            <UButton
              label="Cancel"
              size="xs"
              color="neutral"
              variant="ghost"
              :disabled="!!busy"
              @click="hinting = false"
            />
          </template>
          <template v-else>
            <UButton
              icon="i-lucide-lightbulb"
              label="Give a hint and retry"
              size="xs"
              color="primary"
              variant="soft"
              :disabled="!!busy"
              @click="hinting = true"
            />
            <UButton
              v-if="ask.job?.cardId"
              icon="i-lucide-undo-2"
              label="Move to To Do"
              size="xs"
              color="neutral"
              variant="soft"
              :loading="busy === 'todo'"
              :disabled="!!busy"
              @click="moveToTodo"
            />
            <UButton
              v-else
              label="Dismiss"
              size="xs"
              color="neutral"
              variant="ghost"
              :loading="busy === 'do'"
              :disabled="!!busy"
              @click="act('do')"
            />
          </template>
        </template>

        <UButton
          v-else-if="ask.ask.kind === 'stuck'"
          label="Got it"
          size="xs"
          color="neutral"
          variant="soft"
          :loading="busy === 'do'"
          :disabled="!!busy"
          @click="act('do')"
        />

        <template v-else-if="ask.ask.kind === 'handoff'">
          <UButton
            icon="i-lucide-file-plus"
            label="File it"
            size="xs"
            color="primary"
            variant="soft"
            :loading="busy === 'do'"
            :disabled="!!busy"
            @click="act('do')"
          />
          <UButton
            label="Dismiss"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="busy === 'dismiss'"
            :disabled="!!busy"
            @click="act('dismiss')"
          />
        </template>

        <UButton
          v-else
          label="Dismiss"
          size="xs"
          color="neutral"
          variant="ghost"
          :loading="busy === 'dismiss'"
          :disabled="!!busy"
          @click="act('dismiss')"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import UButton from '@nuxt/ui/components/Button.vue'
import type { SquadFamiliarRef } from '@shared/familiar/squad'
import type { SquadAskView } from '@shared/familiar/squadThread'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadBoardStore } from '@renderer/stores/squadBoard'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'

const props = defineProps<{ ask: SquadAskView; spaceName: string }>()

const squad = useSquadStatusStore()
const squadBoard = useSquadBoardStore()
const threads = useSquadThreads()
const settings = useSettingsStore()

const routing = computed(() => props.ask.ask.kind === 'route')
const context = computed(() =>
  [
    props.spaceName,
    props.ask.job?.title ?? (routing.value ? 'Agent To Do' : null),
    timeAgo(props.ask.createdAt)
  ]
    .filter(Boolean)
    .join(' · ')
)
/** A post's draft, or the card a hand-off would file. */
const quote = computed(() => {
  const a = props.ask.ask
  return a.kind === 'post' ? a.draft : a.kind === 'handoff' ? a.body : null
})

/** The button whose action is running. */
const busy = ref<string | null>(null)

async function run(key: string, title: string, fn: () => Promise<void>): Promise<boolean> {
  busy.value = key
  try {
    await fn()
    return true
  } catch (error) {
    notifyError({ title, error })
    return false
  } finally {
    busy.value = null
  }
}

function openJob(): Promise<void> | undefined {
  const job = props.ask.job
  if (!job?.chatId || !props.ask.spaceId) return
  // openJobChat reports its own failures.
  return threads.openJobChat(props.ask.spaceId, job.chatId)
}

const VERB: Record<string, string> = {
  post: 'send that',
  delete: 'delete that',
  spend: 'allow that spend',
  stuck: 'dismiss that',
  handoff: 'file that card'
}

function act(action: 'do' | 'dismiss'): Promise<boolean> {
  const what = action === 'dismiss' ? 'dismiss that' : (VERB[props.ask.ask.kind] ?? 'do that')
  return run(action, `Couldn't ${what}`, () => squad.actOnAsk(props.ask.id, action))
}

// ── post: Send, Edit, Dismiss ────────────────────────────────────────────────

const editing = ref(false)
const draft = ref('')

function startEdit(): void {
  if (props.ask.ask.kind === 'post') draft.value = props.ask.ask.draft
  editing.value = true
}

async function send(): Promise<void> {
  const a = props.ask.ask
  if (a.kind !== 'post') return
  const text = editing.value ? draft.value : a.draft
  busy.value = 'do'
  try {
    await squad.actOnAsk(props.ask.id, 'do', editing.value ? text : undefined)
    editing.value = false
  } catch (error) {
    // A target Kleron can't send to (an email, a channel) is sent by hand.
    notifyError({
      title: "Couldn't send that",
      error,
      actions: [
        {
          label: 'Copy draft',
          icon: 'i-lucide-copy',
          onClick: () => {
            navigator.clipboard
              .writeText(text)
              .catch((err) => notifyError({ title: "Couldn't copy the draft", error: err }))
          }
        }
      ]
    })
  } finally {
    busy.value = null
  }
}

// ── spend: Allow once, Raise allowance, Wait (U18) ───────────────────────────

const raising = ref(false)
const currentAllowance = computed(() => settings.get('familiar.squad.allowanceUsdPerWeek'))
const allowance = ref(0)

watch(raising, (open) => {
  if (open) allowance.value = currentAllowance.value + 5
})

async function raise(): Promise<void> {
  raising.value = false
  // The job starts once nothing else holds it, and its ask closes then.
  await run('raise', "Couldn't raise the allowance", () =>
    settings.set('familiar.squad.allowanceUsdPerWeek', allowance.value)
  )
}

// ── stuck: Give a hint and retry, Move to To Do (U17) ────────────────────────

const hinting = ref(false)
const hint = ref('')

async function retry(): Promise<void> {
  const job = props.ask.job
  if (!job) return
  const ok = await run('retry', "Couldn't retry the job", () => squad.retryJob(job.id, hint.value))
  if (ok) hinting.value = false
}

function moveToTodo(): Promise<boolean> | undefined {
  const job = props.ask.job
  if (!job) return
  return run('todo', "Couldn't move the card to To Do", () => squad.moveStuckToTodo(job.id))
}

// ── route: one button per Familiar offered (R10) ─────────────────────────────

function pick(f: SquadFamiliarRef): Promise<boolean> {
  return run(f.id, `Couldn't hand it to ${f.name}`, async () => {
    await squadBoard.answerRoute(props.ask.id, f.id)
    await squad.refresh()
  })
}
</script>
