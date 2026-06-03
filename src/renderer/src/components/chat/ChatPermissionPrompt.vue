<template>
  <div
    v-if="requests.length"
    class="mb-2 flex flex-col gap-2"
  >
    <template
      v-for="req in requests"
      :key="req.requestId"
    >
      <!-- Plan approval (ExitPlanMode) — reuse the rich plan card -->
      <ChatPlanCard
        v-if="req.toolName === 'ExitPlanMode'"
        :content="planContent(req)"
        :file-path="planFilePath(req)"
        status="pending"
        :disabled="false"
        @approve="approvePlan(req)"
        @reject="rejectPlan(req)"
        @open-markdown="openPlanMarkdown(req)"
      />

      <!-- AskUserQuestion — present each question's options -->
      <div
        v-else-if="req.toolName === 'AskUserQuestion'"
        class="rounded-lg border border-primary/40 bg-elevated/40"
      >
        <div class="flex items-center gap-2 px-3 py-2">
          <UIcon
            name="i-lucide-circle-help"
            class="size-4 shrink-0 text-primary"
          />
          <span class="text-sm font-medium text-highlighted">The agent needs your input</span>
        </div>
        <div class="flex flex-col gap-3 px-3 pb-3">
          <div
            v-for="(q, qi) in questions(req)"
            :key="qi"
            class="flex flex-col gap-1.5"
          >
            <div class="flex items-baseline gap-2">
              <UBadge
                v-if="q.header"
                :label="q.header"
                size="sm"
                variant="subtle"
                color="neutral"
              />
              <span class="text-sm font-medium text-default">{{ q.question }}</span>
            </div>
            <div class="flex flex-col gap-1">
              <button
                v-for="opt in q.options"
                :key="opt.label"
                type="button"
                class="flex flex-col items-start gap-0.5 rounded-md border px-2.5 py-1.5 text-left transition-colors"
                :class="
                  isSelected(req.requestId, qi, opt.label)
                    ? 'border-primary bg-primary/10 text-highlighted'
                    : 'border-default hover:bg-elevated/60 text-default'
                "
                @click="toggleOption(req, qi, opt.label, q.multiSelect)"
              >
                <span class="text-sm font-medium">{{ opt.label }}</span>
                <span
                  v-if="opt.description"
                  class="text-xs text-muted"
                  >{{ opt.description }}</span
                >
              </button>
            </div>
            <textarea
              v-model="notesFor(req.requestId)[qi]"
              rows="1"
              placeholder="Add a note (optional)…"
              class="mt-0.5 w-full resize-y rounded-md border border-default bg-default px-2 py-1 text-xs text-default placeholder:text-muted/60 focus:border-primary focus:outline-none"
            />
          </div>
          <div class="flex gap-2 pt-0.5">
            <UButton
              icon="i-lucide-check"
              label="Submit"
              size="sm"
              color="primary"
              variant="soft"
              :disabled="!allAnswered(req)"
              @click="submitAnswers(req)"
            />
          </div>
        </div>
      </div>

      <!-- Generic gated tool — allow / deny -->
      <div
        v-else
        class="rounded-lg border border-amber-500/40 bg-amber-500/5"
      >
        <div class="flex items-center gap-2 px-3 py-2">
          <UIcon
            name="i-lucide-shield-alert"
            class="size-4 shrink-0 text-amber-500"
          />
          <span class="text-sm font-medium text-highlighted"
            >Allow <code class="font-mono">{{ req.toolName }}</code
            >?</span
          >
        </div>
        <p
          v-if="req.description"
          class="px-3 pb-1 text-xs text-muted"
        >
          {{ req.description }}
        </p>
        <pre
          class="mx-3 mb-2 max-h-32 overflow-auto rounded-md bg-default/60 px-2 py-1.5 text-xs text-muted"
          >{{ inputPreview(req) }}</pre
        >
        <div class="flex gap-2 border-t border-default px-3 py-2">
          <UButton
            icon="i-lucide-check"
            label="Allow"
            size="sm"
            color="primary"
            variant="soft"
            @click="store.allowPermission(convKey, req.requestId)"
          />
          <UButton
            v-if="alwaysAllowMode(req)"
            icon="i-lucide-check-check"
            label="Allow & don't ask again"
            size="sm"
            color="neutral"
            variant="soft"
            @click="allowAlways(req)"
          />
          <UButton
            icon="i-lucide-x"
            label="Deny"
            size="sm"
            color="neutral"
            variant="soft"
            @click="store.denyPermission(convKey, req.requestId)"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive } from 'vue'
import type { PermissionRequest } from '@shared/streamEvents'
import type { ChatMessage } from '@renderer/types'
import { useChatStore } from '@renderer/stores/chat'
import { useMarkdownStore } from '@renderer/stores/markdown'
import { useMarkdownPanel } from '@renderer/composables/useMarkdownPanel'
import ChatPlanCard from './ChatPlanCard.vue'

const props = defineProps<{
  requests: PermissionRequest[]
  conversationId: string | null
}>()

const store = useChatStore()

// The store keys queues by conversation id; a live permission request can only
// originate from a real (non-draft) stream session. Kept reactive so a focus
// switch mid-prompt routes the decision to the right conversation.
const convKey = computed(() => props.conversationId ?? '')

interface QuestionShape {
  question: string
  header?: string
  multiSelect?: boolean
  options: { label: string; description?: string }[]
}

function questions(req: PermissionRequest): QuestionShape[] {
  return (req.toolInput.questions as QuestionShape[] | undefined) ?? []
}

// ── Plan (ExitPlanMode) ────────────────────────────────────────────────
function planContent(req: PermissionRequest): string {
  return (req.toolInput.plan as string | undefined) ?? ''
}
function planFilePath(req: PermissionRequest): string | undefined {
  return req.toolInput.planFilePath as string | undefined
}
function approvePlan(req: PermissionRequest): void {
  // Echo before resolving so the decision sits above the spinner (the plan parts
  // are stripped from the completed message on live approval, so this echo is the
  // only transcript record that a plan was approved).
  recordUserMessage('Approved — proceed with the plan.')
  // Allowing ExitPlanMode releases the agent from plan mode; switching to Auto
  // (acceptEdits) keeps the toggle in sync and stops the execution that follows
  // from prompting on every edit.
  store.allowPermission(convKey.value, req.requestId)
  store.focusedPermissionMode = 'auto'
}
function rejectPlan(req: PermissionRequest): void {
  recordUserMessage('Rejected — please revise the plan. Do not execute yet.')
  // Deny keeps the session in plan mode so the agent revises and re-presents.
  store.denyPermission(
    convKey.value,
    req.requestId,
    'The user rejected this plan. Revise it and present an updated plan — do not execute yet.'
  )
  store.focusedPermissionMode = 'plan'
}
function openPlanMarkdown(req: PermissionRequest): void {
  const markdownStore = useMarkdownStore()
  const { ensureVisible } = useMarkdownPanel()
  const filePath = planFilePath(req) ?? ''
  markdownStore.openTab({
    id: crypto.randomUUID(),
    filename: filePath ? (filePath.split('/').pop() ?? 'plan.md') : 'plan.md',
    filepath: filePath,
    title: 'Agent Plan',
    isDirty: false,
    content: planContent(req)
  })
  ensureVisible()
}

// ── AskUserQuestion ────────────────────────────────────────────────────
// Selections keyed by requestId → (questionIndex → chosen label(s)).
const selections = reactive<Record<string, Record<number, string[]>>>({})
const notes = reactive<Record<string, Record<number, string>>>({})

function selFor(requestId: string): Record<number, string[]> {
  return (selections[requestId] ??= {})
}
function notesFor(requestId: string): Record<number, string> {
  return (notes[requestId] ??= {})
}
function isSelected(requestId: string, qi: number, label: string): boolean {
  return (selFor(requestId)[qi] ?? []).includes(label)
}
function toggleOption(req: PermissionRequest, qi: number, label: string, multi?: boolean): void {
  const sel = selFor(req.requestId)
  const current = sel[qi] ?? []
  if (multi) {
    sel[qi] = current.includes(label) ? current.filter((l) => l !== label) : [...current, label]
  } else {
    sel[qi] = [label]
  }
}
function allAnswered(req: PermissionRequest): boolean {
  const sel = selFor(req.requestId)
  const reqNotes = notesFor(req.requestId)
  // A question is answered by selecting an option OR by typing a free-text note
  // (AskUserQuestion's "Other" path). Requiring a selection would soft-lock the
  // Submit button whenever the user answers purely by note.
  return questions(req).every((_, qi) => (sel[qi]?.length ?? 0) > 0 || !!reqNotes[qi]?.trim())
}
function submitAnswers(req: PermissionRequest): void {
  try {
    const sel = selFor(req.requestId)
    const reqNotes = notesFor(req.requestId)
    const answers: Record<string, string> = {}
    const annotations: Record<string, { notes?: string }> = {}
    questions(req).forEach((q, qi) => {
      const labels = sel[qi] ?? []
      const note = reqNotes[qi]?.trim()
      answers[q.question] = labels.length ? labels.join(', ') : (note ?? '')
      if (note) annotations[q.question] = { notes: note }
    })
    console.log('[PermissionPrompt] submitAnswers', {
      convKey: convKey.value,
      requestId: req.requestId,
      answers,
      annotations
    })
    // Echo the answer into the transcript so the user gets immediate feedback —
    // the CLI blocks the turn until the agent responds, and without this the
    // submit would silently fall back to the prior loading line (appearing to
    // hang). Inserted before answerQuestions so it sits above the spinner.
    recordAnswerInTranscript(req)
    store.answerQuestions(
      convKey.value,
      req.requestId,
      answers,
      Object.keys(annotations).length ? annotations : undefined
    )
    delete selections[req.requestId]
    delete notes[req.requestId]
  } catch (err) {
    console.error('[PermissionPrompt] submitAnswers error:', err)
  }
}

/** Build a readable markdown summary of the user's selections for a question set. */
function answerSummary(req: PermissionRequest): string {
  const sel = selFor(req.requestId)
  const reqNotes = notesFor(req.requestId)
  return questions(req)
    .map((q, qi) => {
      const labels = sel[qi] ?? []
      const note = reqNotes[qi]?.trim()
      const label = q.header || q.question
      const value = labels.length ? labels.join(', ') : (note ?? '')
      let line = `**${label}:** ${value}`
      // If options were picked AND a note added, surface the note on its own line.
      if (labels.length && note) line += `\n\n_${note}_`
      return line
    })
    .join('\n\n')
}

/** Insert the submitted answer as a user message (and persist it to a real conversation). */
function recordAnswerInTranscript(req: PermissionRequest): void {
  recordUserMessage(answerSummary(req))
}

/**
 * Echo a user-side permission decision into the transcript so it survives as
 * visible feedback. The live card resolves over the control protocol (not the
 * normal send path), so without this the action would leave no trace and the UI
 * falls back to the prior loading line — appearing to hang. A live permission
 * request only originates from a real (non-draft) session, so convKey is a
 * persistable conversation id.
 */
function recordUserMessage(content: string): void {
  const msg: ChatMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    content,
    timestamp: new Date().toISOString()
  }
  store.addMessage(msg)
  if (convKey.value) {
    store
      .persistMessage(convKey.value, msg)
      .catch((err) => console.error('[PermissionPrompt] persist decision message error:', err))
  }
}

// ── Generic tools ──────────────────────────────────────────────────────
function inputPreview(req: PermissionRequest): string {
  try {
    return JSON.stringify(req.toolInput, null, 2)
  } catch {
    return ''
  }
}
function alwaysAllowMode(req: PermissionRequest): boolean {
  return !!req.permissionSuggestions?.some((s) => s.type === 'setMode' && s.mode === 'acceptEdits')
}
function allowAlways(req: PermissionRequest): void {
  store.allowPermission(convKey.value, req.requestId)
  // "Don't ask again" === switch the composer toggle to Auto for this thread.
  store.focusedPermissionMode = 'auto'
}
</script>
