// The shared, brand-neutral Kleron tool registry, used by both the MCP server (KleronMcpService) and
// the in-process http-agentic loop.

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
import {
  missionDispatchFamiliar,
  missionSettle,
  spaceDispatch,
  spaceResult,
  spacesList
} from './hub'
import { squadAsk, squadFileCard, squadMessage, squadProposeEdit, squadStartJob } from './squad'
import {
  familiarLibraryList,
  familiarLibrarySave,
  familiarLibraryClaim,
  familiarLibraryRemove
} from './familiarLibrary'
import {
  delegate,
  delegateAwait,
  delegateStatus,
  delegateCancel,
  delegateRoute,
  delegatePlan,
  delegateStats
} from './delegate'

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
 * The order is the sequence the model sees in the catalog. Each tool's `gate` is consulted by both
 * consumers to decide exposure.
 */
export const KLERON_TOOLS: KleronTool[] = [
  askUser,
  taskCreate,
  taskUpdate,
  proposePlan,
  reportProgress,
  openProject,
  createProject,
  getSettings,
  changeSettings,
  kleronHelp,
  workspaceInfo,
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
  widgetReload,
  widgetLogs,
  chatSearch,
  chatGroupList,
  chatGroupCreate,
  chatGroupAssign,
  chatPeek,
  createArtifact,
  screenshotArtifact,
  spacesList,
  spaceDispatch,
  missionDispatchFamiliar,
  missionSettle,
  spaceResult,
  squadAsk,
  squadFileCard,
  squadProposeEdit,
  squadStartJob,
  squadMessage,
  familiarLibraryList,
  familiarLibrarySave,
  familiarLibraryClaim,
  familiarLibraryRemove,
  delegate,
  delegateAwait,
  delegateStatus,
  delegateCancel,
  delegateRoute,
  delegatePlan,
  delegateStats
]

export function gatedKleronToolNames(gateInput: KleronToolGateInput): string[] {
  return KLERON_TOOLS.filter((tool) => exposesKleronTool(tool, gateInput)).map((tool) => tool.name)
}

const KLERON_TOOL_BY_NAME = new Map<string, KleronTool>(KLERON_TOOLS.map((t) => [t.name, t]))

export function getKleronTool(name: string): KleronTool | undefined {
  return KLERON_TOOL_BY_NAME.get(name)
}

export function isKleronTool(name: string): boolean {
  return KLERON_TOOL_BY_NAME.has(name)
}

/**
 * Runs a tool call in the http loop: validates args against its zod schema, then runs the
 * self-gating, self-emitting handler, appending the bound-card nudge to successful reads and
 * progress results as the MCP server does. Never throws: failures become error results.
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
