// ---------------------------------------------------------------------------
// Familiar renderer store (spec-familiar §5.10)
// ---------------------------------------------------------------------------
// A reactive mirror of the Familiar host's status, project accesses and
// directives, runs, inbox and
// Summary feed cards.
// Main owns all of it; every change arrives as a `familiar:changed` topic, and
// this store re-reads just that topic. The board reads it to gate "Assign to
// Familiar" and to label the assignee chip with the card's latest run state
// (§13 Q5). The FamiliarPanel reads it, sends decisions through it, and keeps
// its open tab here so palette commands can steer it.
// ---------------------------------------------------------------------------

import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import type {
  Approval,
  BriefExportResult,
  CatalogRefreshSummary,
  Chain,
  ChainPlan,
  ChainPlanQuery,
  ContinueInChatPlan,
  Directive,
  DirectiveInput,
  FamiliarAvatar,
  FamiliarBrief,
  FamiliarCard,
  McpTrustLevel,
  FamiliarFeedCard,
  FamiliarStatus,
  FamiliarSchedule,
  FamiliarTopic,
  InboxItem,
  ProjectAccess,
  ProjectAccessInput,
  RequestFiling,
  Run,
  RunEvent,
  RunEventQuery,
  RunFileDiff,
  RunSteerResult,
  SuperviseInput,
  SuperviseScope,
  RunWorkspace,
  UpkeepTemplateInfo,
  WorkstreamOwnership,
  WorkstreamOwnershipInput
} from '@shared/familiar/types'
import { DEFAULT_FAMILIAR_AVATAR } from '@shared/familiar/avatar'
import { useWorkspaceStore } from './workspace'

/** Newest runs kept for the board's chips and the panel's Runs tab. */
const RUN_LIMIT = 200

/** Past briefs the Brief tab lists. */
const BRIEF_LIMIT = 60

/** Newest chains kept, across every ownership. */
const CHAIN_LIMIT = 100

/** Feed cards kept; main always adds whatever is still live. */
const CARD_LIMIT = 100

const trimSlash = (p: string): string => p.replace(/[\\/]+$/, '')

/**
 * `next` with every card that hasn't changed since `prev` kept as the same
 * object, so the feed re-renders only the cards that did. `signatures` holds
 * each kept card's JSON, so a reload serializes only what main just sent. Every
 * card the same and in the same order returns `prev` itself.
 */
export function keepUnchanged(
  prev: FamiliarFeedCard[],
  next: FamiliarFeedCard[],
  signatures: WeakMap<FamiliarFeedCard, string>
): FamiliarFeedCard[] {
  const byId = new Map(prev.map((card) => [card.id, card]))
  const merged = next.map((card) => {
    const signature = JSON.stringify(card)
    const old = byId.get(card.id)
    if (old && signatures.get(old) === signature) return old
    signatures.set(card, signature)
    return card
  })
  const same = merged.length === prev.length && merged.every((card, i) => card === prev[i])
  return same ? prev : merged
}

export type FamiliarTab = 'inbox' | 'brief' | 'runs' | 'directives' | 'policy'

/** What the Tell Familiar… bar is pinned to: a supervise scope, or one directive (SK5). */
export type TellScope = SuperviseScope | { directiveId: string }

/** The directive form: a directive to edit, or a new one under `accessId`. */
export interface DirectiveEditor {
  accessId: string
  directive: Directive | null
  /** The step it opens on; unset is Basics. */
  step?: 'schedule' | 'upkeep'
}

export const useFamiliarStore = defineStore('familiar', () => {
  const status = ref<FamiliarStatus | null>(null)
  /** Each project's ceiling, and the personal one (SK5). */
  const accesses = ref<ProjectAccess[]>([])
  /** Every access's directives, each default first. */
  const directives = ref<Directive[]>([])
  // Lists main replaces whole are shallow: no deep proxies over every run and card.
  const runs = shallowRef<Run[]>([])
  const inbox = ref<InboxItem[]>([])
  /** Stored briefs, newest day first. */
  const briefs = ref<FamiliarBrief[]>([])
  /** The Summary feed: today's unread digest first, then the most recently updated. */
  const cards = shallowRef<FamiliarFeedCard[]>([])
  const cardSignatures = new WeakMap<FamiliarFeedCard, string>()
  /** Unread cards that still wait on you: the Inbox tab's badge. */
  const unreadActionCount = computed(
    () => cards.value.filter((c) => c.kind === 'action' && c.item && c.readAt == null).length
  )
  /** Each run's newest timeline seq, from the `events` topic; a timeline reads what is past its own. */
  const eventSeqs = ref<Record<string, number>>({})
  /** The upkeep templates the directive form offers; fixed while the host runs. */
  const upkeepTemplates = ref<UpkeepTemplateInfo[]>([])
  /** Workstreams Familiar owns or owned, newest first. Read with `chains`. */
  const ownerships = ref<WorkstreamOwnership[]>([])
  /** Chains, newest first. */
  const chains = ref<Chain[]>([])
  /** Every schedule source, soonest first (spec-familiar-p3 §4.3). */
  const schedules = shallowRef<FamiliarSchedule[]>([])
  const workspace = useWorkspaceStore()

  // ── panel view state ─────────────────────────────────────────────────────────
  const tab = ref<FamiliarTab>('inbox')
  /** The run the Runs tab shows in detail. */
  const selectedRunId = ref<string | null>(null)
  /** The Project access form: an access to edit, `'new'` for a draft, or closed. */
  const accessEditor = ref<ProjectAccess | 'new' | null>(null)
  /** The directive form, or closed. */
  const directiveEditor = ref<DirectiveEditor | null>(null)
  /** The brief the Brief tab shows; null shows the newest. */
  const selectedBriefDay = ref<string | null>(null)
  /** The Tell Familiar… bar's scope chip (S8): one run, chain, access or directive, or none. */
  const tellScope = ref<TellScope | null>(null)
  /** Set to focus the bar; the bar clears it once focused, so a later mount still sees it. */
  const tellFocusRequested = ref(false)
  /** A feed card to scroll to; the Inbox clears it once shown, so a later mount still sees it. */
  const revealCardId = ref<string | null>(null)

  let unsubscribe: (() => void) | null = null

  // ── getters ──────────────────────────────────────────────────────────────────
  /** The host is up: `familiar.enabled` and its store opened. */
  const running = computed(() => status.value?.running === true)

  /** The display name, as the chip shows it. */
  const name = computed(() => status.value?.name.trim() || 'Familiar')

  /** The look every avatar wears: the saved one, or the default. */
  const look = computed((): FamiliarAvatar => status.value?.avatar ?? DEFAULT_FAMILIAR_AVATAR)

  /** The active project access covering `projectRoot`, or undefined. */
  const activeAccessFor = computed(
    () =>
      (projectRoot: string | null): ProjectAccess | undefined => {
        if (!projectRoot) return undefined
        const root = trimSlash(projectRoot)
        return accesses.value.find(
          (a) =>
            a.kind === 'project' &&
            a.status === 'active' &&
            a.projectRoot != null &&
            trimSlash(a.projectRoot) === root
        )
      }
  )

  /** The workspace's PM root: the project whose board the kanban panel shows. */
  const pmRoot = computed(
    () => workspace.folders.find((f) => f.id === workspace.pmRootId)?.path ?? null
  )

  /**
   * Why board cards can't be assigned to Familiar right now, or null when they
   * can: the host must be up and the open project needs an active access.
   */
  const assignBlock = computed<string | null>(() => {
    if (!running.value) {
      return status.value?.error
        ? `${name.value} failed to start: ${status.value.error}`
        : `${name.value} is off. Turn it on in Settings.`
    }
    if (!activeAccessFor.value(pmRoot.value)) {
      return `No active ${name.value} project access covers this project. Approve one first.`
    }
    return null
  })

  /** The active ownership of a workstream on the board's project, or undefined. */
  const ownershipFor = computed(() => (tag: string): WorkstreamOwnership | undefined => {
    const root = pmRoot.value && trimSlash(pmRoot.value)
    return ownerships.value.find(
      (o) => o.status === 'active' && o.workstream === tag && trimSlash(o.projectRoot) === root
    )
  })

  /** The newest run on a card (runs arrive newest first), or undefined. */
  const latestRunForCard = computed(() => {
    const index = new Map<string, Run>()
    for (const run of runs.value) {
      if (run.goalRef && !index.has(run.goalRef)) index.set(run.goalRef, run)
    }
    return (taskId: string): Run | undefined => index.get(taskId)
  })

  // ── actions ──────────────────────────────────────────────────────────────────
  // Reads are quiet: the host being off or mid-restart just means empty lists.
  async function load(topic: FamiliarTopic): Promise<void> {
    try {
      if (topic === 'status') status.value = await window.api.familiarStatus()
      else if (topic === 'accesses') {
        const [ceilings, scopes] = await Promise.all([
          window.api.familiarAccesses(),
          window.api.familiarDirectives()
        ])
        accesses.value = ceilings
        directives.value = scopes
      } else if (topic === 'runs') runs.value = await window.api.familiarRuns({ limit: RUN_LIMIT })
      else if (topic === 'inbox') inbox.value = await window.api.familiarInbox()
      else if (topic === 'briefs') briefs.value = await window.api.familiarBriefs(BRIEF_LIMIT)
      else if (topic === 'cards') {
        const next = await window.api.familiarCards(CARD_LIMIT)
        cards.value = keepUnchanged(cards.value, next, cardSignatures)
      } else if (topic === 'chains') {
        const [owned, latest] = await Promise.all([
          window.api.familiarOwnerships(),
          window.api.familiarChains({ limit: CHAIN_LIMIT })
        ])
        ownerships.value = owned
        chains.value = latest
      } else if (topic === 'schedules') schedules.value = await window.api.familiarSchedules()
    } catch {
      if (topic === 'accesses') {
        accesses.value = []
        directives.value = []
      } else if (topic === 'runs') runs.value = []
      else if (topic === 'inbox') inbox.value = []
      else if (topic === 'briefs') briefs.value = []
      else if (topic === 'cards') cards.value = []
      else if (topic === 'chains') {
        ownerships.value = []
        chains.value = []
      } else if (topic === 'schedules') schedules.value = []
    }
  }

  async function loadTemplates(): Promise<void> {
    try {
      upkeepTemplates.value = await window.api.familiarUpkeepTemplates()
    } catch {
      upkeepTemplates.value = []
    }
  }

  function loadAll(): Promise<void> {
    return Promise.all([
      load('status'),
      load('accesses'),
      load('runs'),
      load('inbox'),
      load('briefs'),
      load('cards'),
      load('chains'),
      load('schedules'),
      loadTemplates()
    ]).then(() => undefined)
  }

  // Decisions and edits reject with main's reason; callers report it.
  const approve = (approvalId: string): Promise<Approval> => window.api.familiarApprove(approvalId)
  const deny = (approvalId: string): Promise<Approval> => window.api.familiarDeny(approvalId)
  const resumeRun = (runId: string): Promise<Run> => window.api.familiarResume(runId)
  const discardRun = (runId: string): Promise<void> => window.api.familiarDiscard(runId)
  /** Give a live, queued or stopped run an owner instruction. */
  const steerRun = (
    runId: string,
    text: string,
    opts?: { interrupt?: boolean; cardId?: string }
  ): Promise<RunSteerResult> => window.api.familiarSteer(runId, text, opts)
  /** Tell Familiar…: queue a supervisor turn on the owner's prompt; its steer card reports. */
  const supervise = (input: SuperviseInput): Promise<Run> => window.api.familiarSupervise(input)
  /** Reply on a request card: its next supervisor turn resumes the thread (SK4). */
  const replyToRequest = (cardId: string, text: string): Promise<Run> =>
    window.api.familiarReplyToRequest(cardId, text)
  /** File a request under another directive while none of its runs has begun (§4.4). */
  const refileRequest = (cardId: string, directiveId: string): Promise<RequestFiling> =>
    window.api.familiarRefileRequest(cardId, directiveId)
  const runCatchUp = (sourceId: string): Promise<void> => window.api.familiarCatchUpRun(sourceId)
  const skipCatchUp = (sourceId: string): Promise<void> => window.api.familiarCatchUpSkip(sourceId)
  /** Stop a schedule firing until Resume; the slots it misses are skipped. */
  const pauseSchedule = (sourceId: string): Promise<void> =>
    window.api.familiarSchedulePause(sourceId)
  const resumeSchedule = (sourceId: string): Promise<void> =>
    window.api.familiarScheduleResume(sourceId)
  /** Fire a schedule now, outside its cadence. */
  const runScheduleNow = (sourceId: string): Promise<void> =>
    window.api.familiarScheduleRunNow(sourceId)
  /** Remove a recurring request, or cancel a deferred one. */
  const deleteSchedule = (sourceId: string): Promise<void> =>
    window.api.familiarScheduleDelete(sourceId)
  /** Move a deferred request's start. */
  const moveSchedule = (requestId: string, at: number): Promise<void> =>
    window.api.familiarScheduleMove(requestId, at)
  /** Save the look (null resets it); the `status` topic carries it back to every avatar. */
  const saveAvatar = (avatar: FamiliarAvatar | null): Promise<FamiliarAvatar | null> =>
    window.api.familiarSaveAvatar(avatar)
  /** Mark a feed card read; a digest unpins. */
  const markCardRead = (cardId: string): Promise<FamiliarCard | null> =>
    window.api.familiarMarkCardRead(cardId)
  /** Approve (apply) or reject a pending proposal card. */
  const decideProposal = (cardId: string, decision: 'approve' | 'reject'): Promise<FamiliarCard> =>
    window.api.familiarDecideProposal(cardId, decision)
  /** Cancel a scheduled (deferred) request before it starts. */
  const cancelScheduled = (requestId: string): Promise<FamiliarCard> =>
    window.api.familiarCancelScheduled(requestId)
  /** File a pending proposal trusting the MCP server an approval's tool is on. */
  const trustMcp = (approvalId: string, level: McpTrustLevel): Promise<FamiliarCard> =>
    window.api.familiarTrustMcp(approvalId, level)
  /** MCP server names Kleron knows for a project, for the trusted servers picker. */
  const mcpServers = (projectRoot: string | null, accessId?: string): Promise<string[]> =>
    window.api.familiarMcpServers(projectRoot, accessId)
  /** A run's timeline oldest first; `afterSeq` reads only what is newer. */
  const runEvents = (runId: string, query?: RunEventQuery): Promise<RunEvent[]> =>
    window.api.familiarRunEvents(runId, query)
  const runWorkspace = (runId: string): Promise<RunWorkspace> =>
    window.api.familiarRunWorkspace(runId)
  const runDiff = (runId: string): Promise<RunFileDiff[]> => window.api.familiarRunDiff(runId)
  const checkoutRunBranch = (runId: string): Promise<void> =>
    window.api.familiarCheckoutRunBranch(runId)
  /** Hand a stopped run to the chat `conversationId` (Q6); main binds the card to it. */
  const continueInChat = (runId: string, conversationId: string): Promise<ContinueInChatPlan> =>
    window.api.familiarContinueInChat(runId, conversationId)
  const saveAccess = (input: ProjectAccessInput): Promise<ProjectAccess> =>
    window.api.familiarSaveAccess(input)
  const saveDirective = (input: DirectiveInput): Promise<Directive> =>
    window.api.familiarSaveDirective(input)
  const approveDirective = (directiveId: string): Promise<Directive> =>
    window.api.familiarApproveDirective(directiveId)
  const setDefaultDirective = (directiveId: string): Promise<Directive> =>
    window.api.familiarSetDefaultDirective(directiveId)
  const deleteDirective = (directiveId: string): Promise<Directive> =>
    window.api.familiarDeleteDirective(directiveId)
  const approveAccess = (accessId: string): Promise<ProjectAccess> =>
    window.api.familiarApproveAccess(accessId)
  /** Pause these accesses, or every active one. */
  const pauseAccesses = (accessIds?: string[]): Promise<ProjectAccess[]> =>
    window.api.familiarPauseAccesses(accessIds)
  /** Resume these accesses, or every paused one. */
  const resumeAccesses = (accessIds?: string[]): Promise<ProjectAccess[]> =>
    window.api.familiarResumeAccesses(accessIds)
  /** Write today's brief now; it replaces an earlier one for the day. */
  const generateBrief = (): Promise<FamiliarBrief> => window.api.familiarGenerateBrief()
  /** Re-read Kleron's model catalogs now; what changed lands in the next brief. */
  const refreshCatalog = (): Promise<CatalogRefreshSummary> => window.api.familiarRefreshCatalog()
  /** Write a brief into one project as a markdown artifact (D17). */
  const exportBrief = (day: string, projectRoot: string): Promise<BriefExportResult> =>
    window.api.familiarExportBrief(day, projectRoot)

  /** Show one brief in the Brief tab; null shows the newest. */
  function showBrief(day: string | null = null): void {
    selectedBriefDay.value = day
    tab.value = 'brief'
  }

  /** Show one run in the Runs tab. */
  function showRun(runId: string): void {
    selectedRunId.value = runId
    tab.value = 'runs'
  }

  /** Show one request (or any feed card) in the Inbox, scrolled into view. */
  function showRequest(cardId: string): void {
    revealCardId.value = cardId
    tab.value = 'inbox'
  }

  /** Show the Inbox with the Tell Familiar… bar focused, pinned to `scope` when given. */
  function tellFamiliar(scope?: TellScope): void {
    if (scope) tellScope.value = scope
    tab.value = 'inbox'
    tellFocusRequested.value = true
  }

  /** Open the Project access form on the Directives tab, for a new draft or an edit. */
  function editAccess(access: ProjectAccess | 'new'): void {
    tab.value = 'directives'
    accessEditor.value = access
  }

  /** Open the directive form on the Directives tab: an edit, or a new one under `accessId`. */
  function editDirective(
    accessId: string,
    directive: Directive | null = null,
    step?: DirectiveEditor['step']
  ): void {
    tab.value = 'directives'
    directiveEditor.value = { accessId, directive, ...(step && { step }) }
  }

  /** Hand a card to Familiar. Main binds it and queues its run; rejects with why. */
  function assign(taskId: string): Promise<Run> {
    return window.api.familiarAssign(taskId)
  }

  /** Hand a workstream to Familiar under a project directive; rejects with why. */
  const ownWorkstream = (input: WorkstreamOwnershipInput): Promise<WorkstreamOwnership> =>
    window.api.familiarOwnWorkstream(input)

  /** Release a workstream; a chain mid-step stops at its next step boundary. */
  const releaseWorkstream = (ownershipId: string): Promise<WorkstreamOwnership> =>
    window.api.familiarReleaseWorkstream(ownershipId)

  /**
   * One more attempt at the card a parked chain stopped on, with your note in its prompt;
   * `discardChanges` first resets what a restart left uncommitted.
   */
  const retryChainStep = (chainId: string, note?: string, discardChanges?: boolean): Promise<Run> =>
    window.api.familiarRetryChainStep(chainId, note, discardChanges)

  /** Skip the card a parked chain stopped on; rejects while a chain card depends on it. */
  const skipChainStep = (chainId: string): Promise<Chain> =>
    window.api.familiarSkipChainStep(chainId)

  /** Land a chain that parked while landing again, from the base merge. */
  const retryLanding = (chainId: string): Promise<Chain> => window.api.familiarRetryLanding(chainId)

  /** End a chain, keeping its phase branch. */
  const stopChain = (chainId: string): Promise<Chain> => window.api.familiarStopChain(chainId)

  /** Pause a chain: the step it's on finishes, then it waits. */
  const pauseChain = (chainId: string): Promise<Chain> => window.api.familiarPauseChain(chainId)

  /** Resume a paused chain; it picks its next card at once. */
  const resumeChain = (chainId: string): Promise<Chain> => window.api.familiarResumeChain(chainId)

  /** The cards a chain would work, in order, from the board as it is now. */
  const planChain = (query: ChainPlanQuery): Promise<ChainPlan> =>
    window.api.familiarPlanChain(query)

  /** Take a card back from Familiar. Rejects while a run is working it. */
  function unassign(taskId: string): Promise<void> {
    return window.api.familiarUnassign(taskId)
  }

  /** Load everything and follow main's change topics. Idempotent. */
  function init(): void {
    void loadAll()
    if (unsubscribe) return
    unsubscribe = window.api.onFamiliarChanged(async (change) => {
      if (change.topic === 'events') {
        eventSeqs.value[change.runId] = change.seq
        return
      }
      const { topic } = change
      const wasRunning = running.value
      await load(topic)
      // The host starting or stopping changes what every list reads.
      if (topic === 'status' && running.value !== wasRunning) void loadAll()
    })
  }

  function teardown(): void {
    unsubscribe?.()
    unsubscribe = null
  }

  return {
    status,
    accesses,
    directives,
    runs,
    inbox,
    briefs,
    cards,
    unreadActionCount,
    upkeepTemplates,
    ownerships,
    chains,
    schedules,
    tab,
    selectedRunId,
    accessEditor,
    directiveEditor,
    selectedBriefDay,
    running,
    name,
    look,
    activeAccessFor,
    pmRoot,
    assignBlock,
    ownershipFor,
    latestRunForCard,
    load,
    assign,
    unassign,
    ownWorkstream,
    releaseWorkstream,
    retryChainStep,
    retryLanding,
    skipChainStep,
    stopChain,
    pauseChain,
    resumeChain,
    planChain,
    approve,
    deny,
    resumeRun,
    discardRun,
    steerRun,
    replyToRequest,
    refileRequest,
    supervise,
    runCatchUp,
    skipCatchUp,
    pauseSchedule,
    resumeSchedule,
    runScheduleNow,
    deleteSchedule,
    moveSchedule,
    saveAvatar,
    markCardRead,
    decideProposal,
    cancelScheduled,
    trustMcp,
    mcpServers,
    runEvents,
    eventSeqs,
    runWorkspace,
    runDiff,
    checkoutRunBranch,
    continueInChat,
    saveAccess,
    saveDirective,
    approveDirective,
    setDefaultDirective,
    deleteDirective,
    approveAccess,
    pauseAccesses,
    resumeAccesses,
    generateBrief,
    refreshCatalog,
    exportBrief,
    showBrief,
    showRun,
    showRequest,
    revealCardId,
    tellScope,
    tellFocusRequested,
    tellFamiliar,
    editAccess,
    editDirective,
    init,
    teardown
  }
})
