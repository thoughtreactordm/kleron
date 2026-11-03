// ---------------------------------------------------------------------------
// FamiliarPanel decisions (spec-familiar §5.10, D14): approve and deny an
// approval, resume, discard or continue a stopped run in chat (Q6), retry or
// skip the card a parked chain stopped on, or pause, resume or stop the chain
// (CH7), retry a landing or mark a landing's cards Done
// (spec-familiar-chains §4.6), assign or release a workstream (CH1), run or
// skip a catch-up (Q2), approve, pause and resume a project access, approve,
// make default or delete one of its directives (SK5), and steer a run
// with an owner instruction (spec-familiar-summary §4.5), and approve or reject
// a steering proposal (S11). Each one runs once
// at a time, reports a failure with what to do next, and confirms the outcome.
// Main does the work; approvals never wait on the agent's tool call, so these
// return as soon as main has recorded them.
// ---------------------------------------------------------------------------

import { ref } from 'vue'
import { errorMessage } from '@shared/errorStrategy'
import type { ContextCard } from '@shared/contextCards'
import {
  isSupervisorRun,
  type Approval,
  type CatchUpOffer,
  type Chain,
  type ContinueInChatPlan,
  type Directive,
  type FamiliarCard,
  type FamiliarFeedCard,
  type FamiliarSchedule,
  type InboxItem,
  type McpTrustLevel,
  type ProjectAccess,
  type Run,
  type SuperviseInput,
  type WorkstreamOwnership
} from '@shared/familiar/types'
import {
  requestAskText,
  requestTranscript
} from '@renderer/components/panels/familiar/familiarFormat'
import { useFamiliarLabels } from '@renderer/components/panels/familiar/useFamiliarLabels'
import FamiliarAssignWorkstreamModal from '@renderer/components/panels/familiar/FamiliarAssignWorkstreamModal.vue'
import FamiliarChainRetryModal from '@renderer/components/panels/familiar/FamiliarChainRetryModal.vue'
import FamiliarContinueModal from '@renderer/components/panels/familiar/FamiliarContinueModal.vue'
import FamiliarDiscardModal from '@renderer/components/panels/familiar/FamiliarDiscardModal.vue'
import FamiliarDeleteDirectiveModal from '@renderer/components/panels/familiar/FamiliarDeleteDirectiveModal.vue'
import { forkMarkerKey } from '@renderer/composables/useAgentConfig'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useLayoutStore } from '@renderer/stores/layout'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { buildKanbanContextCard } from '@renderer/utils/kanbanContextCard'
import { notifyError } from '@renderer/utils/notifyError'

type ChainInboxItem = Extract<InboxItem, { kind: 'chain' }>
type LandingInboxItem = Extract<InboxItem, { kind: 'episode' }>

/** A chain and the busy key its buttons share: an inbox item's id, or `chain:<id>`. */
type ChainTarget = { id: string; chain: Chain }

/** The busy key the Chains section's buttons use; the inbox's chain item has the same id. */
export const chainKey = (chain: Chain): string => `chain:${chain.id}`

/** The busy key a Schedules list row's buttons share. */
export const scheduleKey = (row: FamiliarSchedule): string => `schedule:${row.sourceId}`

/** Keys of decisions in flight, shared by every tab that shows the same item. */
const pending = ref(new Set<string>())

export function useFamiliarActions(): {
  isBusy: (key: string) => boolean
  approve: (approval: Approval) => Promise<void>
  deny: (approval: Approval) => Promise<void>
  resumeRun: (run: Run) => Promise<void>
  discardRun: (run: Run) => Promise<void>
  tell: (input: SuperviseInput) => Promise<Run | null>
  replyToRequest: (card: FamiliarCard, text: string) => Promise<boolean>
  refileRequest: (card: FamiliarCard, directiveId: string) => Promise<boolean>
  continueInChat: (run: Run) => Promise<void>
  continueRequestInChat: (card: FamiliarFeedCard) => Promise<void>
  retryChainStep: (item: ChainInboxItem, opts?: { discardChanges?: boolean }) => Promise<void>
  skipChainStep: (item: ChainInboxItem) => Promise<void>
  stopChain: (target: ChainTarget) => Promise<void>
  pauseChain: (chain: Chain) => Promise<void>
  resumeChain: (chain: Chain) => Promise<void>
  assignWorkstream: (workstream?: string) => Promise<void>
  releaseWorkstream: (ownership: WorkstreamOwnership) => Promise<void>
  retryLanding: (item: LandingInboxItem) => Promise<void>
  markLandedDone: (item: LandingInboxItem) => Promise<void>
  runCatchUp: (offer: CatchUpOffer) => Promise<void>
  skipCatchUp: (offer: CatchUpOffer) => Promise<void>
  approveAccess: (access: ProjectAccess) => Promise<void>
  pauseAccess: (access: ProjectAccess) => Promise<void>
  resumeAccess: (access: ProjectAccess) => Promise<void>
  approveDirective: (directive: Directive) => Promise<void>
  setDefaultDirective: (directive: Directive) => Promise<void>
  deleteDirective: (directive: Directive) => Promise<void>
  decideProposal: (card: FamiliarCard, decision: 'approve' | 'reject') => Promise<void>
  cancelScheduled: (card: FamiliarCard) => Promise<void>
  trustMcp: (approval: Approval, server: string, level: McpTrustLevel) => Promise<void>
  pauseSchedule: (row: FamiliarSchedule) => Promise<void>
  resumeSchedule: (row: FamiliarSchedule) => Promise<void>
  runScheduleNow: (row: FamiliarSchedule) => Promise<void>
  deleteSchedule: (row: FamiliarSchedule) => Promise<void>
  moveSchedule: (row: FamiliarSchedule, at: number) => Promise<boolean>
} {
  const familiar = useFamiliarStore()
  const labels = useFamiliarLabels()
  const toast = useToast()
  const overlay = useOverlay()

  const isBusy = (key: string): boolean => pending.value.has(key)

  /** Run `fn` once per key; on failure say what failed, why, and `remedy`. */
  async function act(
    key: string,
    failed: string,
    remedy: string,
    fn: () => Promise<unknown>
  ): Promise<boolean> {
    if (pending.value.has(key)) return false
    pending.value.add(key)
    try {
      await fn()
      return true
    } catch (error) {
      notifyError({ title: failed, error, description: `${errorMessage(error)} ${remedy}` })
      return false
    } finally {
      pending.value.delete(key)
    }
  }

  async function approve(approval: Approval): Promise<void> {
    const ok = await act(
      `approval:${approval.id}`,
      "Couldn't approve the request",
      'Refresh the inbox; if the run ended, assign its card again.',
      () => familiar.approve(approval.id)
    )
    if (ok) toast.add({ title: 'Approved', description: approval.summary, color: 'success' })
  }

  async function deny(approval: Approval): Promise<void> {
    const ok = await act(
      `approval:${approval.id}`,
      "Couldn't deny the request",
      'Refresh the inbox and try again.',
      () => familiar.deny(approval.id)
    )
    if (ok) toast.add({ title: 'Denied', description: approval.summary, color: 'neutral' })
  }

  async function resumeRun(run: Run): Promise<void> {
    const ok = await act(
      `run:${run.id}`,
      "Couldn't resume the run",
      'Check the run in the Runs tab, or discard it.',
      () => familiar.resumeRun(run.id)
    )
    if (ok) toast.add({ title: 'Resume queued', color: 'success', icon: 'i-lucide-play' })
  }

  /** One more attempt at the card a parked chain stopped on, with an optional note for it. */
  async function retryChainStep(
    item: ChainInboxItem,
    opts: { discardChanges?: boolean } = {}
  ): Promise<void> {
    const discard = !!opts.discardChanges
    const note = await overlay
      .create(FamiliarChainRetryModal, {
        destroyOnClose: true,
        props: { card: item.card?.ref ?? item.step.taskId, discard }
      })
      .open()
    if (typeof note !== 'string') return
    const ok = await act(
      item.id,
      discard ? "Couldn't discard the changes and retry" : "Couldn't retry the card",
      discard
        ? 'Check the Familiar worktree is still on the card branch, or Retry with the changes.'
        : 'Refresh the inbox; if the chain moved on, check it in the Runs tab.',
      () => familiar.retryChainStep(item.chain.id, note, discard)
    )
    if (ok) toast.add({ title: 'Retry queued', color: 'success', icon: 'i-lucide-rotate-ccw' })
  }

  async function skipChainStep(item: ChainInboxItem): Promise<void> {
    const ok = await act(
      item.id,
      "Couldn't skip the card",
      'Retry it, continue it in chat, or stop the chain instead.',
      () => familiar.skipChainStep(item.chain.id)
    )
    if (ok) {
      toast.add({
        title: 'Card skipped',
        description: 'The chain goes on without it. The card keeps its column and branch.',
        color: 'neutral',
        icon: 'i-lucide-skip-forward'
      })
    }
  }

  /** Land a chain that parked while landing again, once you've fixed what stopped it. */
  async function retryLanding(item: LandingInboxItem): Promise<void> {
    const ok = await act(
      item.id,
      "Couldn't retry the landing",
      'Refresh the inbox; if the chain moved on, check it in the Runs tab.',
      () => familiar.retryLanding(item.chain.id)
    )
    if (ok) toast.add({ title: 'Landing again', color: 'success', icon: 'i-lucide-rotate-ccw' })
  }

  /**
   * Move a landing's merged cards to Done (CH10). It's your action, made
   * through the board's own move; Familiar never marks a card Done.
   */
  async function markLandedDone(item: LandingInboxItem): Promise<void> {
    const ok = await act(
      item.id,
      "Couldn't mark the landed cards Done",
      'Move the rest on the board instead.',
      async () => {
        if (useAppStore().currentProject?.path !== item.projectRoot) {
          throw new Error(`Open ${item.projectRoot} first: its board holds these cards.`)
        }
        const kanban = useKanbanStore()
        for (const card of item.cards) await kanban.moveCard(card.taskId, 'done')
        await familiar.load('inbox')
      }
    )
    if (ok) {
      const n = item.cards.length
      toast.add({
        title: `${n === 1 ? '1 card' : `${n} cards`} marked Done`,
        description: item.cards.map((c) => c.ref).join(', '),
        color: 'success',
        icon: 'i-lucide-check-check'
      })
    }
  }

  async function stopChain({ id, chain }: ChainTarget): Promise<void> {
    const ok = await act(id, "Couldn't stop the chain", 'Refresh the inbox and try again.', () =>
      familiar.stopChain(chain.id)
    )
    if (ok) {
      toast.add({
        title: 'Chain stopped',
        description: `${chain.phaseBranch} keeps what merged so far.`,
        color: 'neutral',
        icon: 'i-lucide-square'
      })
    }
  }

  async function pauseChain(chain: Chain): Promise<void> {
    const ok = await act(
      chainKey(chain),
      "Couldn't pause the chain",
      'It may have moved on. Check the Chains section and try again.',
      () => familiar.pauseChain(chain.id)
    )
    if (ok) {
      toast.add({
        title: 'Chain paused',
        description: 'The step it is on finishes, then it waits for you.',
        color: 'neutral',
        icon: 'i-lucide-pause'
      })
    }
  }

  async function resumeChain(chain: Chain): Promise<void> {
    await act(
      chainKey(chain),
      "Couldn't resume the chain",
      'It may have moved on. Check the Chains section and try again.',
      () => familiar.resumeChain(chain.id)
    )
  }

  /**
   * Hand a workstream to Familiar (CH1): the form picks the directive, filter,
   * cap per landing, with the order the chain will take. The palette opens
   * it with no workstream picked.
   */
  async function assignWorkstream(workstream?: string): Promise<void> {
    const blocked = familiar.assignBlock
    if (blocked) {
      notifyError({ title: `Can't assign a workstream to ${familiar.name}`, description: blocked })
      return
    }
    const ownership = await overlay
      .create(FamiliarAssignWorkstreamModal, {
        destroyOnClose: true,
        props: { workstream }
      })
      .open()
    if (!ownership || typeof ownership !== 'object') return
    toast.add({
      title: `${ownership.workstream} assigned to ${familiar.name}`,
      description: 'Its chain starts with the first ready card. Follow it under Runs → Chains.',
      color: 'success',
      icon: 'i-lucide-cat'
    })
  }

  /** Take a workstream back. A chain mid-step stops at its next step; its phase branch stays. */
  async function releaseWorkstream(ownership: WorkstreamOwnership): Promise<void> {
    const ok = await act(
      `ownership:${ownership.id}`,
      `Couldn't release ${ownership.workstream}`,
      'Refresh the Chains section and try again.',
      () => familiar.releaseWorkstream(ownership.id)
    )
    if (ok) {
      toast.add({
        title: `${ownership.workstream} released`,
        description: `${familiar.name} stops at the end of the step it is on. The phase branch keeps what merged.`,
        color: 'neutral',
        icon: 'i-lucide-hand'
      })
    }
  }

  async function runCatchUp(offer: CatchUpOffer): Promise<void> {
    const ok = await act(
      `catch-up:${offer.sourceId}`,
      `Couldn't run the ${offer.label} catch-up`,
      'Skip it; the next scheduled slot runs as usual.',
      () => familiar.runCatchUp(offer.sourceId)
    )
    if (ok) toast.add({ title: 'Catch-up started', description: offer.label, color: 'success' })
  }

  async function skipCatchUp(offer: CatchUpOffer): Promise<void> {
    await act(
      `catch-up:${offer.sourceId}`,
      `Couldn't skip the ${offer.label} catch-up`,
      'Refresh the inbox and try again.',
      () => familiar.skipCatchUp(offer.sourceId)
    )
  }

  async function discardRun(run: Run): Promise<void> {
    const confirmed = await overlay
      .create(FamiliarDiscardModal, {
        destroyOnClose: true,
        props: { branch: run.recovery?.branch, commits: run.recovery?.commits?.length ?? 0 }
      })
      .open()
    if (confirmed !== true) return
    const ok = await act(
      `run:${run.id}`,
      "Couldn't discard the run",
      'Wait for any Familiar run on this project to finish, then try again.',
      () => familiar.discardRun(run.id)
    )
    if (ok) toast.add({ title: 'Run discarded', color: 'neutral', icon: 'i-lucide-trash-2' })
  }

  /**
   * Tell Familiar… (S8): queue a supervisor turn on the prompt. Its steer card
   * says what it did, so success needs no toast. Null when it didn't go out.
   */
  async function tell(input: SuperviseInput): Promise<Run | null> {
    let run: Run | null = null
    const ok = await act('tell', `Couldn't tell ${familiar.name}`, tellRemedy(input), async () => {
      run = await familiar.supervise(input)
    })
    if (!ok || !run) return null
    const sent: Run = run
    // A paused access still hears you (S9), but what it starts stays held.
    const access = familiar.accesses.find((a) => a.id === sent.accessId)
    if (access?.status === 'paused') {
      toast.add({
        title: `"${access.name}" is paused`,
        description: `${familiar.name} acts on what you said, but no new run starts until you resume its project access.`,
        color: 'warning',
        icon: 'i-lucide-pause',
        actions: [
          { label: 'Resume', icon: 'i-lucide-play', onClick: () => void resumeAccess(access) }
        ]
      })
    }
    return sent
  }

  /**
   * Reply on a request card (SK4): its next turn picks the thread up. The card
   * shows the reply and then the answer, so success needs no toast.
   */
  async function replyToRequest(card: FamiliarCard, text: string): Promise<boolean> {
    return act(
      card.id,
      `Couldn't reply to ${familiar.name}`,
      familiar.running
        ? 'Wait for the answer to your last message, then reply again.'
        : 'Turn Familiar on in Settings, then reply again.',
      () => familiar.replyToRequest(card.id, text)
    )
  }

  /**
   * File a request under another directive (§4.4). The badge shows where it
   * went, so success needs no toast.
   */
  async function refileRequest(card: FamiliarCard, directiveId: string): Promise<boolean> {
    return act(
      card.id,
      "Couldn't re-file the request",
      'Pick a live directive under its project, or tell Familiar again.',
      () => familiar.refileRequest(card.id, directiveId)
    )
  }

  /**
   * Take a request to a new chat (SK4): the thread, its pins and the runs it
   * started are pinned to the chat as context, in its project when it has one.
   * The first message is yours.
   */
  async function continueRequestInChat(card: FamiliarFeedCard): Promise<void> {
    const { goalLabel } = labels
    const ok = await act(
      card.id,
      "Couldn't continue the request in chat",
      'Try again, or copy what you need from the card.',
      async () => {
        const chat = useChatStore()
        const runs = familiar.runs
          .filter((r) => r.requestId === card.id && !isSupervisorRun(r))
          .map((r) => `${goalLabel(r)}: ${r.state} (run ${r.id})`)
        const root = familiar.accesses.find((a) => a.id === card.accessId)?.projectRoot
        const ask = requestAskText(card).replace(/\s+/g, ' ').trim()
        const convId = await chat.createConversation(
          `Continue: ${ask.length > 60 ? `${ask.slice(0, 59)}…` : ask}`,
          root ? { cwd: root } : {}
        )
        useContextCardsStore().add(
          {
            id: `familiar-request-${card.id}`,
            type: 'pasted-text',
            title: `Your request to ${familiar.name}`,
            summary: `${card.updates.length} ${card.updates.length === 1 ? 'message' : 'messages'}`,
            content: requestTranscript(card, familiar.name, runs),
            source: { panelId: 'familiar', metadata: { cardId: card.id } },
            pinned: true,
            createdAt: Date.now()
          },
          convId
        )
        await useLayoutStore().openConversationPanel(convId)
      }
    )
    if (ok) {
      toast.add({
        title: 'Continued in chat',
        description: 'The request thread is pinned to the chat.',
        color: 'success',
        icon: 'i-lucide-messages-square'
      })
    }
  }

  /** What to do when a prompt is refused: main says why, this says what's next. */
  function tellRemedy(input: SuperviseInput): string {
    if (!familiar.running) return 'Turn Familiar on in Settings, then send it again.'
    if (!input.scope && !input.directiveId) {
      return 'Type @ to pin it to one run, directive or project, then send it again.'
    }
    return 'Remove the scope chip or pick another with @, then send it again.'
  }

  /**
   * Hand a stopped run to a new chat on its branch (Q6). Brands that can fork
   * get the run's own session; the rest start from its card, summary and diff,
   * pinned as context. Either way the first message is yours.
   */
  async function continueInChat(run: Run): Promise<void> {
    const pendingApprovals = familiar.inbox.flatMap((item) =>
      item.kind === 'approval' && item.approval.runId === run.id ? [item.approval.summary] : []
    )
    if (pendingApprovals.length) {
      const confirmed = await overlay
        .create(FamiliarContinueModal, {
          destroyOnClose: true,
          props: { name: familiar.name, approvals: pendingApprovals }
        })
        .open()
      if (confirmed !== true) return
    }
    let forked = false
    const ok = await act(
      `run:${run.id}`,
      "Couldn't continue the run in chat",
      'Wait for any Familiar run on this project to finish, then try again.',
      async () => {
        const conversationId = crypto.randomUUID()
        const plan = await familiar.continueInChat(run.id, conversationId)
        forked = await openContinuedChat(plan, conversationId)
      }
    )
    if (ok) {
      toast.add({
        title: 'Continued in chat',
        description: forked
          ? `The chat forks ${familiar.name}'s session, so it has the run's full context.`
          : "The run's card, summary and diff are pinned to the chat.",
        color: 'success',
        icon: 'i-lucide-messages-square'
      })
    }
  }

  /** Create and open the chat main bound the card to. Returns whether it forks. */
  async function openContinuedChat(plan: ContinueInChatPlan, convId: string): Promise<boolean> {
    const chat = useChatStore()
    const kanban = useKanbanStore()
    const agent = chat.agentForBrand(plan.brand, plan.agentId)
    const fork = agent && plan.fork ? plan.fork : null
    const card = kanban.cardByTaskId(plan.taskId)

    await chat.createConversation(card ? `Continue: ${card.title}` : `Continue ${plan.branch}`, {
      id: convId,
      cwd: plan.cwd,
      ...(agent && { agentId: agent.id }),
      ...(fork &&
        agent && {
          sessionIds: {
            [plan.brand]: fork.sessionId,
            [`${plan.brand}AgentId`]: agent.id,
            [forkMarkerKey(plan.brand)]: '1'
          }
        })
    })
    chat.bindChatWorktree(plan.worktreeId, plan.cwd, agent?.id ?? '', convId)
    useWorktreesStore().adoptForConversation(
      {
        id: plan.worktreeId,
        branch: plan.branch,
        path: plan.cwd,
        status: 'done',
        agentLabel: agent?.label ?? familiar.name,
        terminalId: `stream:${convId}`,
        createdAt: new Date().toISOString()
      },
      convId
    )

    if (!fork) {
      const cards = useContextCardsStore()
      if (card) cards.add(buildKanbanContextCard(card, kanban.columnTitle(card.status)), convId)
      for (const seed of seedCards(plan)) cards.add(seed, convId)
    }
    await useLayoutStore().openConversationPanel(convId)
    return !!fork
  }

  /** The run's outcome and diff as pinned context, for a chat that can't fork. */
  function seedCards(plan: ContinueInChatPlan): ContextCard[] {
    const { seed } = plan
    const now = Date.now()
    const list = (title: string, items: string[]): string =>
      items.length ? `\n\n${title}:\n${items.map((i) => `- ${i}`).join('\n')}` : ''
    const outcome =
      `${familiar.name}'s run on ${plan.branch} ended ${seed.state}.` +
      (seed.summary ? `\n\n${seed.summary}` : '') +
      (seed.stopReason ? `\n\nWhy it stopped: ${seed.stopReason}` : '') +
      list('Notes', seed.notes) +
      list('Commits on the branch', seed.commits) +
      list('Uncommitted files', seed.dirtyFiles) +
      list(
        'Approvals it was waiting on (now expired; do them yourself if still wanted)',
        seed.expiredApprovals
      )
    const cards: ContextCard[] = [
      {
        id: `familiar-run-${plan.branch}`,
        type: 'pasted-text',
        title: `${familiar.name}'s run`,
        summary: `${seed.state} · ${plan.branch}`,
        content: outcome,
        source: { panelId: 'familiar', metadata: { branch: plan.branch } },
        pinned: true,
        createdAt: now
      }
    ]
    if (seed.diff.trim()) {
      cards.push({
        id: `familiar-diff-${plan.branch}`,
        type: 'git-diff',
        title: `Diff of ${plan.branch}`,
        summary: seed.diffClipped ? 'Clipped; the rest is in Review changes' : 'Against its base',
        content: seed.diffClipped
          ? `${seed.diff}\n\n[Diff clipped. Run \`git diff\` against the branch base for the rest.]`
          : seed.diff,
        source: { panelId: 'familiar', metadata: { branch: plan.branch } },
        pinned: true,
        createdAt: now
      })
    }
    return cards
  }

  async function approveAccess(access: ProjectAccess): Promise<void> {
    const ok = await act(
      `access:${access.id}`,
      `Couldn't approve "${access.name}"`,
      'Fix the project access and approve it again.',
      () => familiar.approveAccess(access.id)
    )
    if (ok) {
      toast.add({ title: 'Project access approved', description: access.name, color: 'success' })
    }
  }

  async function pauseAccess(access: ProjectAccess): Promise<void> {
    await act(
      `access:${access.id}`,
      `Couldn't pause "${access.name}"`,
      'Refresh the Directives tab and try again.',
      () => familiar.pauseAccesses([access.id])
    )
  }

  async function resumeAccess(access: ProjectAccess): Promise<void> {
    await act(
      `access:${access.id}`,
      `Couldn't resume "${access.name}"`,
      "Pause the project's other access first, or approve this one again.",
      () => familiar.resumeAccesses([access.id])
    )
  }

  async function approveDirective(directive: Directive): Promise<void> {
    const ok = await act(
      `directive:${directive.id}`,
      `Couldn't approve "${directive.name}"`,
      'Edit the directive and approve it again.',
      () => familiar.approveDirective(directive.id)
    )
    if (ok)
      toast.add({ title: 'Directive approved', description: directive.name, color: 'success' })
  }

  async function setDefaultDirective(directive: Directive): Promise<void> {
    const ok = await act(
      `directive:${directive.id}`,
      `Couldn't make "${directive.name}" the default`,
      'Approve it first, then make it the default again.',
      () => familiar.setDefaultDirective(directive.id)
    )
    if (ok) {
      toast.add({
        title: 'Default directive changed',
        description: `Requests nothing else files go to ${directive.name}.`,
        color: 'success'
      })
    }
  }

  async function deleteDirective(directive: Directive): Promise<void> {
    const confirmed = await overlay
      .create(FamiliarDeleteDirectiveModal, {
        destroyOnClose: true,
        props: { name: directive.name }
      })
      .open()
    if (confirmed !== true) return
    const ok = await act(
      `directive:${directive.id}`,
      `Couldn't delete "${directive.name}"`,
      'Release its workstream or let its runs finish, then delete it again.',
      () => familiar.deleteDirective(directive.id)
    )
    if (ok) toast.add({ title: 'Directive deleted', description: directive.name, color: 'neutral' })
  }

  async function decideProposal(card: FamiliarCard, decision: 'approve' | 'reject'): Promise<void> {
    const approving = decision === 'approve'
    const ok = await act(
      card.id,
      approving ? "Couldn't apply the proposal" : "Couldn't reject the proposal",
      approving
        ? 'Nothing was changed. Reject it and ask Familiar again, or edit the directive yourself.'
        : 'Refresh the feed and try again.',
      () => familiar.decideProposal(card.id, decision)
    )
    if (ok) {
      toast.add({
        title: approving ? 'Proposal applied' : 'Proposal rejected',
        color: approving ? 'success' : 'neutral'
      })
    }
  }

  async function cancelScheduled(card: FamiliarCard): Promise<void> {
    const ok = await act(
      card.id,
      "Couldn't cancel the scheduled request",
      'It may have started already. Refresh the feed, and stop its run if it has.',
      () => familiar.cancelScheduled(card.id)
    )
    if (ok) toast.add({ title: 'Scheduled request cancelled', color: 'neutral' })
  }

  async function trustMcp(approval: Approval, server: string, level: McpTrustLevel): Promise<void> {
    const ok = await act(
      `approval:${approval.id}`,
      `Couldn't propose trusting ${server}`,
      'Nothing was changed. Add it under Trusted MCP servers in the project access instead.',
      () => familiar.trustMcp(approval.id, level)
    )
    if (ok) {
      toast.add({
        title: 'Trust proposed',
        description: `Approve the proposal in the feed to trust ${server}.`,
        color: 'neutral'
      })
    }
  }

  // ── The Schedules list (spec-familiar-p3 §4.3) ──────────────────────────────

  async function pauseSchedule(row: FamiliarSchedule): Promise<void> {
    const ok = await act(
      scheduleKey(row),
      `Couldn't pause ${row.label}`,
      'It keeps its schedule. Try again from the Schedules list.',
      () => familiar.pauseSchedule(row.sourceId)
    )
    if (ok) {
      toast.add({
        title: `Paused ${row.label}`,
        description: 'Its slots are skipped until you resume it.',
        color: 'neutral',
        icon: 'i-lucide-pause'
      })
    }
  }

  async function resumeSchedule(row: FamiliarSchedule): Promise<void> {
    const ok = await act(
      scheduleKey(row),
      `Couldn't resume ${row.label}`,
      'It stays paused. Try again from the Schedules list.',
      () => familiar.resumeSchedule(row.sourceId)
    )
    if (ok) toast.add({ title: `Resumed ${row.label}`, color: 'success', icon: 'i-lucide-play' })
  }

  async function runScheduleNow(row: FamiliarSchedule): Promise<void> {
    const ok = await act(
      scheduleKey(row),
      `Couldn't run ${row.label} now`,
      'Its next slot still fires as scheduled. Check its directive and project access are active.',
      () => familiar.runScheduleNow(row.sourceId)
    )
    if (ok) {
      toast.add({
        title: `Started ${row.label}`,
        description: 'Its request shows in the feed.',
        color: 'neutral',
        icon: 'i-lucide-circle-play'
      })
    }
  }

  async function deleteSchedule(row: FamiliarSchedule): Promise<void> {
    const ok = await act(
      scheduleKey(row),
      `Couldn't delete ${row.label}`,
      row.kind === 'deferred'
        ? 'It may have started already. Refresh the feed, and stop its run if it has.'
        : "Nothing was changed. Remove it in the directive's Schedule step instead.",
      () => familiar.deleteSchedule(row.sourceId)
    )
    if (ok) {
      toast.add({
        title:
          row.kind === 'deferred' ? 'Scheduled request cancelled' : 'Recurring request removed',
        color: 'neutral'
      })
    }
  }

  async function moveSchedule(row: FamiliarSchedule, at: number): Promise<boolean> {
    const requestId = row.owner.kind === 'directive' ? row.owner.requestId : undefined
    return act(
      scheduleKey(row),
      `Couldn't move ${row.label}`,
      'It keeps its old start. Pick a time within the next 60 days.',
      async () => {
        if (!requestId) throw new Error('Only a scheduled request can move.')
        await familiar.moveSchedule(requestId, at)
      }
    )
  }

  return {
    isBusy,
    pauseSchedule,
    resumeSchedule,
    runScheduleNow,
    deleteSchedule,
    moveSchedule,
    decideProposal,
    cancelScheduled,
    trustMcp,
    approve,
    deny,
    resumeRun,
    discardRun,
    tell,
    replyToRequest,
    refileRequest,
    continueInChat,
    continueRequestInChat,
    retryChainStep,
    skipChainStep,
    stopChain,
    pauseChain,
    resumeChain,
    assignWorkstream,
    releaseWorkstream,
    retryLanding,
    markLandedDone,
    runCatchUp,
    skipCatchUp,
    approveAccess,
    pauseAccess,
    resumeAccess,
    approveDirective,
    setDefaultDirective,
    deleteDirective
  }
}
