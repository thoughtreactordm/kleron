// Main-process mid-chat agent handoff context builder (spec-mid-chat-agent-handoff
// AH2, AH3, AH6, AH11, §3.5, §4). Single source of truth used by CLI, ACP, and
// HTTP agents via the `chat:buildHandoffContext` IPC channel.

import { isAgentBrand, type AgentBrand } from '../../shared/adapters/types'
import type { ChatMessagePart } from '../../shared/chat'
import type { CompactionCheckpoint, PersistedChatMessage } from '../../shared/chatDb'
import type {
  BuildHandoffRequest,
  BuildHandoffResult,
  HandoffModeSetting
} from '../../shared/chatHandoff'
import { STOP_MARKER_PREFIX } from '../../shared/chatStopMarker'
import { clipTranscriptText } from '../../shared/chatTranscript'
import { estimateTokens, plainDigest } from '../adapters/http-agentic/compaction'
import type { ChatMessage } from '../adapters/http-agentic/request'
import { recordDiagnostic } from '../diagnostics/record'
import { getLatestCompactionCheckpoint, getMessagesByConversation } from './ChatDatabase'
import {
  findLatestPlanKey,
  formatHandoffMessage,
  type HandoffFormattableMessage,
  type HandoffFormatOptions
} from './chatHandoffFormat'
import { summarizeChat } from './chatSummarize'
import { settingsService } from './SettingsService'

export { findLatestPlanKey, formatHandoffMessage }
export type { HandoffFormattableMessage, HandoffFormatOptions }

export const DEFAULT_HANDOFF_MODE: HandoffModeSetting = 'auto'
export const DEFAULT_HANDOFF_VERBATIM_TOKEN_BUDGET = 40_000
export const DEFAULT_HANDOFF_KEEP_RECENT_TURNS = 4

const TARGET_WINDOW_BUDGET_RATIO = 0.6
const FORCED_VERBATIM_HARD_CAP_RATIO = 0.85
const SUMMARIZER_MAX_TRANSCRIPT_CHARS = 80_000
const SUMMARIZER_MESSAGE_CHARS = 4_000

export interface HandoffSettings {
  mode: HandoffModeSetting
  verbatimTokenBudget: number
  keepRecentTurns: number
}

export interface HandoffDiagnosticData {
  conversationId: string
  fromBrand?: AgentBrand
  toBrand: AgentBrand
  mode: BuildHandoffResult['mode']
  turnsIncluded: number
  estimatedTokens: number
  checkpointUsed: boolean
  degraded?: boolean
}

export interface HandoffBuilderDeps {
  getMessages(projectPath: string, conversationId: string): PersistedChatMessage[]
  getLatestCheckpoint(projectPath: string, conversationId: string): CompactionCheckpoint | null
  summarize(prompt: string, localModel?: string): Promise<{ text: string; model: string } | null>
  getSettings(): HandoffSettings
  recordDiag(level: 'info' | 'warn', msg: string, data: HandoffDiagnosticData): void
}

const BRAND_DISPLAY_NAME: Record<AgentBrand, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  ollama: 'Ollama',
  openai: 'Codex',
  openrouter: 'OpenRouter',
  'vercel-gateway': 'Vercel AI Gateway',
  kimi: 'Kimi',
  antigravity: 'Antigravity',
  kiro: 'Kiro',
  muse: 'Muse'
}

function readSettingUnknown(key: string): unknown {
  try {
    return (settingsService.get as (k: string) => unknown)(key)
  } catch {
    // Expected until WS73-4 registers chat.handoff.* keys in SettingsSchema.
    return undefined
  }
}

export function readHandoffSettings(): HandoffSettings {
  const rawMode = readSettingUnknown('chat.handoff.mode')
  const mode: HandoffModeSetting =
    rawMode === 'auto' || rawMode === 'verbatim' || rawMode === 'summary'
      ? rawMode
      : DEFAULT_HANDOFF_MODE

  const rawBudget = readSettingUnknown('chat.handoff.verbatimTokenBudget')
  const verbatimTokenBudget =
    typeof rawBudget === 'number' && Number.isFinite(rawBudget) && rawBudget > 0
      ? Math.floor(rawBudget)
      : DEFAULT_HANDOFF_VERBATIM_TOKEN_BUDGET

  const rawKeep = readSettingUnknown('chat.handoff.keepRecentTurns')
  const keepRecentTurns =
    typeof rawKeep === 'number' && Number.isFinite(rawKeep) && rawKeep >= 0
      ? Math.floor(rawKeep)
      : DEFAULT_HANDOFF_KEEP_RECENT_TURNS

  return { mode, verbatimTokenBudget, keepRecentTurns }
}

const DEFAULT_DEPS: HandoffBuilderDeps = {
  getMessages: (projectPath, conversationId) =>
    getMessagesByConversation(projectPath, conversationId),
  getLatestCheckpoint: (projectPath, conversationId) =>
    getLatestCompactionCheckpoint(projectPath, conversationId),
  summarize: (prompt, localModel) =>
    summarizeChat({ job: 'chat-handoff', prompt, ...(localModel && { localModel }) }),
  getSettings: readHandoffSettings,
  recordDiag: (level, msg, data) => {
    recordDiagnostic({ level, tag: 'handoff', msg, data: { ...data } })
  }
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function isUnfinished(msg: PersistedChatMessage): boolean {
  return Boolean((msg as { unfinished?: boolean | number }).unfinished)
}

function isStopMarker(msg: PersistedChatMessage): boolean {
  return msg.role === 'system' && msg.content.startsWith(STOP_MARKER_PREFIX)
}

function isTurnMessage(msg: PersistedChatMessage): boolean {
  return msg.role === 'user' || msg.role === 'agent'
}

function labelForAgent(msg: Pick<PersistedChatMessage, 'agentLabel' | 'agentBrand'>): string {
  if (msg.agentLabel?.trim()) return msg.agentLabel.trim()
  if (isAgentBrand(msg.agentBrand)) return BRAND_DISPLAY_NAME[msg.agentBrand]
  return 'Assistant'
}

function inferFromAttribution(messages: readonly PersistedChatMessage[]): {
  fromAgentLabel?: string
  fromBrand?: AgentBrand
} {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'agent') continue
    const fromBrand = isAgentBrand(m.agentBrand) ? m.agentBrand : undefined
    const fromAgentLabel =
      m.agentLabel?.trim() || (fromBrand ? BRAND_DISPLAY_NAME[fromBrand] : undefined)
    return {
      ...(fromAgentLabel && { fromAgentLabel }),
      ...(fromBrand && { fromBrand })
    }
  }
  return {}
}

/** Group `user` / `agent` messages into logical turns (each starting on a `user` message). */
function groupIntoTurns(messages: readonly PersistedChatMessage[]): PersistedChatMessage[][] {
  const turns: PersistedChatMessage[][] = []
  for (const m of messages) {
    if (m.role === 'user' || turns.length === 0) {
      turns.push([m])
    } else {
      turns[turns.length - 1].push(m)
    }
  }
  return turns
}

interface FloorSelection {
  messages: PersistedChatMessage[]
  compactionSummary?: string
  usedCheckpoint: boolean
}

function applyCheckpointFloor(
  messages: readonly PersistedChatMessage[],
  checkpoint: CompactionCheckpoint | null
): FloorSelection {
  const cpSummary = checkpoint?.summary?.trim()
  const cpIdx =
    checkpoint && cpSummary ? messages.findIndex((m) => m.id === checkpoint.upToMessageId) : -1

  // Also scan for `compaction-divider` parts that carry a summary (CLI/ACP brands
  // store summaries on divider parts rather than `chat_compaction_checkpoints`).
  let divIdx = -1
  let divPartIdx = -1
  let divSummary = ''
  for (let i = 0; i < messages.length; i++) {
    const parts = messages[i].parts ?? []
    for (let j = 0; j < parts.length; j++) {
      const part = parts[j]
      if (part.type === 'compaction-divider' && part.summary?.trim()) {
        divIdx = i
        divPartIdx = j
        divSummary = part.summary.trim()
      }
    }
  }

  // Prefer whichever floor is newer; ties go to the DB checkpoint (user-editable).
  if (cpIdx >= 0 && (divIdx < 0 || cpIdx >= divIdx)) {
    return {
      messages: messages.slice(cpIdx + 1),
      compactionSummary: cpSummary,
      usedCheckpoint: true
    }
  }

  if (divIdx >= 0) {
    const after: PersistedChatMessage[] = []
    const host = messages[divIdx]
    if (host.role === 'agent') {
      const remainderParts = (host.parts ?? []).slice(divPartIdx + 1)
      if (remainderParts.length > 0) {
        const textAfter = remainderParts
          .flatMap((p) => (p.type === 'text' ? [p.text] : []))
          .join('\n\n')
        after.push({
          ...host,
          content: textAfter,
          parts: remainderParts as ChatMessagePart[]
        })
      }
    }
    after.push(...messages.slice(divIdx + 1))
    return {
      messages: after,
      compactionSummary: divSummary,
      usedCheckpoint: true
    }
  }

  return { messages: [...messages], usedCheckpoint: false }
}

function renderMessageXml(
  msg: PersistedChatMessage,
  latestPlanKey: string | undefined
): string | null {
  const body = formatHandoffMessage(msg, { latestPlanKey })
  if (!body.trim()) return null
  if (msg.role === 'user') {
    return `    <user>${body}</user>`
  }
  const agentAttr = escapeXmlAttr(labelForAgent(msg))
  return `    <assistant agent="${agentAttr}">\n${body}\n    </assistant>`
}

function renderTurnsBody(
  turns: readonly PersistedChatMessage[][],
  latestPlanKey: string | undefined,
  omittedTurns = 0
): string {
  const entries: string[] = []
  if (omittedTurns > 0) {
    const noun = omittedTurns === 1 ? 'turn' : 'turns'
    entries.push(`    [... ${omittedTurns} earlier ${noun} omitted to fit model context ...]`)
  }
  for (const turn of turns) {
    for (const msg of turn) {
      const rendered = renderMessageXml(msg, latestPlanKey)
      if (rendered) entries.push(rendered)
    }
  }
  return entries.join('\n')
}

function renderFullHandoffPrefix(input: {
  fromLabel: string
  toLabel: string
  turnsCount: number
  compactionSummary?: string
  handoffSummary?: string
  transcriptBody?: string
}): string {
  const sections: string[] = [
    `<conversation_handoff from="${escapeXmlAttr(input.fromLabel)}" to="${escapeXmlAttr(input.toLabel)}" turns="${input.turnsCount}">`
  ]
  if (input.compactionSummary?.trim()) {
    sections.push(
      `  <compaction_summary>\n${input.compactionSummary.trim()}\n  </compaction_summary>`
    )
  }
  if (input.handoffSummary?.trim()) {
    sections.push(`  <handoff_summary>\n${input.handoffSummary.trim()}\n  </handoff_summary>`)
  }
  if (input.transcriptBody?.trim()) {
    sections.push(`  <transcript>\n${input.transcriptBody}\n  </transcript>`)
  }
  sections.push('</conversation_handoff>')
  sections.push(
    `\nYou are taking over this ongoing Kleron conversation from ${input.fromLabel}.\n` +
      'Continue naturally from the latest state of the workspace and transcript above without repeating completed work.'
  )
  return sections.join('\n')
}

function renderDeltaHandoffPrefix(input: {
  agentsLabel: string
  turnsCount: number
  handoffSummary?: string
  turnsBody?: string
}): string {
  const sections: string[] = [
    `<intervening_turns agents="${escapeXmlAttr(input.agentsLabel)}" turns="${input.turnsCount}">`
  ]
  if (input.handoffSummary?.trim()) {
    sections.push(`  <handoff_summary>\n${input.handoffSummary.trim()}\n  </handoff_summary>`)
  }
  if (input.turnsBody?.trim()) {
    sections.push(input.turnsBody)
  }
  sections.push('</intervening_turns>')
  sections.push(
    `\nWhile you were paused, the user continued this conversation with ${input.agentsLabel} (above).\n` +
      'Your earlier context in this session is still intact; incorporate these intervening turns and workspace changes, then respond to the message below.'
  )
  return sections.join('\n')
}

function buildSummaryPrompt(
  olderTurns: readonly PersistedChatMessage[][],
  latestPlanKey: string | undefined,
  previousSummary?: string
): string {
  const lines: string[] = []
  for (const turn of olderTurns) {
    for (const msg of turn) {
      const formatted = formatHandoffMessage(msg, { latestPlanKey })
      if (!formatted.trim()) continue
      const who = msg.role === 'user' ? 'User' : `Assistant (${labelForAgent(msg)})`
      lines.push(`${who}: ${clipTranscriptText(formatted, SUMMARIZER_MESSAGE_CHARS)}`)
    }
  }
  let transcript = lines.join('\n\n')
  if (transcript.length > SUMMARIZER_MAX_TRANSCRIPT_CHARS) {
    transcript = `[… earlier lines clipped …]\n\n${transcript.slice(-SUMMARIZER_MAX_TRANSCRIPT_CHARS)}`
  }

  const parts = [
    'You summarize earlier turns of a software engineering conversation between a developer and an AI coding agent so a different agent can take over seamlessly.',
    'Write tight markdown with exactly these sections, omitting a section only if it has nothing:',
    '## Goal\n## Decisions\n## Files Touched\n## Current State\n## Open Issues',
    'Preserve exact file paths, symbol names, commands, test results, artifact paths, and error messages. Drop greetings and raw tool output. No preamble or closing remarks.'
  ]
  if (previousSummary?.trim()) {
    parts.push(
      'An earlier compaction summary already covers the start of the conversation. Fold its important facts in without losing them:',
      '--- earlier summary ---',
      previousSummary.trim()
    )
  }
  parts.push('--- conversation turns to summarize ---', transcript)
  return parts.join('\n\n')
}

function toChatMessagesForDigest(
  turns: readonly PersistedChatMessage[][],
  latestPlanKey: string | undefined
): ChatMessage[] {
  const out: ChatMessage[] = []
  for (const turn of turns) {
    for (const msg of turn) {
      const content = formatHandoffMessage(msg, { latestPlanKey })
      if (!content.trim()) continue
      out.push({ role: msg.role === 'user' ? 'user' : 'assistant', content })
    }
  }
  return out
}

function collectInterveningAgentsLabel(turns: readonly PersistedChatMessage[][]): string {
  const names: string[] = []
  for (const turn of turns) {
    for (const msg of turn) {
      if (msg.role !== 'agent') continue
      const label = labelForAgent(msg)
      if (!names.includes(label)) names.push(label)
    }
  }
  return names.length > 0 ? names.join(', ') : 'another agent'
}

/**
 * Build the structured handoff context prefix for a mid-chat agent switch
 * (CLI, ACP, or HTTP). Supports full handoff (with checkpoint floor), delta
 * catch-up (`sinceMessageId`), hybrid verbatim/summary token budgets, target
 * context-window clamping, and deterministic `plainDigest` degradation.
 */
export async function buildHandoffContext(
  projectPath: string,
  req: BuildHandoffRequest,
  depsOverride?: Partial<HandoffBuilderDeps>
): Promise<BuildHandoffResult> {
  const deps: HandoffBuilderDeps = { ...DEFAULT_DEPS, ...depsOverride }
  const settings = deps.getSettings()
  const configuredMode = req.modeOverride ?? settings.mode

  // 1. Read persisted messages, cut from `excludeFromMessageId` onward, then
  // drop unfinished rows (migration 031) and stop-marker system rows.
  const raw = deps.getMessages(projectPath, req.conversationId)
  let sliced = raw
  if (req.excludeFromMessageId) {
    const cutAt = raw.findIndex((m) => m.id === req.excludeFromMessageId)
    if (cutAt >= 0) sliced = raw.slice(0, cutAt)
  }
  const clean = sliced.filter((m) => !isUnfinished(m) && !isStopMarker(m))

  // 2. Determine delta vs. full mode. An unknown `sinceMessageId` falls back to
  // full mode so a stale watermark never silently drops prior context.
  let isDelta = false
  let usedCheckpoint = false
  let compactionSummary: string | undefined
  let workingMessages: PersistedChatMessage[]

  if (req.sinceMessageId) {
    const sinceIdx = clean.findIndex((m) => m.id === req.sinceMessageId)
    if (sinceIdx >= 0) {
      isDelta = true
      workingMessages = clean.slice(sinceIdx + 1)
    } else {
      const floor = applyCheckpointFloor(
        clean,
        deps.getLatestCheckpoint(projectPath, req.conversationId)
      )
      workingMessages = floor.messages
      compactionSummary = floor.compactionSummary
      usedCheckpoint = floor.usedCheckpoint
    }
  } else {
    const floor = applyCheckpointFloor(
      clean,
      deps.getLatestCheckpoint(projectPath, req.conversationId)
    )
    workingMessages = floor.messages
    compactionSummary = floor.compactionSummary
    usedCheckpoint = floor.usedCheckpoint
  }

  const turnMessages = workingMessages.filter(isTurnMessage)
  const logicalTurns = groupIntoTurns(turnMessages)
  const attribution = inferFromAttribution(turnMessages.length > 0 ? turnMessages : clean)
  const fromLabel = attribution.fromAgentLabel ?? 'the previous agent'

  const emitDiag = (result: BuildHandoffResult): BuildHandoffResult => {
    deps.recordDiag(
      result.degraded ? 'warn' : 'info',
      result.prefix
        ? result.degraded
          ? 'handoff context built with degraded digest fallback'
          : 'handoff context built'
        : 'handoff context empty',
      {
        conversationId: req.conversationId,
        ...(result.fromBrand && { fromBrand: result.fromBrand }),
        toBrand: req.targetBrand,
        mode: result.mode,
        turnsIncluded: result.turnsIncluded,
        estimatedTokens: result.estimatedTokens,
        checkpointUsed: result.usedCheckpoint,
        ...(result.degraded && { degraded: true })
      }
    )
    return result
  }

  // Empty delta or empty full handoff (no turns and no checkpoint summary).
  if (logicalTurns.length === 0 && !compactionSummary) {
    return emitDiag({
      prefix: '',
      mode: isDelta ? 'delta' : 'verbatim',
      turnsIncluded: 0,
      estimatedTokens: 0,
      usedCheckpoint: false,
      ...attribution
    })
  }

  const latestPlanKey = findLatestPlanKey(turnMessages)
  const agentsLabel = isDelta ? collectInterveningAgentsLabel(logicalTurns) : fromLabel

  const renderVerbatim = (
    turnsSlice: readonly PersistedChatMessage[][],
    omittedCount = 0
  ): string => {
    const body = renderTurnsBody(turnsSlice, latestPlanKey, omittedCount)
    if (isDelta) {
      return renderDeltaHandoffPrefix({
        agentsLabel,
        turnsCount: turnsSlice.length,
        turnsBody: body
      })
    }
    return renderFullHandoffPrefix({
      fromLabel,
      toLabel: req.targetAgentLabel,
      turnsCount: turnsSlice.length,
      compactionSummary,
      transcriptBody: body
    })
  }

  const verbatimPrefix = renderVerbatim(logicalTurns)
  const verbatimTokens = estimateTokens(verbatimPrefix)

  const targetLimit =
    req.targetContextLimit && req.targetContextLimit > 0 ? req.targetContextLimit : undefined
  const effectiveBudget = targetLimit
    ? Math.min(settings.verbatimTokenBudget, Math.floor(targetLimit * TARGET_WINDOW_BUDGET_RATIO))
    : settings.verbatimTokenBudget

  // 3a. Forced verbatim mode: deliver verbatim, with oldest-turn safety trim at
  // 85% of the target model's context window when known.
  if (configuredMode === 'verbatim') {
    let prefix = verbatimPrefix
    let keptTurns = logicalTurns
    if (targetLimit) {
      const hardCap = Math.floor(targetLimit * FORCED_VERBATIM_HARD_CAP_RATIO)
      let omitted = 0
      while (estimateTokens(prefix) > hardCap && keptTurns.length > 1) {
        omitted++
        keptTurns = logicalTurns.slice(omitted)
        prefix = renderVerbatim(keptTurns, omitted)
      }
    }
    return emitDiag({
      prefix,
      mode: isDelta ? 'delta' : 'verbatim',
      turnsIncluded: keptTurns.length,
      estimatedTokens: estimateTokens(prefix),
      usedCheckpoint,
      ...attribution
    })
  }

  // 3b. Auto mode within budget (or checkpoint-only with 0 turns to summarize).
  if (
    (configuredMode === 'auto' && verbatimTokens <= effectiveBudget) ||
    logicalTurns.length === 0
  ) {
    return emitDiag({
      prefix: verbatimPrefix,
      mode: isDelta ? 'delta' : 'verbatim',
      turnsIncluded: logicalTurns.length,
      estimatedTokens: verbatimTokens,
      usedCheckpoint,
      ...attribution
    })
  }

  // 3c. Summary mode (forced `'summary'` or `'auto'` exceeding effectiveBudget):
  // condense older turns via hostCompletion (cheap → local Ollama), keeping the
  // last `keepRecentTurns` turns verbatim. Degrade to deterministic `plainDigest`
  // if summarization fails.
  const keepCount =
    logicalTurns.length > 1 ? Math.min(settings.keepRecentTurns, logicalTurns.length - 1) : 0
  const splitAt = logicalTurns.length - keepCount
  const olderTurns = logicalTurns.slice(0, splitAt)
  const recentTurns = logicalTurns.slice(splitAt)

  const summaryPrompt = buildSummaryPrompt(olderTurns, latestPlanKey, compactionSummary)
  const localModel =
    req.targetBrand === 'ollama' && req.targetModel ? `ollama:${req.targetModel}` : undefined

  let summaryText = ''
  let degraded = false
  let warning: string | undefined

  try {
    const completion = await deps.summarize(summaryPrompt, localModel)
    summaryText = completion?.text?.trim() ?? ''
  } catch (err) {
    console.warn('[chat-handoff] summarization failed; falling back to plainDigest', err)
  }

  if (!summaryText) {
    degraded = true
    warning =
      'Handoff summary model was unavailable; fell back to a deterministic digest of earlier turns.'
    summaryText = plainDigest(toChatMessagesForDigest(olderTurns, latestPlanKey), compactionSummary)
  }

  const recentBody = renderTurnsBody(recentTurns, latestPlanKey)
  const summaryPrefix = isDelta
    ? renderDeltaHandoffPrefix({
        agentsLabel,
        turnsCount: logicalTurns.length,
        handoffSummary: summaryText,
        turnsBody: recentBody
      })
    : renderFullHandoffPrefix({
        fromLabel,
        toLabel: req.targetAgentLabel,
        turnsCount: logicalTurns.length,
        handoffSummary: summaryText,
        transcriptBody: recentBody
      })

  return emitDiag({
    prefix: summaryPrefix,
    mode: 'summary',
    turnsIncluded: logicalTurns.length,
    estimatedTokens: estimateTokens(summaryPrefix),
    usedCheckpoint,
    ...(degraded && { degraded: true, warning }),
    ...attribution
  })
}
