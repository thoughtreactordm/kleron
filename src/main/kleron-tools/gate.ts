// gate.ts — the capability/settings inputs each Kleron tool's `gate` consults,
// and the named predicates the domain files register tools with. Both consumers
// (the MCP server and the http catalog) build the input here so they gate
// identically.

import { settingsService } from '../services/SettingsService'
import { exposesKleronTaskTools } from './taskToolPolicy'
import { exposesRoutePreviewTool } from './delegatorToolPolicy'
import type { AdapterCapabilities } from '../../shared/adapters/types'
import type { KleronToolProfile } from '../../shared/familiar/types'
import type { KleronTool } from './core'
import { squadWorktreeOf } from '../familiar/squad/squadHooks'
import { squadHubJobOf, squadThreadOf } from '../familiar/squad/squadThreads'

// ── Gating ───────────────────────────────────────────────────────────────────

/** The capability/settings inputs each tool's `gate` predicate consults. */
export interface KleronToolGateInput {
  /** An experience mode is picked (`experience.mode !== 'unset'`). Off → the pre-mode whitelist only. */
  modeSelected: boolean
  /** Brand ships native AskUserQuestion/Task* tools (skip the parity verbs). */
  nativeInteractionTools: boolean
  /**
   * 'stream-session' = persistent transport (Claude stream / the http loop);
   * 'one-shot' = single PTY spawn. Blocking interaction tools only flow on
   * stream sessions. The http-agentic loop is always 'stream-session'.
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
  /** Familiar is on (`familiar.enabled`): chats get the hand-off tools (sidekick §4.8). */
  familiarEnabled?: boolean
  /**
   * Familiar tool profile (WS31-5): a background session with no window. Drops
   * the preview, everything that reveals in or re-points the window, and settings.
   */
  familiar?: boolean
  /** The personal access: the familiar profile minus the project tools. Implies `familiar`. */
  personal?: boolean
  /**
   * A supervisor turn (Tell Familiar…): the familiar profile with the run
   * tools in place of a run's own `kleron_familiar_*` tools, and none of the
   * tools for a run's own card. Implies `familiar`; `personal` comes with it on
   * the personal access, which has no project.
   */
  supervisor?: boolean
  /**
   * A chain coordinator turn (spec-familiar-chains CH7): the personal profile
   * with only the chain tools (`kleron_familiar_chain_*`). Implies `personal`.
   */
  coordinator?: boolean
  /**
   * A Hub-scope chat (spec-hub H30): it gets the cross-space tools (`gateHub`)
   * and names a space on every space-scoped call. Never set with `familiar`.
   */
  hub?: boolean
  /**
   * The session runs in a squad worktree (spec-familiar-squad §6): a
   * Familiar's job, under its hard lines. It gets `kleron_squad_ask` and
   * `kleron_squad_file_card`.
   */
  squadJob?: boolean
  /**
   * The session is a Familiar's Hub thread (spec-familiar-squad R25). It gets
   * `kleron_squad_start_job`, and not `kleron_squad_message`.
   */
  squadThread?: boolean
  /**
   * The session is a Familiar's Hub job (the brief, U34). Also a `squadJob`;
   * like a thread, it can start a job in a space once the owner replies.
   */
  squadHubJob?: boolean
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
 * Build the gate input from the brand-specific bits the caller knows, reading the
 * feature toggles from settings (with the same defaults the former
 * KleronMcpService used). Shared so the MCP server and the http catalog gate
 * identically.
 */
export function kleronToolGateInput(opts: {
  nativeInteractionTools: boolean
  transport: 'one-shot' | 'stream-session'
  planFlow: AdapterCapabilities['planFlow']
  taskSource: AdapterCapabilities['taskSource']
  familiar?: boolean
  personal?: boolean
  supervisor?: boolean
  coordinator?: boolean
  hub?: boolean
  /** The session's working directory: a squad worktree makes it a squad job. */
  cwd?: string
  /** The session's chat: a Familiar's thread makes it a squad thread. */
  conversationId?: string
}): KleronToolGateInput {
  const { cwd, conversationId, ...rest } = opts
  const squadHubJob = !!squadHubJobOf(conversationId)
  return {
    ...rest,
    squadJob: !!squadWorktreeOf(cwd) || squadHubJob,
    squadThread: !!squadThreadOf(conversationId),
    squadHubJob,
    modeSelected: modeSelected(),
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
    familiarEnabled: safeBool('familiar.enabled', false)
  }
}

/** The gate flags a session's tool profile sets (WS31-10). */
export function toolProfileGate(
  profile: KleronToolProfile | undefined
): Pick<KleronToolGateInput, 'familiar' | 'personal' | 'supervisor' | 'coordinator'> {
  if (!profile) return {}
  if (profile === 'supervisor') return { familiar: true, supervisor: true }
  if (profile === 'personal-supervisor') return { familiar: true, personal: true, supervisor: true }
  if (profile === 'coordinator') return { familiar: true, personal: true, coordinator: true }
  return { familiar: true, ...(profile === 'personal' && { personal: true }) }
}

/** True once the user has picked an experience mode. Unreadable settings count as picked. */
export function modeSelected(): boolean {
  try {
    return settingsService.getMode() !== 'unset'
  } catch {
    // documented above: unreadable settings count as a mode picked, so tools stay available
    return true
  }
}

/**
 * The only tools an agent sees before a mode is picked (spec D6): enough to
 * recommend and apply one. `kleron_change_settings` restricts itself to
 * `experience.mode` meanwhile.
 */
export const PRE_MODE_TOOL_NAMES: ReadonlySet<string> = new Set([
  'kleron_change_settings',
  'kleron_workspace_info'
])

/** The refusal a project tool returns when reached before a mode is picked (stale catalog). */
export const PICK_MODE_FIRST = 'Pick an experience mode first (Lite / Nimble / Advanced).'

/**
 * Why a `kleron_change_settings` call must be refused before a mode is picked,
 * or null when it may proceed: until then `experience.mode` is the only key.
 */
export function preModeSettingsError(keys: readonly string[], selected: boolean): string | null {
  if (selected) return null
  const others = keys.filter((key) => key !== 'experience.mode')
  if (others.length === 0) return null
  return (
    `${PICK_MODE_FIRST} Until then experience.mode is the only setting you can change ` +
    `(refused: ${others.join(', ')}).`
  )
}

/**
 * Whether to expose `tool`: its own gate once a mode is picked, the pre-mode
 * whitelist before. Every consumer filters through this, not `tool.gate`.
 */
export function exposesKleronTool(
  tool: Pick<KleronTool, 'name' | 'gate'>,
  g: KleronToolGateInput
): boolean {
  if (g.modeSelected) return tool.gate(g)
  // The pre-mode whitelist is settings + workspace_info, both window tools.
  return gateWindow(g) && PRE_MODE_TOOL_NAMES.has(tool.name)
}

/** The familiar profile is on (the personal access implies it). */
const isFamiliar = (g: KleronToolGateInput): boolean => !!(g.familiar || g.personal)

// Gate predicates (named for readability at the registration sites).
/** A run's own Familiar tools (request, report, …): a Familiar run's session, not a supervisor's. */
export const gateFamiliar = (g: KleronToolGateInput): boolean =>
  isFamiliar(g) && !g.supervisor && !g.coordinator
/** The run tools (`kleron_familiar_runs`, `_steer`, …): only a supervisor turn sees them. */
export const gateSupervisor = (g: KleronToolGateInput): boolean => !!g.supervisor
/** The chain tools (`kleron_familiar_chain_retry`, …): only a chain coordinator turn sees them. */
export const gateCoordinator = (g: KleronToolGateInput): boolean => !!g.coordinator
/** Familiar's own state (the brief): every Familiar session but a coordinator's one-decision turn. */
export const gateFamiliarState = (g: KleronToolGateInput): boolean =>
  isFamiliar(g) && !g.coordinator
/** Tools that need, reveal in, or re-point the window, or change settings: off for Familiar. */
export const gateWindow = (g: KleronToolGateInput): boolean => !isFamiliar(g)
/**
 * A chat's bridge to the old Familiar (`kleron_familiar_handoff`, `_result`). Off:
 * that engine no longer starts (WS37-15), and a plain Hub chat passes work to the
 * squad with `kleron_squad_message`. The tools go with the engine at parity (P3).
 */
export const gateChatFamiliar = (): boolean => false
/**
 * The cross-space tools (list spaces, dispatch, result): Hub-scope chats only,
 * never Familiar (H31). No mode gates them, so they ship in every mode (H14).
 */
export const gateHub = (g: KleronToolGateInput): boolean => !!g.hub && !isFamiliar(g)
/** Dispatching work to a space: a Hub chat, but not a Familiar's thread, whose code changes are jobs (R25). */
export const gateHubDispatch = (g: KleronToolGateInput): boolean =>
  gateHub(g) && !g.squadThread && !g.squadJob
/** A squad job's own tools (`kleron_squad_ask`, `_file_card`): sessions in a squad worktree only. */
export const gateSquadJob = (g: KleronToolGateInput): boolean => !!g.squadJob
/** Squad memory (`kleron_squad_remember`, `kleron_squad_recall`): a job, or a Familiar's thread (U28). */
export const gateSquadMemory = (g: KleronToolGateInput): boolean => !!g.squadJob || !!g.squadThread
/**
 * Starting a job in a space (`kleron_squad_start_job`): a Familiar's Hub thread,
 * or its Hub job, whose chat can't change code itself either (U34).
 */
export const gateSquadThread = (g: KleronToolGateInput): boolean =>
  !!g.squadThread || !!g.squadHubJob
/** Passing a message to the squad (`kleron_squad_message`): a plain Hub chat, while Familiar is on. */
export const gateSquadMessage = (g: KleronToolGateInput): boolean =>
  gateHub(g) && !g.squadThread && !g.squadJob && !!g.familiarEnabled
/** Project tools (board, wiki, workstreams, artifacts, chat history): off for the personal access. */
export const gateProject = (g: KleronToolGateInput): boolean => !g.personal
export const gateKanban = (g: KleronToolGateInput): boolean => gateProject(g) && g.kanbanEnabled
/** The session's own card (`kleron_task_status`, …): a supervisor turn has none. */
export const gateBoundCard = (g: KleronToolGateInput): boolean => gateKanban(g) && !g.supervisor
export const gateWorkstreams = (g: KleronToolGateInput): boolean =>
  gateKanban(g) && g.workstreamsEnabled
export const gateWiki = (g: KleronToolGateInput): boolean => gateProject(g) && g.wikiEnabled
export const gateOpenCard = (g: KleronToolGateInput): boolean => gateWindow(g) && gateKanban(g)
export const gateOpenDoc = (g: KleronToolGateInput): boolean => gateWindow(g) && gateWiki(g)
export const gateAlways = (): boolean => true
export const gateAskUser = (g: KleronToolGateInput): boolean =>
  !(g.nativeInteractionTools && g.transport === 'stream-session')
export const gateTaskTools = (g: KleronToolGateInput): boolean => exposesKleronTaskTools(g)
export const gateProposePlan = (g: KleronToolGateInput): boolean =>
  g.planFlow === 'emulated' && g.planFlowEnabled && g.transport === 'stream-session'
export const gateDelegator = (g: KleronToolGateInput): boolean => g.delegatorEnabled
export const gateRoutePreview = (g: KleronToolGateInput): boolean => exposesRoutePreviewTool(g)
export const gatePreviewPanel = (g: KleronToolGateInput): boolean =>
  gateWindow(g) && g.previewEnabled
export const gatePreviewControl = (g: KleronToolGateInput): boolean =>
  gatePreviewPanel(g) && g.previewControlEnabled
export const gatePreviewEvaluate = (g: KleronToolGateInput): boolean =>
  gatePreviewControl(g) && g.previewAllowEvaluate
export const gatePreviewInput = (g: KleronToolGateInput): boolean =>
  gatePreviewControl(g) && g.previewAllowInput
export const gateArtifacts = (g: KleronToolGateInput): boolean =>
  gateProject(g) && g.artifactsEnabled
/** The artifact screenshot mounts through the window, so Familiar loses it too. */
export const gateArtifactScreenshot = (g: KleronToolGateInput): boolean =>
  gateWindow(g) && gateArtifacts(g)
