<template>
  <div
    v-if="requests.length"
    class="mb-2 flex flex-col gap-2"
  >
    <template
      v-for="req in requests"
      :key="req.requestId"
    >
      <ChatPlanCard
        v-if="req.toolName === 'ExitPlanMode'"
        :content="planContent(req)"
        :file-path="planFilePath(req)"
        status="pending"
        :disabled="false"
        :show-hotkeys="showOptionHotkeys"
        @approve="approvePlan(req)"
        @reject="rejectPlan(req)"
        @open-markdown="openPlanMarkdown(req)"
      />

      <div
        v-else-if="req.toolName === 'AskUserQuestion'"
        tabindex="-1"
        class="fx-card rounded-lg border border-primary/40 bg-elevated/40"
        @keydown.esc="!background && dismissQuestion(req)"
      >
        <div class="flex items-center gap-2 px-3 py-2">
          <UIcon
            name="i-tabler-help-circle"
            class="size-4 shrink-0 text-primary"
          />
          <span class="type-item-title text-highlighted">The agent needs your input</span>
        </div>
        <div class="flex flex-col gap-3 px-3 pb-3">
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
                v-for="(opt, oi) in currentQuestion(req).options"
                :key="opt.label"
                type="button"
                :aria-pressed="isSelected(req.requestId, currentQuestionIndex(req), opt.label)"
                class="flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors"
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
                <UKbd
                  v-if="showOptionHotkeys && oi < 4"
                  :value="String(oi + 1)"
                  size="sm"
                  class="mt-0.5 shrink-0"
                  data-option-hotkey
                />
                <span class="flex min-w-0 flex-1 flex-col items-start gap-0.5">
                  <span class="type-item-title">{{ opt.label }}</span>
                  <span
                    v-if="opt.description"
                    class="text-xs text-muted"
                    >{{ opt.description }}</span
                  >
                </span>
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
import { reactive } from 'vue'
import type { PermissionRequest } from '@shared/streamEvents'
import {
  useInlinePermissionResolve,
  type QuestionShape
} from '@renderer/composables/useInlinePermissionResolve'
import { useProsePanel } from '@renderer/composables/useProsePanel'
import ChatPlanCard from './ChatPlanCard.vue'
import { permissionCardActions, type PermissionCardActions } from './permissionCard'

const props = withDefaults(
  defineProps<{
    requests: PermissionRequest[]
    conversationId: string | null
    /** Force non-sticky permission mode updates (background spaces / Hub). */
    background?: boolean
    /** Render 1–4 hotkey badges on question options and 1–2 on plan cards (Queue mode). */
    showOptionHotkeys?: boolean
  }>(),
  { background: false, showOptionHotkeys: false }
)

const emit = defineEmits<{
  /**
   * The decision could not reach the agent in-band — its MCP client had
   * already timed out the tool call (60s, not configurable). The parent sends
   * this text as a normal user turn so the agent picks the thread back up.
   */
  resume: [text: string]
  /** The answer reached no session. The parent keeps this text in the composer. */
  lost: [text: string]
}>()

const resolver = useInlinePermissionResolve({
  get background() {
    return props.background
  },
  onResume: (_convId, text) => emit('resume', text),
  onLost: (_convId, text) => emit('lost', text)
})

function questions(req: PermissionRequest): QuestionShape[] {
  return (req.toolInput.questions as QuestionShape[] | undefined) ?? []
}

function planContent(req: PermissionRequest): string {
  return (req.toolInput.plan as string | undefined) ?? ''
}
function planFilePath(req: PermissionRequest): string | undefined {
  return req.toolInput.planFilePath as string | undefined
}

async function approvePlan(req: PermissionRequest): Promise<void> {
  await resolver.approvePlan(props.conversationId, req)
}
async function rejectPlan(req: PermissionRequest): Promise<void> {
  await resolver.rejectPlan(props.conversationId, req)
}

function openPlanMarkdown(req: PermissionRequest): void {
  void useProsePanel().openPlan(planContent(req), planFilePath(req))
}

// Selections keyed by requestId, then questionIndex, holding the chosen label(s).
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
    await resolver.submitQuestionAnswers(
      props.conversationId,
      req,
      questions(req),
      selFor(req.requestId),
      notesFor(req.requestId)
    )
    delete selections[req.requestId]
    delete notes[req.requestId]
    delete stepIndex[req.requestId]
  } catch (err) {
    console.error('[PermissionPrompt] submitAnswers error:', err)
  }
}

async function dismissQuestion(req: PermissionRequest): Promise<void> {
  try {
    await resolver.dismissQuestion(
      props.conversationId,
      req,
      questions(req),
      selFor(req.requestId),
      notesFor(req.requestId)
    )
    delete selections[req.requestId]
    delete notes[req.requestId]
    delete stepIndex[req.requestId]
  } catch (err) {
    console.error('[PermissionPrompt] dismissQuestion error:', err)
  }
}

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
  await resolver.decideTool(props.conversationId, req, allow, optionId)
}

async function allowAlways(req: PermissionRequest): Promise<void> {
  await resolver.allowAlways(props.conversationId, req)
}

/**
 * Queue-mode numeric hotkey (`1`–`4`) handler. Intentionally limited to `AskUserQuestion` options
 * and `ExitPlanMode` choices so a stray number key can never auto-grant a gated shell/tool call.
 */
function triggerHotkey(digit: 1 | 2 | 3 | 4): boolean {
  const req = props.requests[0]
  if (!req) return false
  if (req.toolName === 'AskUserQuestion') {
    const q = currentQuestion(req)
    const qi = currentQuestionIndex(req)
    const opt = q?.options[digit - 1]
    if (!opt) return false
    toggleOption(req, qi, opt.label, q.multiSelect)
    if (!q.multiSelect) {
      if (isMultiStep(req) && !isLastStep(req)) nextStep(req)
      else void submitAnswers(req)
    }
    return true
  }
  if (req.toolName === 'ExitPlanMode') {
    if (digit === 1) {
      void approvePlan(req)
      return true
    }
    if (digit === 2) {
      void rejectPlan(req)
      return true
    }
  }
  return false
}

defineExpose({ triggerHotkey })
</script>
