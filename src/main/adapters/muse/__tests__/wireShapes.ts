/**
 * Single home for the Muse wire shapes the adapter tests build, so a shape correction lands in one
 * place. Builders return plain records that call sites cast with their local asUpdate. Recorded
 * payloads in museChat.test.ts stay verbatim literals: they are capture transcripts.
 */

/** The `_meta.dev.muse.branch` block session-info updates carry. */
export function wireBranchMeta(branch: string): Record<string, unknown> {
  return { 'dev.muse': { branch } }
}

export function wireToolCall(fields: Record<string, unknown>): Record<string, unknown> {
  return { sessionUpdate: 'tool_call', ...fields }
}

export function wireToolCallUpdate(fields: Record<string, unknown>): Record<string, unknown> {
  return { sessionUpdate: 'tool_call_update', ...fields }
}

export function wireMessageChunk(text: string, messageId = 'msg-1'): Record<string, unknown> {
  return {
    sessionUpdate: 'agent_message_chunk',
    messageId,
    content: { type: 'text', text }
  }
}

/** The content array carrying one text part, as tool updates repeat it. */
export function wireContentText(text: string): unknown[] {
  return [{ type: 'content', content: { type: 'text', text } }]
}

export interface WorkflowMetaSpec {
  children?: unknown[]
  entryId?: string
  scriptId?: string
  triggerSource?: string
  workflowRunId?: string
  message?: string
}

/**
 * The `_meta.dev.muse.workflow` block from the live run announcement,
 * with the recorded trivial-return-one defaults; override per case.
 */
export function wireWorkflowMeta(spec: WorkflowMetaSpec = {}): Record<string, unknown> {
  const workflow: Record<string, unknown> = {
    children: spec.children ?? [],
    entryId: spec.entryId ?? 'trivial-return-one',
    scriptId: spec.scriptId ?? 'generated.workflow.trivial-return-one',
    triggerSource: spec.triggerSource ?? 'guidanceAuto',
    workflowRunId: spec.workflowRunId ?? 'workflow-run-model-tool-call_01'
  }
  if (spec.message !== undefined) workflow.message = spec.message
  return { 'dev.muse': { workflow } }
}

export interface ShellEnvelopeSpec {
  chunkId?: string
  command: string
  description?: string
  exitCode?: number | string
  terminalStatus?: string
  output?: string
  originalOutputBytes?: number
  originalOutputTokens?: number
}

/**
 * The bash/powershell JSON envelope Muse puts in `rawOutput` on completion
 * (live Linux + Windows captures share the shape), as a JSON string.
 * Only the fields the spec actually carries are serialized.
 */
export function wireShellEnvelope(spec: ShellEnvelopeSpec): string {
  const envelope: Record<string, unknown> = {}
  if (spec.chunkId !== undefined) envelope.chunk_id = spec.chunkId
  envelope.command = spec.command
  if (spec.description !== undefined) envelope.description = spec.description
  if (spec.exitCode !== undefined) envelope.exit_code = spec.exitCode
  if (spec.terminalStatus !== undefined) envelope.terminal_status = spec.terminalStatus
  if (spec.output !== undefined) envelope.output = spec.output
  if (spec.originalOutputBytes !== undefined)
    envelope.original_output_bytes = spec.originalOutputBytes
  if (spec.originalOutputTokens !== undefined)
    envelope.original_output_tokens = spec.originalOutputTokens
  return JSON.stringify(envelope)
}
