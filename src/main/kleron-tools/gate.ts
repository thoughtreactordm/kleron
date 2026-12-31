// The MCP server and the http catalog both build their gate input here, so they gate identically.

import { settingsService } from '../services/SettingsService'
import { exposesKleronTaskTools } from './taskToolPolicy'
import { exposesRoutePreviewTool } from './delegatorToolPolicy'
import type { AdapterCapabilities } from '../../shared/adapters/types'
import type { KleronTool } from './core'
import { squadWorktreeOf } from '../familiar/squad/squadHooks'
import { squadHubJobOf, squadThreadOf } from '../familiar/squad/squadThreads'
import { hasChecksFile } from '../services/checks/checksFile'

export interface KleronToolGateInput {
  /** Brand ships native AskUserQuestion/Task* tools (skip the parity verbs). */
  nativeInteractionTools: boolean
  /**
   * 'stream-session' is a persistent transport (Claude stream, or the http-agentic loop, which is
   * always stream-session); 'one-shot' is a single PTY spawn. Blocking interaction tools only flow
   * on stream sessions.
   */
  transport: 'one-shot' | 'stream-session'
  planFlow: AdapterCapabilities['planFlow']
  /** Where the brand's in-chat task list comes from; own-stream sources hide kleron_task_*. */
  taskSource: AdapterCapabilities['taskSource']
  planFlowEnabled: boolean
  kanbanEnabled: boolean
  workstreamsEnabled: boolean
  wikiEnabled: boolean
  delegatorEnabled: boolean
  /** Smart routing on (agents.delegator.router.enabled). */
  routerEnabled: boolean
  /** Expose the diagnostic kleron_delegate_route tool. */
  routePreviewToolEnabled: boolean
  artifactsEnabled: boolean
  /** The Preview panel is available (panels.enabled.preview). */
  previewEnabled: boolean
  /** Let agents observe/drive the live preview (navigate/screenshot/console). */
  previewControlEnabled: boolean
  /** Let agents run arbitrary JS in the preview (kleron_preview_evaluate). */
  previewAllowEvaluate: boolean
  /** Let agents drive input in the preview (kleron_preview_click/type/press/hover/scroll). */
  previewAllowInput: boolean
  /** Widget dev mode (`widgets.devMode`): agents get kleron_widget_reload and kleron_widget_logs. */
  widgetDevMode?: boolean
  /** Familiar is on (`familiar.enabled`): chats get the hand-off tools. */
  familiarEnabled?: boolean
  /**
   * A Hub-scope chat: it gets the cross-space tools (`gateHub`) and names a space on every
   * space-scoped call.
   */
  hub?: boolean
  /**
   * The session runs in a squad worktree: a Familiar's job, under its hard lines. It gets
   * `kleron_squad_ask` and `kleron_squad_file_card`.
   */
  squadJob?: boolean
  /**
   * The session is a Familiar's Hub thread. It gets `kleron_squad_start_job`, and not
   * `kleron_squad_message`.
   */
  squadThread?: boolean
  /**
   * The session is a Familiar's Hub job. Also a `squadJob`; like a thread, it can start a job in a
   * space once the owner replies.
   */
  squadHubJob?: boolean
  /** The session's project has a `.kleron/checks.json`: it gets `kleron_run_checks`. */
  checksFile?: boolean
  /**
   * The calling conversation has a Chat Group, a parent or a spin-off to read: exposes
   * `kleron_chat_peek`.
   */
  chatPeekable?: boolean
}

export function safeBool(
  key: Parameters<typeof settingsService.get>[0],
  fallback: boolean
): boolean {
  try {
    return settingsService.get(key) as boolean
  } catch {
    // settings not readable yet (early boot or tests): use the feature's default (read per gate build, no log)
    return fallback
  }
}

/**
 * Builds the gate input from the brand-specific bits the caller knows, reading feature toggles
 * from settings. The MCP server and the http catalog share it so they gate identically.
 */
export function kleronToolGateInput(opts: {
  nativeInteractionTools: boolean
  transport: 'one-shot' | 'stream-session'
  planFlow: AdapterCapabilities['planFlow']
  taskSource: AdapterCapabilities['taskSource']
  hub?: boolean
  /** The session's working directory: a squad worktree makes it a squad job. */
  cwd?: string
  /** The session's chat: a Familiar's thread makes it a squad thread. */
  conversationId?: string
  /** The PM root the session's tools act on (`toolRoot`): its checks.json gates kleron_run_checks. */
  root?: string | null
  chatPeekable?: boolean
}): KleronToolGateInput {
  const { cwd, conversationId, root, ...rest } = opts
  const squadHubJob = !!squadHubJobOf(conversationId)
  return {
    ...rest,
    squadJob: !!squadWorktreeOf(cwd) || squadHubJob,
    squadThread: !!squadThreadOf(conversationId),
    squadHubJob,
    checksFile: !!root && hasChecksFile(root),
    planFlowEnabled: safeBool('agents.planFlow.enabled', true),
    kanbanEnabled: safeBool('kanban.enabled', true),
    workstreamsEnabled: safeBool('workstreams.enabled', false),
    wikiEnabled: safeBool('wiki.enabled', true),
    delegatorEnabled: safeBool('agents.delegator.enabled', false),
    routerEnabled: safeBool('agents.delegator.router.enabled', false),
    routePreviewToolEnabled: safeBool('agents.delegator.router.exposePreviewTool', false),
    artifactsEnabled: safeBool('artifacts.enabled', true),
    previewEnabled: safeBool('panels.enabled.preview', true),
    previewControlEnabled: safeBool('agents.preview.control', true),
    previewAllowEvaluate: safeBool('agents.preview.allowEvaluate', false),
    previewAllowInput: safeBool('agents.preview.allowInput', false),
    widgetDevMode: safeBool('widgets.devMode', false),
    familiarEnabled: safeBool('familiar.enabled', false)
  }
}

/**
 * Whether to expose `tool` for the given gate input. Every consumer filters through this.
 */
export function exposesKleronTool(tool: Pick<KleronTool, 'gate'>, g: KleronToolGateInput): boolean {
  return tool.gate(g)
}

/**
 * The cross-space tools (list spaces, dispatch, result): Hub-scope chats only.
 */
export const gateHub = (g: KleronToolGateInput): boolean => !!g.hub
/**
 * Dispatching work to a space: a Hub chat, but not a Familiar's thread, whose code changes are
 * jobs.
 */
export const gateHubDispatch = (g: KleronToolGateInput): boolean =>
  gateHub(g) && !g.squadThread && !g.squadJob
/** A squad job's own tools (`kleron_squad_ask`, `_file_card`): sessions in a squad worktree only. */
export const gateSquadJob = (g: KleronToolGateInput): boolean => !!g.squadJob
/** Playbook / `you.md` edit proposals (`kleron_squad_propose_edit`): a job, or a Familiar's thread. */
export const gateSquadDocEdit = (g: KleronToolGateInput): boolean => !!g.squadJob || !!g.squadThread
/** Familiar Library (`kleron_familiar_library_*`): a Familiar's job or thread. */
export const gateSquadLibrary = (g: KleronToolGateInput): boolean => !!g.squadJob || !!g.squadThread
/**
 * Starting a job in a space (`kleron_squad_start_job`): a Familiar's Hub thread, or its Hub job,
 * whose chat can't change code itself either.
 */
export const gateSquadThread = (g: KleronToolGateInput): boolean =>
  !!g.squadThread || !!g.squadHubJob
/** Passing a message to the squad (`kleron_squad_message`): a plain Hub chat, while Familiar is on. */
export const gateSquadMessage = (g: KleronToolGateInput): boolean =>
  gateHub(g) && !g.squadThread && !g.squadJob && !!g.familiarEnabled
export const gateKanban = (g: KleronToolGateInput): boolean => g.kanbanEnabled
export const gateWorkstreams = (g: KleronToolGateInput): boolean =>
  gateKanban(g) && g.workstreamsEnabled
export const gateWiki = (g: KleronToolGateInput): boolean => g.wikiEnabled
export const gateAlways = (): boolean => true
export const gateAskUser = (g: KleronToolGateInput): boolean =>
  !(g.nativeInteractionTools && g.transport === 'stream-session')
export const gateTaskTools = (g: KleronToolGateInput): boolean => exposesKleronTaskTools(g)
export const gateProposePlan = (g: KleronToolGateInput): boolean =>
  g.planFlow === 'emulated' && g.planFlowEnabled && g.transport === 'stream-session'
export const gateDelegator = (g: KleronToolGateInput): boolean => g.delegatorEnabled
export const gateRoutePreview = (g: KleronToolGateInput): boolean => exposesRoutePreviewTool(g)
export const gatePreviewPanel = (g: KleronToolGateInput): boolean => g.previewEnabled
export const gatePreviewControl = (g: KleronToolGateInput): boolean =>
  gatePreviewPanel(g) && g.previewControlEnabled
export const gatePreviewEvaluate = (g: KleronToolGateInput): boolean =>
  gatePreviewControl(g) && g.previewAllowEvaluate
export const gatePreviewInput = (g: KleronToolGateInput): boolean =>
  gatePreviewControl(g) && g.previewAllowInput
export const gateChecks = (g: KleronToolGateInput): boolean => !!g.checksFile && !g.hub

/** The widget dev loop tools: only while the user has widget dev mode on. */
export const gateWidgetDev = (g: KleronToolGateInput): boolean => !!g.widgetDevMode
export const gateArtifacts = (g: KleronToolGateInput): boolean => g.artifactsEnabled
/** `kleron_chat_peek`: exposed only when the active chat has a Chat Group, a parent or a spin-off. */
export const gateChatPeek = (g: KleronToolGateInput): boolean => !!g.chatPeekable
