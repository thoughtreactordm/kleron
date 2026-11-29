// kleron-tools — the shared Kleron tool registry (KRA WS2-9). Brand-neutral: the
// MCP server (KleronMcpService) and the in-process http-agentic loop both consume
// it. The contract lives in ./core, gating in ./gate, conversation state and
// nudges in ./conversation, and the handlers in one file per domain.

import { z } from 'zod'
import type { ToolResult } from './toolResult'
import { textResult, errMessage, type KleronToolContext, type KleronTool } from './core'
import { exposesKleronTool, type KleronToolGateInput } from './gate'
import { nudgeBlocks } from './conversation'
import {
  previewStatus,
  previewStart,
  previewStop,
  previewNavigate,
  previewCurrent,
  previewReload,
  previewScreenshot,
  previewSnapshot,
  previewConsole,
  previewNetwork,
  previewWaitFor,
  previewViewport,
  previewEvaluate,
  previewClick,
  previewType,
  previewPress,
  previewHover,
  previewScroll
} from './preview'
import {
  kanbanGetBoard,
  kanbanListCards,
  kanbanGetCard,
  kanbanCreateCard,
  kanbanUpdateCard,
  kanbanMoveCard,
  kanbanDeleteCard,
  openCard,
  taskStatus,
  taskInReview,
  taskBlocked,
  kanbanAssignToMe,
  kanbanUnassign,
  workstreamList,
  workstreamCreate,
  workstreamUpdate
} from './kanban'
import { wikiList, wikiRead, wikiSearch, wikiCreate, wikiUpdate, openDoc } from './wiki'
import { createArtifact, screenshotArtifact } from './artifacts'
import { proposePlan, askUser, taskCreate, taskUpdate, reportProgress, chatSearch } from './chat'
import { openProject, createProject, changeSettings, workspaceInfo } from './workspace'
import { spaceDispatch, spaceResult, spacesList } from './hub'
import {
  squadAsk,
  squadFileCard,
  squadMessage,
  squadRecall,
  squadRemember,
  squadStartJob
} from './squad'
import { delegate, delegateAwait, delegateStatus, delegateCancel, delegateRoute } from './delegate'
import {
  familiarBrief,
  familiarChainControl,
  familiarChainNote,
  familiarChainPark,
  familiarChainReprioritize,
  familiarChainSkipCard,
  familiarChainRescope,
  familiarChainResolve,
  familiarChainRetry,
  familiarChainSkip,
  familiarFindings,
  familiarOverride,
  familiarPropose,
  familiarSchedule,
  familiarReport,
  familiarRequest,
  familiarRemember,
  familiarRunBudget,
  familiarRunControl,
  familiarRuns,
  familiarSteer,
  familiarStart,
  familiarFile,
  familiarHandoff,
  familiarResult
} from './familiar'

export { chatToolScope, toolDescription, type KleronTool, type KleronToolContext } from './core'
export {
  kleronToolGateInput,
  exposesKleronTool,
  toolProfileGate,
  type KleronToolGateInput
} from './gate'
export { clearKleronToolConversation, nudgeBlocks } from './conversation'
export { revokeAgentPreviewControl } from './preview'

/**
 * The registry. Order mirrors the former `buildServerFor` registration order so
 * the catalog presents tools to the model in a familiar sequence. Each tool's
 * `gate` is consulted by both consumers to decide exposure.
 */
export const KLERON_TOOLS: KleronTool[] = [
  // Parity verbs first (gated by capabilities/transport).
  askUser,
  taskCreate,
  taskUpdate,
  proposePlan,
  reportProgress,
  // General tools (always available — open/create project, change safe settings).
  openProject,
  createProject,
  changeSettings,
  workspaceInfo,
  // Domain tools.
  previewStatus,
  previewStart,
  previewStop,
  previewNavigate,
  previewCurrent,
  previewReload,
  previewScreenshot,
  previewSnapshot,
  previewConsole,
  previewNetwork,
  previewWaitFor,
  previewViewport,
  previewEvaluate,
  previewClick,
  previewType,
  previewPress,
  previewHover,
  previewScroll,
  kanbanGetBoard,
  kanbanListCards,
  kanbanGetCard,
  kanbanCreateCard,
  kanbanUpdateCard,
  kanbanMoveCard,
  kanbanDeleteCard,
  kanbanAssignToMe,
  kanbanUnassign,
  openCard,
  taskStatus,
  taskInReview,
  taskBlocked,
  workstreamList,
  workstreamCreate,
  workstreamUpdate,
  wikiList,
  wikiRead,
  wikiSearch,
  wikiCreate,
  wikiUpdate,
  openDoc,
  chatSearch,
  createArtifact,
  screenshotArtifact,
  // Hub chats only (spec-hub H31).
  spacesList,
  spaceDispatch,
  spaceResult,
  // Squad jobs only (spec-familiar-squad §6.2).
  squadAsk,
  squadFileCard,
  squadRemember,
  squadRecall,
  squadStartJob,
  squadMessage,
  // Delegator (gated by agents.delegator.enabled).
  delegate,
  delegateAwait,
  delegateStatus,
  delegateCancel,
  delegateRoute,
  // Familiar runs only (the familiar tool profile).
  familiarRequest,
  familiarRemember,
  familiarFindings,
  familiarReport,
  // Every Familiar session but a coordinator's.
  familiarBrief,
  // Chats only, while Familiar is on (sidekick §4.8).
  familiarHandoff,
  familiarResult,
  // Supervisor turns only (the supervisor tool profile).
  familiarRuns,
  familiarSteer,
  familiarStart,
  familiarFile,
  familiarRunControl,
  familiarRunBudget,
  familiarOverride,
  familiarPropose,
  familiarSchedule,
  familiarChainControl,
  familiarChainSkipCard,
  familiarChainReprioritize,
  familiarChainNote,
  // Chain coordinator turns only (the coordinator tool profile).
  familiarChainRetry,
  familiarChainSkip,
  familiarChainRescope,
  familiarChainResolve,
  familiarChainPark
]

export function gatedKleronToolNames(gateInput: KleronToolGateInput): string[] {
  return KLERON_TOOLS.filter((tool) => exposesKleronTool(tool, gateInput)).map((tool) => tool.name)
}

const KLERON_TOOL_BY_NAME = new Map<string, KleronTool>(KLERON_TOOLS.map((t) => [t.name, t]))

/** Look up a Kleron tool by name. */
export function getKleronTool(name: string): KleronTool | undefined {
  return KLERON_TOOL_BY_NAME.get(name)
}

/** True when the name belongs to the shared Kleron MCP tool registry. */
export function isKleronTool(name: string): boolean {
  return KLERON_TOOL_BY_NAME.has(name)
}

/**
 * Execute a Kleron tool call in the http loop: validate the args against the
 * tool's zod schema, run the (self-gating, self-emitting) handler, and append the
 * bound-card lifecycle nudge to a successful read/progress result — exactly as
 * the MCP server does. Never throws: a failure becomes an error result.
 */
export async function dispatchKleronTool(
  name: string,
  input: Record<string, unknown>,
  ctx: KleronToolContext
): Promise<ToolResult> {
  const tool = getKleronTool(name)
  if (!tool) return textResult(`Unknown tool '${name}'.`, true)

  let parsed: Record<string, unknown>
  try {
    parsed = z.object(tool.inputSchema).parse(input) as Record<string, unknown>
  } catch (err) {
    // surfaced: becomes the tool's error result
    return textResult(`Invalid arguments for '${name}': ${errMessage(err)}`, true)
  }

  let result: ToolResult
  try {
    result = await tool.handler(parsed, ctx)
  } catch (err) {
    // surfaced: becomes the tool's error result
    return textResult(errMessage(err), true)
  }

  if (!result.isError) {
    const blocks = nudgeBlocks(tool, ctx)
    if (blocks.length) return { ...result, content: [result.content, ...blocks].join('\n\n') }
  }
  return result
}
