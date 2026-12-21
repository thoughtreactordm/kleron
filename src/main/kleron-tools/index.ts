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
import { runChecks } from './checks'
import { wikiList, wikiRead, wikiSearch, wikiCreate, wikiUpdate, openDoc } from './wiki'
import { createArtifact, screenshotArtifact } from './artifacts'
import { widgetReload, widgetLogs } from './widgets'
import { proposePlan, askUser, taskCreate, taskUpdate, reportProgress, chatSearch } from './chat'
import { chatGroupList, chatGroupCreate, chatGroupAssign } from './chatGroups'
import { chatPeek } from './chatPeek'
import { openProject, createProject, getSettings, changeSettings, workspaceInfo } from './workspace'
import { kleronHelp } from './help'
import { spaceDispatch, spaceResult, spacesList } from './hub'
import { squadAsk, squadFileCard, squadMessage, squadProposeEdit, squadStartJob } from './squad'
import {
  familiarLibraryList,
  familiarLibrarySave,
  familiarLibraryClaim,
  familiarLibraryRemove
} from './familiarLibrary'
import { delegate, delegateAwait, delegateStatus, delegateCancel, delegateRoute } from './delegate'

export {
  chatToolScope,
  toolDescription,
  toolRoot,
  type KleronTool,
  type KleronToolContext
} from './core'
export { kleronToolGateInput, exposesKleronTool, type KleronToolGateInput } from './gate'
export { isConversationPeekable } from './chatPeek'
export { clearKleronToolConversation, nudgeBlocks } from './conversation'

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
  // General tools (always available — open/create project, inspect/change settings, help).
  openProject,
  createProject,
  getSettings,
  changeSettings,
  kleronHelp,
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
  runChecks,
  workstreamList,
  workstreamCreate,
  workstreamUpdate,
  wikiList,
  wikiRead,
  wikiSearch,
  wikiCreate,
  wikiUpdate,
  openDoc,
  // Widget dev loop (spec-widget-sdk-inspectors §4.6), gated by widgets.devMode.
  widgetReload,
  widgetLogs,
  chatSearch,
  chatGroupList,
  chatGroupCreate,
  chatGroupAssign,
  chatPeek,
  createArtifact,
  screenshotArtifact,
  // Hub chats only (spec-hub H31).
  spacesList,
  spaceDispatch,
  spaceResult,
  // Squad jobs & threads (spec-familiar-squad §6.2, spec-familiar-polish-2 FP4–FP5).
  squadAsk,
  squadFileCard,
  squadProposeEdit,
  squadStartJob,
  squadMessage,
  familiarLibraryList,
  familiarLibrarySave,
  familiarLibraryClaim,
  familiarLibraryRemove,
  // Delegator (gated by agents.delegator.enabled).
  delegate,
  delegateAwait,
  delegateStatus,
  delegateCancel,
  delegateRoute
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
    const blocks = await nudgeBlocks(tool, ctx)
    if (blocks.length) return { ...result, content: [result.content, ...blocks].join('\n\n') }
  }
  return result
}
