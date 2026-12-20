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
          name="i-tabler-layout-board-split"
          class="size-3.5"
        />
      </span>
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="line-clamp-2 text-sm text-default">{{ heading }}</span>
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
      <SquadDocEditPreview
        v-else-if="ask.ask.kind === 'doc-edit'"
        :ask="ask.ask"
        class="me-1.5"
      />
      <span
        v-if="ask.ask.kind === 'delete'"
        class="truncate font-mono text-xs text-muted"
        >{{ ask.ask.target }}</span
      >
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
            icon="i-tabler-send"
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
            icon="i-tabler-pencil"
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
            icon="i-tabler-trash"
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
            icon="i-tabler-check"
            label="Allow once"
            size="xs"
            color="primary"
            variant="soft"
            :loading="busy === 'do'"
            :disabled="!!busy"
            @click="act('do')"
          />
          <RaiseAllowancePopover>
            <UButton
              icon="i-tabler-trending-up"
              label="Raise allowance"
              size="xs"
              color="neutral"
              variant="soft"
              :disabled="!!busy"
            />
          </RaiseAllowancePopover>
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
             note is just read. -->
        <SquadStuckActions
          v-else-if="ask.ask.kind === 'stuck' && ask.job?.state === 'stuck'"
          :job="ask.job"
          class="me-1.5 basis-full"
          @took-over="openJob"
        >
          <template #default="{ busy: stuckBusy }">
            <UButton
              v-if="!ask.job.cardId"
              label="Dismiss"
              size="xs"
              color="neutral"
              variant="ghost"
              :loading="busy === 'do'"
              :disabled="!!busy || stuckBusy"
              @click="act('do')"
            />
          </template>
        </SquadStuckActions>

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

        <template v-else-if="ask.ask.kind === 'doc-edit'">
          <UButton
            icon="i-tabler-check"
            :label="ask.ask.target === 'you' ? 'Update About you' : 'Apply to playbook'"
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

        <template v-else-if="ask.ask.kind === 'memory'">
          <UButton
            :icon="ask.ask.op === 'retire' ? 'i-tabler-eraser' : 'i-tabler-check'"
            :label="ask.ask.op === 'retire' ? 'Forget it' : 'Keep it'"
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

        <template v-else-if="ask.ask.kind === 'handoff'">
          <UButton
            icon="i-tabler-file-plus"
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
import { computed, ref } from 'vue'
import UButton from '@nuxt/ui/components/Button.vue'
import type { SquadFamiliarRef } from '@shared/familiar/squad'
import type { SquadAskView } from '@shared/familiar/squadThread'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import RaiseAllowancePopover from './RaiseAllowancePopover.vue'
import SquadDocEditPreview from '@renderer/components/chat/squad/SquadDocEditPreview.vue'
import SquadStuckActions from '@renderer/components/chat/squad/SquadStuckActions.vue'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useBusyAction } from '@renderer/composables/useBusyAction'
import { useSquadBoardStore } from '@renderer/stores/squadBoard'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'

const props = defineProps<{ ask: SquadAskView; spaceName: string }>()

const squad = useSquadStatusStore()
const squadBoard = useSquadBoardStore()
const threads = useSquadThreads()

const routing = computed(() => props.ask.ask.kind === 'route')
const heading = computed(() => {
  const a = props.ask.ask
  if (a.kind === 'doc-edit') {
    if (a.target === 'you') return 'Update About you'
    return props.ask.familiar?.name
      ? `Update ${props.ask.familiar.name}'s playbook`
      : 'Update playbook'
  }
  return props.ask.label
})
const context = computed(() =>
  [
    props.spaceName,
    props.ask.job?.title ?? (routing.value ? 'Agent To Do' : null),
    timeAgo(props.ask.createdAt)
  ]
    .filter(Boolean)
    .join(' · ')
)
/** A post's draft, the card a hand-off would file, or a memory's body. */
const quote = computed(() => {
  const a = props.ask.ask
  if (a.kind === 'memory') return a.entry.body ?? null
  return a.kind === 'post' ? a.draft : a.kind === 'handoff' ? a.body : null
})

/** The button whose action is running. */
const { busy, run } = useBusyAction()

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
  handoff: 'file that card',
  'doc-edit': 'apply that edit',
  memory: 'save that memory'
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
          icon: 'i-tabler-copy',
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

function pick(f: SquadFamiliarRef): Promise<boolean> {
  return run(f.id, `Couldn't hand it to ${f.name}`, async () => {
    await squadBoard.answerRoute(props.ask.id, f.id)
    await squad.refresh()
  })
}
</script>
