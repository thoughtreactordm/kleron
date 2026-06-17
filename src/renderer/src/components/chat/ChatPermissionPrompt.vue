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
          <span class="type-item-title text-highlighted">The agent needs your input</span>
        </div>
        <div class="flex flex-col gap-3 px-3 pb-3">
          <!-- Progress indicator (multi-step only) -->
          <div
            v-if="isMultiStep(req)"
            class="flex items-center justify-between"
          >
            <span class="text-xs text-muted">
              {{ stepFor(req.requestId) + 1 }} of {{ questions(req).length }}
            </span>
            <div class="flex gap-1">
              <button
                v-for="(_, di) in questions(req)"
                :key="di"
                type="button"
                class="size-1.5 rounded-full transition-colors"
                :class="
                  di === stepFor(req.requestId)
                    ? 'bg-primary'
                    : di < stepFor(req.requestId)
                      ? 'bg-primary/40 cursor-pointer'
                      : 'bg-muted/30'
                "
                :tabindex="di <= stepFor(req.requestId) ? 0 : -1"
                :aria-label="`Go to question ${di + 1}`"
                @click="di <= stepFor(req.requestId) ? (stepIndex[req.requestId] = di) : undefined"
              />
            </div>
          </div>

          <!-- Single visible question -->
          <div
            :key="currentQuestionIndex(req)"
            class="flex flex-col gap-1.5"
          >
            <div class="flex items-baseline gap-2">
              <UBadge
                v-if="currentQuestion(req).header"
                :label="currentQuestion(req).header!"
                size="sm"
                variant="subtle"
                color="neutral"
              />
              <span class="type-item-title text-default">{{ currentQuestion(req).question }}</span>
            </div>
            <div class="flex flex-col gap-1">
              <button
                v-for="opt in currentQuestion(req).options"
                :key="opt.label"
                type="button"
                class="flex flex-col items-start gap-0.5 rounded-md border px-2.5 py-1.5 text-left transition-colors"
                :class="
                  isSelected(req.requestId, currentQuestionIndex(req), opt.label)
                    ? 'border-primary bg-primary/10 text-highlighted'
                    : 'border-default hover:bg-elevated/60 text-default'
                "
                @click="
                  toggleOption(
                    req,
                    currentQuestionIndex(req),
                    opt.label,
                    currentQuestion(req).multiSelect
                  )
                "
              >
                <span class="type-item-title">{{ opt.label }}</span>
                <span
                  v-if="opt.description"
                  class="text-xs text-muted"
                  >{{ opt.description }}</span
                >
              </button>
            </div>
            <textarea
              v-model="notesFor(req.requestId)[currentQuestionIndex(req)]"
              rows="1"
              placeholder="Add a note (optional)…"
              class="mt-0.5 w-full resize-y rounded-md border border-default bg-default px-2 py-1 text-xs text-default placeholder:text-muted/60 focus:border-primary focus:outline-none"
            />
          </div>

          <!-- Navigation -->
          <div class="flex items-center gap-2 pt-0.5">
            <UButton
              v-if="isMultiStep(req) && stepFor(req.requestId) > 0"
              icon="i-lucide-arrow-left"
              label="Back"
              size="sm"
              color="neutral"
              variant="ghost"
              @click="prevStep(req)"
            />
            <div class="flex-1" />
            <UButton
              v-if="isMultiStep(req) && !isLastStep(req)"
              icon="i-lucide-arrow-right"
              label="Next"
              size="sm"
              color="primary"
              variant="soft"
              :disabled="!currentStepAnswered(req)"
              @click="nextStep(req)"
            />
            <UButton
              v-else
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
          <span class="type-item-title text-highlighted"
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
          <UTooltip
            text="Allow this and switch the thread to Auto — future tools run without prompting."
          >
            <UButton
              icon="i-lucide-check-check"
              label="Always allow"
              size="sm"
              color="primary"
              variant="ghost"
              @click="allowAlways(req)"
            />
          </UTooltip>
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
  // Split the turn BEFORE resolving: freeze the planning bubble (collapsing the
  // plan into a locked Approved card), echo the decision, and open a fresh bubble
  // so execution streams below the echo instead of above it. Runs while the
  // permission is still pending so the plan is treated as handled-live.
  store.recordPermissionDecision(convKey.value, 'Approved — proceed with the plan.', 'approved')
  // Allowing ExitPlanMode releases the agent from plan mode; switching to Auto
  // (acceptEdits) keeps the toggle in sync and stops the execution that follows
  // from prompting on every edit.
  store.allowPermission(convKey.value, req.requestId)
  store.focusedPermissionMode = 'auto'
}
function rejectPlan(req: PermissionRequest): void {
  store.recordPermissionDecision(
    convKey.value,
    'Rejected — please revise the plan. Do not execute yet.',
    'rejected'
  )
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
const stepIndex = reactive<Record<string, number>>({})

function stepFor(requestId: string): number {
  return stepIndex[requestId] ?? 0
}

function isMultiStep(req: PermissionRequest): boolean {
  return questions(req).length > 1
}

function currentQuestionIndex(req: PermissionRequest): number {
  return isMultiStep(req) ? stepFor(req.requestId) : 0
}

function currentQuestion(req: PermissionRequest): QuestionShape {
  return questions(req)[currentQuestionIndex(req)]
}

function currentStepAnswered(req: PermissionRequest): boolean {
  const qi = stepFor(req.requestId)
  const sel = selFor(req.requestId)
  const reqNotes = notesFor(req.requestId)
  return (sel[qi]?.length ?? 0) > 0 || !!reqNotes[qi]?.trim()
}

function nextStep(req: PermissionRequest): void {
  const i = stepFor(req.requestId)
  if (i < questions(req).length - 1) stepIndex[req.requestId] = i + 1
}

function prevStep(req: PermissionRequest): void {
  const i = stepFor(req.requestId)
  if (i > 0) stepIndex[req.requestId] = i - 1
}

function isLastStep(req: PermissionRequest): boolean {
  return stepFor(req.requestId) >= questions(req).length - 1
}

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
    delete stepIndex[req.requestId]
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

/**
 * Echo the submitted answer into the transcript and split the turn so the
 * agent's continued response renders below it. The live card resolves over the
 * control protocol (not the normal send path), so without this echo the action
 * would leave no trace and the UI falls back to the prior loading line —
 * appearing to hang. A live permission request only originates from a real
 * (non-draft) session, so convKey is a persistable conversation id.
 */
function recordAnswerInTranscript(req: PermissionRequest): void {
  store.recordPermissionDecision(convKey.value, answerSummary(req))
}

// ── Generic tools ──────────────────────────────────────────────────────
function inputPreview(req: PermissionRequest): string {
  try {
    return JSON.stringify(req.toolInput, null, 2)
  } catch {
    return ''
  }
}
function allowAlways(req: PermissionRequest): void {
  store.allowPermission(convKey.value, req.requestId)
  // Kleron domain tools (kleron_preview_*, kleron_kanban_*) are remembered
  // per-tool in agents.mcp.alwaysAllow — they auto-approve on future prompts
  // without flipping the whole thread to Auto. HTTP-agentic brands
  // (Ollama/OpenRouter/Kimi) have no Auto mode to flip, so ALL their tools use
  // the per-tool list too. Everything else keeps the "switch to Auto" semantics.
  if (req.toolName.startsWith('kleron_') || store.isHttpAgenticConv(convKey.value)) {
    store.addAlwaysAllowTool(req.toolName)
  } else {
    store.focusedPermissionMode = 'auto'
  }
}
</script>
