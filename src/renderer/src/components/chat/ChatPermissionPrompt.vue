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
        tabindex="-1"
        class="fx-card rounded-lg border border-primary/40 bg-elevated/40"
        @keydown.esc="dismissQuestion(req)"
      >
        <div class="flex items-center gap-2 px-3 py-2">
          <UIcon
            name="i-tabler-help-circle"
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
              <span
                :id="`question-${req.requestId}`"
                class="type-item-title text-default"
                >{{ currentQuestion(req).question }}</span
              >
            </div>
            <!-- Toggle buttons rather than a radio group: single- and multi-select
                 questions share them, and aria-pressed reads correctly for both. -->
            <div
              role="group"
              :aria-labelledby="`question-${req.requestId}`"
              class="flex flex-col gap-1"
            >
              <button
                v-for="opt in currentQuestion(req).options"
                :key="opt.label"
                type="button"
                :aria-pressed="isSelected(req.requestId, currentQuestionIndex(req), opt.label)"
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
            <UTextarea
              v-model="notesFor(req.requestId)[currentQuestionIndex(req)]"
              aria-label="Note for this answer"
              :rows="1"
              autoresize
              size="xs"
              placeholder="Add a note (optional)…"
              class="mt-0.5 w-full"
            />
          </div>

          <!-- Navigation -->
          <div class="flex items-center gap-2 pt-0.5">
            <UButton
              v-if="isMultiStep(req) && stepFor(req.requestId) > 0"
              icon="i-tabler-arrow-left"
              label="Back"
              size="sm"
              color="neutral"
              variant="ghost"
              @click="prevStep(req)"
            />
            <div class="flex-1" />
            <UButton
              icon="i-tabler-x"
              label="Skip"
              size="sm"
              color="neutral"
              variant="ghost"
              @click="dismissQuestion(req)"
            />
            <UButton
              v-if="isMultiStep(req) && !isLastStep(req)"
              icon="i-tabler-arrow-right"
              label="Next"
              size="sm"
              color="primary"
              variant="soft"
              :disabled="!currentStepAnswered(req)"
              @click="nextStep(req)"
            />
            <UButton
              v-else
              icon="i-tabler-check"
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

      <!-- Policy-denied — Kleron already refused it; no allow control -->
      <div
        v-else-if="req.policyDenied"
        role="alert"
        class="fx-card rounded-lg border border-error/40 bg-error/5"
      >
        <div class="flex items-center gap-2 px-3 py-2">
          <UIcon
            name="i-tabler-shield-x"
            class="size-4 shrink-0 text-error"
          />
          <span class="type-item-title text-highlighted"
            >Blocked <code class="font-mono">{{ req.toolName }}</code></span
          >
          <UBadge
            label="Denied by policy"
            size="sm"
            color="error"
            variant="subtle"
          />
        </div>
        <p class="px-3 pb-1 text-xs text-muted">
          {{ req.policyDenied?.reason }}
        </p>
        <div
          v-if="shellExtraFields(req).length > 0"
          class="flex flex-wrap gap-x-3 gap-y-0.5 px-3 pb-1.5 font-mono text-xs text-muted"
        >
          <span
            v-for="field in shellExtraFields(req)"
            :key="field.key"
            class="wrap-break-word"
          >
            <span class="text-dimmed">{{ field.key }}:</span> {{ field.value }}
          </span>
        </div>
        <pre
          tabindex="0"
          class="fx-well mx-3 mb-2 max-h-48 overflow-y-auto overflow-x-hidden whitespace-pre-wrap wrap-break-word rounded-md bg-default/60 px-2 py-1.5 font-mono text-xs text-muted"
          >{{ inputPreview(req) }}</pre>
        <div class="flex gap-2 border-t border-default px-3 py-2">
          <UButton
            icon="i-tabler-x"
            label="Dismiss"
            size="sm"
            color="neutral"
            variant="soft"
            @click="decideTool(req, false)"
          />
        </div>
      </div>

      <!-- Generic gated tool — allow / deny, or the agent's own options -->
      <div
        v-else
        class="fx-card rounded-lg border border-warning/40 bg-warning/5"
      >
        <div class="flex items-center gap-2 px-3 py-2">
          <UIcon
            name="i-tabler-shield-exclamation"
            class="size-4 shrink-0 text-warning"
          />
          <span class="type-item-title text-highlighted"
            >Allow <code class="font-mono">{{ req.toolName }}</code>?</span
          >
        </div>
        <p
          v-if="showDescription(req)"
          class="px-3 pb-1 text-xs text-muted"
        >
          {{ req.description }}
        </p>
        <div
          v-if="shellExtraFields(req).length > 0"
          class="flex flex-wrap gap-x-3 gap-y-0.5 px-3 pb-1.5 font-mono text-xs text-muted"
        >
          <span
            v-for="field in shellExtraFields(req)"
            :key="field.key"
            class="wrap-break-word"
          >
            <span class="text-dimmed">{{ field.key }}:</span> {{ field.value }}
          </span>
        </div>
        <pre
          tabindex="0"
          class="fx-well mx-3 mb-2 max-h-48 overflow-y-auto overflow-x-hidden whitespace-pre-wrap wrap-break-word rounded-md bg-default/60 px-2 py-1.5 font-mono text-xs text-muted"
          >{{ inputPreview(req) }}</pre>
        <div
          v-if="optionActions(req)"
          class="flex gap-2 border-t border-default px-3 py-2"
        >
          <UButton
            v-for="opt in optionActions(req)!.options"
            :key="opt.optionId"
            :icon="opt.kind === 'allow_once' ? 'i-tabler-check' : 'i-tabler-x'"
            :label="opt.name"
            size="sm"
            :color="opt.kind === 'allow_once' ? 'primary' : 'neutral'"
            variant="soft"
            @click="decideTool(req, opt.kind === 'allow_once', opt.optionId)"
          />
          <UButton
            v-if="optionActions(req)!.cancel"
            icon="i-tabler-x"
            label="Cancel"
            size="sm"
            color="neutral"
            variant="soft"
            @click="decideTool(req, false)"
          />
        </div>
        <div
          v-else
          class="flex gap-2 border-t border-default px-3 py-2"
        >
          <UButton
            icon="i-tabler-check"
            label="Allow"
            size="sm"
            color="primary"
            variant="soft"
            @click="decideTool(req, true)"
          />
          <UTooltip
            v-if="canShowAlwaysAllow(req)"
            text="Allow this and switch the thread to Auto — future tools run without prompting."
          >
            <UButton
              icon="i-tabler-checks"
              label="Always allow"
              size="sm"
              color="primary"
              variant="ghost"
              @click="allowAlways(req)"
            />
          </UTooltip>
          <UButton
            icon="i-tabler-x"
            label="Deny"
            size="sm"
            color="neutral"
            variant="soft"
            @click="decideTool(req, false)"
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
import { useSettingsStore } from '@renderer/stores/settings'
import { useProsePanel } from '@renderer/composables/useProsePanel'
import ChatPlanCard from './ChatPlanCard.vue'
import { planQuestionDismiss, DISMISS_RESUME_TEXT } from './questionDismiss'
import { permissionCardActions, toolResumeText, type PermissionCardActions } from './permissionCard'

const props = withDefaults(
  defineProps<{
    requests: PermissionRequest[]
    conversationId: string | null
    /** Hide "Always allow" where the caller cannot raise permissions (e.g. Kleron Remote). */
    allowAlwaysOption?: boolean
  }>(),
  { allowAlwaysOption: true }
)

const emit = defineEmits<{
  /**
   * The decision could not reach the agent in-band — its MCP client had
   * already timed out the tool call (60s, not configurable). The parent sends
   * this text as a normal user turn so the agent picks the thread back up.
   */
  resume: [text: string]
}>()

const store = useChatStore()
const settingsStore = useSettingsStore()

function canShowAlwaysAllow(req: PermissionRequest): boolean {
  if (!props.allowAlwaysOption) return false
  if (req.toolName.startsWith('kleron_') || store.isHttpAgenticConv(convKey.value)) return true
  return settingsStore.get('chat.allowAutoPermission') !== false
}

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
const APPROVE_PLAN_TEXT = 'Approved — proceed with the plan.'
const REJECT_PLAN_TEXT = 'Rejected — please revise the plan. Do not execute yet.'

async function approvePlan(req: PermissionRequest): Promise<void> {
  // Plan review outlasts the 60s MCP tool-call timeout more often than not, so
  // ask first whether this decision can still land in-band. Echoing and then
  // resuming would post the same line twice.
  const detached = await store.isInteractionDetached(req.requestId)
  // Split the turn BEFORE resolving: freeze the planning bubble (collapsing the
  // plan into a locked Approved card), echo the decision, and open a fresh bubble
  // so execution streams below the echo instead of above it. Runs while the
  // permission is still pending so the plan is treated as handled-live.
  if (!detached) store.recordPermissionDecision(convKey.value, APPROVE_PLAN_TEXT, 'approved')
  // Allowing ExitPlanMode releases the agent from plan mode; switching to Auto
  // (acceptEdits) keeps the toggle in sync and stops the execution that follows
  // from prompting on every edit.
  const needsResume = await store.allowPermission(convKey.value, req.requestId)
  store.setPermissionModeFor(props.conversationId, 'auto')
  if (needsResume && detached) emit('resume', APPROVE_PLAN_TEXT)
}
async function rejectPlan(req: PermissionRequest): Promise<void> {
  const detached = await store.isInteractionDetached(req.requestId)
  if (!detached) store.recordPermissionDecision(convKey.value, REJECT_PLAN_TEXT, 'rejected')
  // Deny keeps the session in plan mode so the agent revises and re-presents.
  const needsResume = await store.denyPermission(
    convKey.value,
    req.requestId,
    'The user rejected this plan. Revise it and present an updated plan — do not execute yet.'
  )
  store.setPermissionModeFor(props.conversationId, 'plan')
  if (needsResume && detached) emit('resume', REJECT_PLAN_TEXT)
}
function openPlanMarkdown(req: PermissionRequest): void {
  void useProsePanel().openPlan(planContent(req), planFilePath(req))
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
async function submitAnswers(req: PermissionRequest): Promise<void> {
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
    // Snapshot the summary before the per-request selection state is cleared —
    // both the echo and the resume prompt are built from it.
    const summary = answerSummary(req)
    const resumeText = resumePrompt(req)
    const needsResume = await store.answerQuestions(
      convKey.value,
      req.requestId,
      answers,
      Object.keys(annotations).length ? annotations : undefined
    )
    if (needsResume) {
      // The tool call is gone (MCP client 60s timeout), so the answers have to
      // travel as a user turn. That send writes its own transcript message —
      // echoing here too would duplicate it.
      emit('resume', resumeText)
    } else {
      // Delivered in-band: the agent is mid-turn and nothing else will render
      // the answer, so echo it or the submit appears to hang on the prior
      // loading line.
      store.recordPermissionDecision(convKey.value, summary)
    }
    delete selections[req.requestId]
    delete notes[req.requestId]
    delete stepIndex[req.requestId]
  } catch (err) {
    console.error('[PermissionPrompt] submitAnswers error:', err)
  }
}

async function dismissQuestion(req: PermissionRequest): Promise<void> {
  try {
    const plan = planQuestionDismiss(questions(req), notesFor(req.requestId))
    if (plan.kind === 'answer') {
      const summary = answerSummary(req)
      const resumeText = resumePrompt(req)
      const needsResume = await store.answerQuestions(
        convKey.value,
        req.requestId,
        plan.answers,
        plan.annotations
      )
      if (needsResume) emit('resume', resumeText)
      else store.recordPermissionDecision(convKey.value, summary)
    } else {
      const needsResume = await store.denyPermission(convKey.value, req.requestId, plan.message)
      if (needsResume) emit('resume', DISMISS_RESUME_TEXT)
      else
        store.recordPermissionDecision(convKey.value, 'Dismissed the question without answering.')
    }
    delete selections[req.requestId]
    delete notes[req.requestId]
    delete stepIndex[req.requestId]
  } catch (err) {
    console.error('[PermissionPrompt] dismissQuestion error:', err)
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
 * The answers as a user turn, for when the agent's tool call has already been
 * released. Unlike the transcript echo this spells out each full question:
 * the model is reading it cold, one turn removed from the card, and a bare
 * `**Stack:** Vue 3` header line is ambiguous out of that context.
 */
function resumePrompt(req: PermissionRequest): string {
  const sel = selFor(req.requestId)
  const reqNotes = notesFor(req.requestId)
  const body = questions(req)
    .map((q, qi) => {
      const labels = sel[qi] ?? []
      const note = reqNotes[qi]?.trim()
      const value = labels.length ? labels.join(', ') : (note ?? '')
      const line = `**${q.question}**\n${value}`
      return labels.length && note ? `${line}\n\n_${note}_` : line
    })
    .join('\n\n')
  return `Answers to your questions:\n\n${body}`
}

// ── Generic tools ──────────────────────────────────────────────────────
/** The raw shell command for shell-ish tools, or null when absent. */
function shellCommand(req: PermissionRequest): string | null {
  return typeof req.toolInput.command === 'string' ? req.toolInput.command : null
}

/** Hide the description when it adds nothing beyond the command itself. */
function showDescription(req: PermissionRequest): boolean {
  if (!req.description || !req.description.trim()) return false
  const cmd = shellCommand(req)
  if (cmd !== null && req.description.trim() === cmd.trim()) return false
  return true
}

/**
 * Non-command toolInput entries worth surfacing next to a shell command
 * (e.g. `cwd`). Strings are formatted as-is, primitives via String(), and
 * objects/arrays via JSON.stringify (empty ones skipped).
 */
function shellExtraFields(req: PermissionRequest): Array<{ key: string; value: string }> {
  if (shellCommand(req) === null) return []
  const fields: Array<{ key: string; value: string }> = []
  for (const [key, val] of Object.entries(req.toolInput)) {
    if (key === 'command') continue
    if (val === undefined || val === null || val === '') continue
    if (typeof val === 'string') {
      if (val.trim() === '') continue
      fields.push({ key, value: val })
      continue
    }
    if (typeof val === 'object') {
      const json = JSON.stringify(val)
      if (json === '{}' || json === '[]') continue
      fields.push({ key, value: json.length > 200 ? `${json.slice(0, 199)}…` : json })
      continue
    }
    fields.push({ key, value: String(val) })
  }
  // Surface `cwd` first when present — it's the field users scan for.
  const cwd = fields.find((f) => f.key === 'cwd')
  if (cwd) {
    fields.splice(fields.indexOf(cwd), 1)
    fields.unshift(cwd)
  }
  return fields
}

function inputPreview(req: PermissionRequest): string {
  const cmd = shellCommand(req)
  if (cmd !== null) return cmd
  try {
    return JSON.stringify(req.toolInput, null, 2)
  } catch {
    return ''
  }
}
/** The agent-supplied option row for a request, or null for Claude's allow/deny row. */
function optionActions(
  req: PermissionRequest
): Extract<PermissionCardActions, { kind: 'options' }> | null {
  const actions = permissionCardActions(req)
  return actions.kind === 'options' ? actions : null
}
/**
 * Allow or deny a gated tool, or pick one of its agent-supplied options
 * (`optionId`, whose kind decides `allow`). A detached decision is replayed
 * as a user turn (`toolResumeText`).
 */
async function decideTool(
  req: PermissionRequest,
  allow: boolean,
  optionId?: string
): Promise<void> {
  const needsResume = optionId
    ? await store.choosePermissionOption(convKey.value, req.requestId, optionId)
    : allow
      ? await store.allowPermission(convKey.value, req.requestId)
      : await store.denyPermission(convKey.value, req.requestId)
  if (needsResume) emit('resume', toolResumeText(req.toolName, allow))
}

async function allowAlways(req: PermissionRequest): Promise<void> {
  await decideTool(req, true)
  // Kleron domain tools (kleron_preview_*, kleron_kanban_*) are remembered
  // per-tool in agents.mcp.alwaysAllow — they auto-approve on future prompts
  // without flipping the whole thread to Auto. HTTP-agentic brands
  // (Ollama/OpenRouter/Kimi) have no Auto mode to flip, so ALL their tools use
  // the per-tool list too. Everything else keeps the "switch to Auto" semantics.
  if (req.toolName.startsWith('kleron_') || store.isHttpAgenticConv(convKey.value)) {
    store.addAlwaysAllowTool(req.toolName)
  } else {
    store.setPermissionModeFor(props.conversationId, 'auto')
  }
}
</script>
