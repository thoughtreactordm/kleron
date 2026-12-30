// Kickoff flow: building agent commands, MCP injection, and card kickoff with worktree binding.
import { serializeError } from '@shared/diagnostics'
import { diagEvent } from '@renderer/diagnostics/install'
import { notifyError } from '@renderer/utils/notifyError'
import { useAppStore } from '../stores/app'
import { useChatStore } from '../stores/chat'
import { useSettingsStore } from '../stores/settings'
import { useTerminalStore } from '../stores/terminal'
import { useWorktreesStore } from '../stores/worktrees'
import { useKanbanStore } from '../stores/kanban'
import { useTaskBindingsStore } from '../stores/taskBindings'
import { useLayoutStore } from '../stores/layout'
import { useWorkspaceStore } from '../stores/workspace'
import type { AgentConfig, ChatMessage, EffortLevel } from '@renderer/types'
import { adapterOf, forkSessionFor, resumeSessionFor, usesStreamSession } from './useAgentConfig'
import { historyBeforeCurrentTurn } from '@renderer/utils/conversationHistory'
import { requestHandoffContext } from '@renderer/utils/handoff'
import type { ExecutionMode } from '@renderer/types/terminal'
import type { ResolvedTerminalShellId } from '@shared/terminalShell'
import { normalizeReasoningEffort } from '@shared/modelCapabilities'
import {
  TRIAGE_STATUS,
  type KanbanCard,
  type TaskWorktreeBinding,
  type Workstream
} from '@shared/kanban'
import { buildWorkstreamRefinementPrompt } from '@shared/kanbanRefinement'
import {
  effectiveTicketKey,
  formatCardPrMeta,
  resolveWorkspaceFolder,
  suggestCardBranchName
} from '@shared/kanbanGit'
import { hasNoCliTransport, isHttpAgenticBrand } from '@shared/adapters'
import { IsolationFailedError, type ChatPlacement } from '@shared/chatPlacement'

export type WikilinkResolver = (target: string) => string | null | Promise<string | null>

const noopWikilinkResolver: WikilinkResolver = () => null

let wikilinkResolver: WikilinkResolver = noopWikilinkResolver

export function setWikilinkResolver(resolver: WikilinkResolver): void {
  wikilinkResolver = resolver
}

const WIKILINK_RE = /\[\[([^\][\]]+)\]\]/g

const KICKOFF_TOTAL_EXPANSION_LIMIT = 32768

async function expandWikilinks(
  body: string,
  resolve: WikilinkResolver,
  totalLimit = Infinity
): Promise<string> {
  const targets = Array.from(new Set([...body.matchAll(WIKILINK_RE)].map((m) => m[1].trim())))
  if (targets.length === 0) return body

  const resolved = new Map<string, string>()
  let totalChars = 0
  for (const target of targets) {
    if (totalChars >= totalLimit) break
    const content = await resolve(target)
    if (content != null) {
      const remaining = totalLimit - totalChars
      const capped =
        content.length > remaining
          ? content.slice(0, remaining) + '\n\n[expansion limit reached]'
          : content
      resolved.set(target, capped)
      totalChars += capped.length
    }
  }
  if (resolved.size === 0) return body

  return body.replace(WIKILINK_RE, (full, raw: string) => {
    const content = resolved.get(raw.trim())
    return content == null
      ? full
      : `\n\n<referenced-doc name="${raw.trim()}">\n${content}\n</referenced-doc>\n\n`
  })
}

export interface KickoffPreambleContext {
  workstream?: Pick<Workstream, 'tag' | 'ticketKey'> | null
  branch?: string

  hasChecks?: boolean
}

function buildKickoffPreamble(
  card: Pick<KanbanCard, 'taskId' | 'title' | 'ticketKey' | 'branch' | 'repo' | 'workstream'>,
  ctx?: KickoffPreambleContext
): string {
  const ticketKey = effectiveTicketKey(card, ctx?.workstream)
  const branch = ctx?.branch?.trim() || card.branch?.trim() || undefined
  const prMeta = formatCardPrMeta(card, ctx?.workstream)

  const taskLines = [`<task id="${card.taskId}">`, `Title: ${card.title}`]
  if (ticketKey) taskLines.push(`Ticket: ${ticketKey}`)
  if (branch) taskLines.push(`Branch: ${branch}`)
  if (card.repo?.trim()) taskLines.push(`Repo: ${card.repo.trim()}`)
  taskLines.push('</task>')

  const gitLines: string[] = []
  if (branch || ticketKey) {
    gitLines.push('', '## Git & PR conventions')
    if (branch) gitLines.push(`- Working branch: \`${branch}\``)
    if (ticketKey) {
      gitLines.push(`- Ticket key: \`${ticketKey}\``)
      gitLines.push(`- Suggested PR title: \`${prMeta.title}\``)
      gitLines.push(`- Suggested PR footer: \`${prMeta.footer}\``)
    }
  }

  return [
    'You are picking up a kanban task in Kleron. Work it to completion in this isolated worktree.',
    '',
    ...taskLines,
    ...gitLines,
    '',
    '## Lifecycle & sign-off rules',
    '- This card is now **In Progress**. When you push your branch, call `kleron_task_in_review` to move it to **In Review** — do not mark it Done yourself.',
    ...(ctx?.hasChecks
      ? [
          '- Do not run project-wide lint, typecheck, or test suites at the end of your turn: Kleron runs `.kleron/checks.json` automatically when you call `kleron_task_in_review` and will return any failures to you to fix.'
        ]
      : []),
    '- If you get stuck or hit a blocker you cannot resolve, call `kleron_task_blocked` with a short reason.',
    '- **Done is gated**: only a human sign-off or a verified merge moves a card to Done. Never set a card to Done directly.',
    '- Surface follow-up work as triage cards (kind: `bug`, `suggestion`, or `human-verify`) rather than expanding this task’s scope.',
    '- `kleron_task_status`, `kleron_task_in_review`, and `kleron_task_blocked` act on THIS card — no taskId needed.'
  ].join('\n')
}

export async function assembleCardPayload(
  card: Pick<
    KanbanCard,
    'taskId' | 'title' | 'body' | 'ticketKey' | 'branch' | 'repo' | 'workstream'
  >,
  resolve: WikilinkResolver = wikilinkResolver,
  ctx?: KickoffPreambleContext
): Promise<string> {
  const body = await expandWikilinks(card.body ?? '', resolve, KICKOFF_TOTAL_EXPANSION_LIMIT)
  return [buildKickoffPreamble(card, ctx), `## Task details\n${body}`].join('\n\n').trimEnd()
}

export function initWikiKickoffResolver(): void {
  const settingsStore = useSettingsStore()
  setWikilinkResolver(async (target: string): Promise<string | null> => {
    if (!settingsStore.get('wiki.enabled')) return null
    try {
      const result = await window.api.wikiResolveLink(target)
      if (result.status === 'broken' || !result.target) return null
      const doc = await window.api.wikiRead(result.target.name)
      if (!doc) return null
      const limit = settingsStore.get('wiki.kickoffLinkExpansionLimit') as number
      if (!doc.body) return null
      if (doc.body.length > limit) {
        return doc.body.slice(0, limit) + '\n\n[truncated — doc exceeds expansion limit]'
      }
      return doc.body
    } catch (err) {
      diagEvent(
        'kickoff:wiki',
        'failed to expand a wikilink; leaving the link as-is',
        {
          target,
          error: serializeError(err)
        },
        'warn'
      )
      return null
    }
  })
}

export interface KickoffCardOptions {
  card: KanbanCard
  agent: AgentConfig
  effort?: EffortLevel | null
  mode?: ExecutionMode

  force?: boolean
}

export type KickoffCardResult =
  | { status: 'started'; conversationId: string; terminalId: string; worktreeId: string | null }
  | { status: 'orphan-confirm-needed'; existing: TaskWorktreeBinding }
  | { status: 'no-project' }
  | { status: 'error'; message: string }

export interface RefineWorkstreamOptions {
  workstream: Workstream
  agent?: AgentConfig | null
  effort?: EffortLevel | null
}

export type RefineWorkstreamResult =
  | { status: 'started'; conversationId: string; terminalId: string }
  | { status: 'no-project' }
  | { status: 'chat-unavailable' }
  | { status: 'no-agent' }
  | { status: 'error'; message: string }

interface KickoffOptions {
  agent: AgentConfig

  prompt?: string
  mode?: ExecutionMode

  remoteControl?: boolean

  effort?: EffortLevel | null

  fafo?: boolean

  userMsgId?: string
  /** A retry of `userMsgId`: a fresh session whose history ends before it. A failure throws. */
  retry?: boolean
}

const DEFAULT_HEADLESS_FLAGS =
  '-p --verbose --output-format stream-json --dangerously-skip-permissions'

function isPowerShellShell(shell: ResolvedTerminalShellId): boolean {
  return shell === 'powershell' || shell === 'pwsh'
}

function escapeForShell(text: string, shell: ResolvedTerminalShellId): string {
  if (isPowerShellShell(shell)) {
    return "'" + text.replace(/'/g, "''") + "'"
  }
  return "'" + text.replace(/'/g, "'\\''") + "'"
}

interface CommandParts {
  agent: string

  stdinData?: string
}

function buildCommandParts(
  agent: AgentConfig,
  prompt: string | undefined,
  mode: ExecutionMode,
  remoteControl?: boolean,
  resumeSessionId?: string,
  effort?: EffortLevel | null,
  mcpFlags?: string
): CommandParts | undefined {
  const baseFlags = agent.headlessFlags ?? DEFAULT_HEADLESS_FLAGS
  const modelFlag = agent.model ? ` --model '${agent.model}'` : ''
  const normalizedEffort =
    agent.capability && effort ? normalizeReasoningEffort(agent.capability, effort) : effort
  const effortFlag =
    normalizedEffort && agent.supportsEffort
      ? agent.brand === 'openai'
        ? ` -c 'model_reasoning_effort="${normalizedEffort}"'`
        : ` --effort ${normalizedEffort}`
      : ''

  const mcpPart = mcpFlags ? ` ${mcpFlags}` : ''

  const resumePart = resumeSessionId
    ? agent.brand === 'openai'
      ? ` resume ${resumeSessionId}`
      : ` --resume ${resumeSessionId}`
    : ''
  const flags =
    mode === 'auto' ? `${baseFlags}${modelFlag}${effortFlag}${mcpPart}${resumePart} ` : ''

  if (remoteControl && mode === 'confirm' && agent.supportsRemoteControl) {
    const sessionName = `Kleron · ${agent.label}`
    const rcFlag = `--remote-control ${escapeForShell(sessionName, agent.shell)}`
    const rcModelFlag = agent.model ? `--model '${agent.model}'` : ''
    const rcEffortFlag =
      normalizedEffort && agent.supportsEffort ? `--effort ${normalizedEffort}` : ''
    const rcParts = [agent.cliCommand, rcFlag, rcModelFlag, rcEffortFlag].filter(Boolean).join(' ')

    if (prompt) {
      const escaped = escapeForShell(prompt, agent.shell)
      return { agent: `${rcParts} ${escaped}` }
    }

    return { agent: rcParts }
  }

  if (prompt) {
    if (mode === 'auto') {
      // Codex always uses stdin (`-`) to avoid shell escaping. Other agents use it for non-resume
      // turns, whose history can contain markdown and code that breaks PowerShell.
      const useStdin = agent.brand === 'openai' || !resumeSessionId
      if (useStdin) {
        const stdinMarker = agent.brand === 'openai' ? ' -' : ''
        return {
          agent: `${agent.cliCommand} ${flags.trim()}${stdinMarker}`,
          stdinData: prompt
        }
      }
      const escaped = escapeForShell(prompt, agent.shell)
      return { agent: `${agent.cliCommand} ${flags}${escaped}` }
    }
    const escaped = escapeForShell(prompt, agent.shell)
    return { agent: `${agent.cliCommand} ${flags}${escaped}` }
  }

  return undefined
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message
  return typeof err === 'object' && err !== null && 'message' in err
    ? String((err as { message: unknown }).message)
    : String(err)
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useKickoff() {
  const appStore = useAppStore()
  const chatStore = useChatStore()
  const settingsStore = useSettingsStore()
  const terminalStore = useTerminalStore()
  const worktreesStore = useWorktreesStore()
  const kanbanStore = useKanbanStore()
  const taskBindingsStore = useTaskBindingsStore()
  const layoutStore = useLayoutStore()
  const workspaceStore = useWorkspaceStore()
  const toast = useToast()

  /**
   * A worktree could not be made. Never fall back to the user's checkout without them choosing it:
   * throw, unless the folder isn't a git repository, where there is nothing to isolate.
   */
  function acceptNoWorktree(err: unknown): void {
    const msg = errorText(err)
    if (!chatStore.fafoAllowed || !/not a git repository/i.test(msg)) {
      throw new IsolationFailedError(msg)
    }
    toast.add({
      title: 'Worktree creation failed',
      description: `${msg} — agent will run in project root.`,
      color: 'warning',
      icon: 'i-tabler-alert-triangle'
    })
  }

  /** Where a chat runs next, when that needs no new worktree. */
  function knownPlacement(conversationId: string, fafo: boolean): ChatPlacement | null {
    const at = Date.now()
    // The chat's own space's project: a hidden space's chat (a Hub dispatch, a queued send) isn't
    // the shown one's.
    const project = projectOf(conversationId)

    // Bug-diagnosis sessions already run inside their own isolated worktree or fork clone prepared
    // by DiagnosisWorkspaceService — never nest a second worktree.
    if (chatStore.summaryOf(conversationId)?.origin?.kind === 'bug-diagnosis') {
      return { cwd: chatStore.cwdFor(conversationId) ?? '', reason: 'prepared', at }
    }

    if (!project || chatStore.inHub(conversationId)) {
      return { cwd: chatStore.cwdFor(conversationId) ?? '', reason: 'no-project', at }
    }

    if (fafo && chatStore.fafoAllowed) {
      return { cwd: chatStore.cwdFor(conversationId) ?? project.path, reason: 'fafo', at }
    }

    const session = chatStore.getChatSessionFor(conversationId)
    if (session.worktreeId && session.worktreePath) {
      return {
        cwd: session.worktreePath,
        reason: 'worktree-bound',
        worktreeId: session.worktreeId,
        branch: worktreesStore.byId(session.worktreeId)?.branch,
        at
      }
    }

    // The binding is in memory only, but the worktree record persists with its conversation. After a
    // restart, pick the kept worktree back up rather than cutting a second one beside it.
    const kept = worktreesStore.byConversationId(conversationId)[0]
    return kept
      ? {
          cwd: kept.path,
          reason: 'worktree-restored',
          worktreeId: kept.id,
          branch: kept.branch,
          at
        }
      : null
  }

  function projectOf(conversationId: string): typeof appStore.currentProject {
    const home = chatStore.spaceOfConversation(conversationId)
    return (home && appStore.projectFor(home)) || appStore.currentProject
  }

  /** The folder a chat's next session runs in, and why. Makes its worktree when it needs one. */
  async function resolvePlacement(opts: {
    agent: AgentConfig
    conversationId: string
    terminalId: string
    fafo: boolean
  }): Promise<ChatPlacement> {
    const at = Date.now()
    const known = knownPlacement(opts.conversationId, opts.fafo)
    if (known?.reason === 'worktree-restored' && known.worktreeId) {
      chatStore.bindChatWorktree(known.worktreeId, known.cwd, opts.agent.id, opts.conversationId)
    }
    if (known) return known
    const cwd = chatStore.cwdFor(opts.conversationId) ?? projectOf(opts.conversationId)?.path ?? ''

    try {
      const wtInfo = await window.api.worktreeCreate({
        projectPath: cwd,
        agentLabel: opts.agent.label,
        terminalId: opts.terminalId
      })
      worktreesStore.add({
        id: wtInfo.id,
        branch: wtInfo.branch,
        path: wtInfo.path,
        status: 'running',
        agentLabel: opts.agent.label,
        terminalId: opts.terminalId,
        conversationId: opts.conversationId,
        createdAt: wtInfo.createdAt
      })
      chatStore.bindChatWorktree(wtInfo.id, wtInfo.path, opts.agent.id, opts.conversationId)
      return {
        cwd: wtInfo.path,
        reason: 'worktree-created',
        worktreeId: wtInfo.id,
        branch: wtInfo.branch,
        at
      }
    } catch (err: unknown) {
      acceptNoWorktree(err)
      return { cwd, reason: 'no-git', at }
    }
  }

  async function kickoff(opts: KickoffOptions): Promise<string | null> {
    const { agent, prompt, mode = 'auto', remoteControl, userMsgId, retry } = opts

    const effort = chatStore.boundedEffort(agent, opts.effort)
    const fafo = (opts.fafo ?? false) && chatStore.fafoAllowed

    const project = chatStore.inHub(chatStore.currentConversationId)
      ? null
      : appStore.currentProject

    const cwd = chatStore.cwdFor(chatStore.currentConversationId) ?? ''

    // `hasNoCliTransport` brands (Antigravity, Kiro) and HTTP brands (Ollama, OpenRouter) must never
    // fall through to the terminal spawn below, which would run a `cliCommand` that doesn't exist or
    // isn't an agent. They have no one-shot mode, so `mode` and the flag don't apply.
    if (
      hasNoCliTransport(agent.brand) ||
      isHttpAgenticBrand(agent.brand) ||
      (mode === 'auto' && agent.supportsStreamInput && settingsStore.get('chat.claudeStreamInput'))
    ) {
      const convTitle = prompt?.slice(0, 80) ?? 'Agent session'
      const convId = await chatStore.ensureConversation(convTitle)
      void layoutStore.showConversationPanel(convId)

      const isAlive = await window.api.claudeStreamIsAlive(convId)
      const terminalId = `stream:${convId}`

      if (!isAlive) {
        const session = chatStore.chatSession
        const resumeSessionId = agent.supportsResume
          ? resumeSessionFor(session, agent)?.sessionId
          : undefined
        const placement = await resolvePlacement({
          agent,
          conversationId: convId,
          terminalId,
          fafo
        })

        await window.api.claudeStreamStart({
          conversationId: convId,
          cwd: placement.cwd,
          fafo,
          placement: placement.reason,
          model: agent.model,
          effort: effort ?? undefined,
          resumeSessionId,
          forkSession: !!resumeSessionId && forkSessionFor(session, agent),
          brand: agent.brand,
          agentLabel: agent.label
        })

        chatStore.recordPlacement(convId, placement)

        // Capture the brand that started this stream, so its session id lands in the right `sessionIds`
        // slot even if the composer moves to another brand before the stream ends.
        session.agentId = agent.id
        session.brand = agent.brand

        chatStore.markPersistentStream(convId)
        chatStore.clearSessionEndState(convId)
      }

      if (prompt) {
        chatStore.startAgentMessage(
          terminalId,
          agent.label,
          agent.icon,
          agent.model ?? '',
          agent.brand
        )
        const sent = await window.api.claudeStreamSendUser(convId, prompt)
        if (sent) {
          chatStore.markTurnAccepted(convId, agent.brand ?? 'claude', userMsgId)
        }
        if (!sent) {
          chatStore.completeAgentMessage(terminalId, false, 'error')
          notifyError({
            title: 'Send failed',
            description:
              'Agent session rejected the message — it may still be processing the previous turn.'
          })
        }
      }

      return terminalId
    }

    // Capture git baseline BEFORE spawn so the review bridge can correctly attribute agent changes
    // vs pre-existing state.
    const [baselineSha, untrackedBaseline] = await Promise.all([
      window.api.gitHeadSha().catch(() => {
        return null
      }),
      window.api.gitDiffNames('HEAD').catch(() => {
        return [] as string[]
      })
    ])

    // Resume needs a captured session id, an agent that supports --resume, and a compatible
    // model (or adapter with `resumeAcrossModels: true`).
    const session = chatStore.chatSession
    const resumeInfo =
      mode === 'auto' && agent.supportsResume && !retry
        ? resumeSessionFor(session, agent)
        : undefined
    const canResumeChat = mode === 'auto' && !!resumeInfo

    // When resuming, the CLI carries its own conversation state, so don't re-inject context.
    // Otherwise reuse the main-process handoff builder (`chatBuildHandoffContext`) so there is
    // never a second divergent transcript formatter.
    let effectivePrompt = prompt
    const convId = chatStore.currentConversationId
    const handoffEnabled = settingsStore.get('chat.handoff.enabled') !== false
    if (prompt && !canResumeChat && convId && (handoffEnabled || retry)) {
      const msgs = chatStore.messages
      const cutIdx = userMsgId ? msgs.findIndex((m) => m.id === userMsgId) : -1
      const priorMessages = cutIdx >= 0 ? msgs.slice(0, cutIdx) : historyBeforeCurrentTurn(msgs)
      const hasPrior = priorMessages.some(
        (m) => (m.role === 'user' || m.role === 'agent') && !m.streaming && m.content.trim()
      )
      if (hasPrior) {
        const handoff = await requestHandoffContext({
          conversationId: convId,
          agent,
          excludeFromMessageId: userMsgId,
          required: retry
        })
        if (handoff?.prefix) {
          effectivePrompt = `${handoff.prefix}\n\n${prompt}`
        }
      }
    }

    // Kleron MCP bridge — ephemeral per-spawn attachment (auto-mode runs only). Best-effort: bridge
    // failures must never block the kickoff.
    let mcpEndpoint: Awaited<ReturnType<typeof window.api.kleronMcpIssueSession>> | null = null
    let mcpEnv: Record<string, string> | undefined
    let mcpFlags: string | undefined
    const adapter = adapterOf(agent)
    if (
      mode === 'auto' &&
      adapter &&
      adapter.mcpInjection.kind !== 'none' &&
      (settingsStore.get('agents.mcp.enabled') as boolean) &&
      chatStore.currentConversationId
    ) {
      try {
        mcpEndpoint = await window.api.kleronMcpIssueSession({
          conversationId: chatStore.currentConversationId,
          brand: adapter.brand,
          agentLabel: agent.label,
          transport: 'one-shot',

          wantsConfigFile: agent.brand === 'claude'
        })
        mcpFlags = adapter.mcpInjection
          .buildArgs(mcpEndpoint)
          .map((arg) => (arg.startsWith('-') ? arg : escapeForShell(arg, agent.shell)))
          .join(' ')
        mcpEnv = adapter.mcpInjection.buildEnv?.(mcpEndpoint)
      } catch (err) {
        diagEvent(
          'kickoff:mcp-injection',
          'Kleron MCP injection failed; continuing without the bridge',
          {
            brand: adapter.brand,
            conversationId: chatStore.currentConversationId ?? null,
            error: serializeError(err)
          },
          'error'
        )
        notifyError({
          title: "Kleron's tools aren't attached to this session",
          description:
            'The agent started without its Kleron tools, so it cannot read or update cards and docs. Restart the task to retry.',
          error: err
        })
        mcpEndpoint = null
        mcpFlags = undefined
        mcpEnv = undefined
      }
    }

    const parts = buildCommandParts(
      agent,
      effectivePrompt,
      mode,
      remoteControl,
      canResumeChat ? resumeInfo?.sessionId : undefined,
      effort,
      mcpFlags
    )

    // In auto mode the exit suffix forces the shell to terminate, because ConPTY on Windows
    // doesn't always propagate child exit to the PTY cleanly.
    let command: string | undefined
    if (parts) {
      const base = parts.agent
      if (mode === 'auto') {
        command = isPowerShellShell(agent.shell)
          ? `${base}; exit $LASTEXITCODE`
          : `${base}; exit $?`
      } else {
        command = base
      }
    }

    let worktreeId: string | undefined
    let worktreeCwd = cwd
    const reuseChatWorktree =
      !fafo && mode === 'auto' && !!session.worktreePath && !!session.worktreeId
    if (fafo) {
      worktreeCwd = cwd
    } else if (reuseChatWorktree) {
      worktreeId = session.worktreeId
      worktreeCwd = session.worktreePath as string
    } else if (mode === 'auto' && project) {
      try {
        const tempTabId = crypto.randomUUID()
        const wtInfo = await window.api.worktreeCreate({
          projectPath: cwd,
          agentLabel: agent.label,
          terminalId: tempTabId
        })
        worktreeId = wtInfo.id
        worktreeCwd = wtInfo.path
        worktreesStore.add({
          id: wtInfo.id,
          branch: wtInfo.branch,
          path: wtInfo.path,
          status: 'running',
          agentLabel: agent.label,
          terminalId: tempTabId,
          conversationId: chatStore.currentConversationId ?? undefined,
          createdAt: wtInfo.createdAt
        })

        chatStore.bindChatWorktree(wtInfo.id, wtInfo.path, agent.id)
      } catch (err: unknown) {
        try {
          acceptNoWorktree(err)
        } catch (refused) {
          if (retry) throw refused
          notifyError({ title: 'Worktree creation failed', error: refused })
          return null
        }
      }
    }

    const tabId = terminalStore.openTab({
      cwd: worktreeCwd,
      shell: agent.shell,
      agentId: agent.label,
      agentBrand: agent.brand,
      command,
      stdinData: parts?.stdinData,
      env: mcpEnv,
      baselineSha: baselineSha ?? undefined,
      untrackedBaseline,
      executionMode: mode,
      worktreeId,
      userMsgId
    })

    if (mcpEndpoint) {
      window.api.kleronMcpBindTerminal(mcpEndpoint.sessionToken, tabId).catch((error: unknown) => {
        diagEvent(
          'kickoff:mcp-injection',
          'linking the MCP session to the terminal failed',
          {
            tabId,
            conversationId: chatStore.currentConversationId ?? null,
            error: serializeError(error)
          },
          'error'
        )
        notifyError({
          title: "The agent's questions won't reach this chat",
          description:
            'Kleron could not link its tools to the new session. Restart the task to retry.',
          error
        })
      })
    }

    if (worktreeId) {
      const wt = worktreesStore.byId(worktreeId)
      if (wt) wt.terminalId = tabId
    }
    if (mode === 'confirm') {
      appStore.isTerminalPanelOpen = true
    }

    chatStore.startAgentMessage(tabId, agent.label, agent.icon, agent.model ?? '', agent.brand)
    if (convId) chatStore.markTurnAccepted(convId, agent.brand ?? 'claude', userMsgId)

    return tabId
  }

  async function createCardWorktree(
    agent: AgentConfig,
    conversationId: string,
    terminalId: string,
    opts?: { branchName?: string; folderPath?: string }
  ): Promise<{ worktreeId: string; path: string; branch: string } | null> {
    const project = appStore.currentProject
    if (!project) return null
    const targetPath = opts?.folderPath || project.path
    try {
      const wtInfo = await window.api.worktreeCreate({
        projectPath: targetPath,
        agentLabel: agent.label,
        terminalId,
        ...(opts?.branchName ? { branchName: opts.branchName } : {}),
        ...(opts?.folderPath ? { folderPath: opts.folderPath } : {})
      })
      worktreesStore.add({
        id: wtInfo.id,
        branch: wtInfo.branch,
        path: wtInfo.path,
        status: 'running',
        agentLabel: agent.label,
        terminalId,
        conversationId,
        createdAt: wtInfo.createdAt
      })
      chatStore.bindChatWorktree(wtInfo.id, wtInfo.path, agent.id)
      return { worktreeId: wtInfo.id, path: wtInfo.path, branch: wtInfo.branch }
    } catch (err: unknown) {
      notifyError({ title: 'Worktree creation failed', error: err })
      return null
    }
  }

  async function kickoffCard(opts: KickoffCardOptions): Promise<KickoffCardResult> {
    const { card, agent, mode = 'auto', force = false } = opts
    const effort = chatStore.boundedEffort(agent, opts.effort)

    const project = appStore.currentProject
    if (!project) {
      toast.add({
        title: 'No project open',
        description: 'Open a project folder first to run agents.',
        color: 'warning',
        icon: 'i-tabler-folder-open'
      })
      return { status: 'no-project' }
    }

    // Orphan guard — re-kicking a bound card would strand its current worktree.
    const existing = taskBindingsStore.bindingForTask(card.taskId)
    if (existing && !force) {
      return { status: 'orphan-confirm-needed', existing }
    }

    const workstream = kanbanStore.workstreamByTag(card.workstream)
    const suggestedBranch = card.branch?.trim() || suggestCardBranchName(card, workstream)
    const matchedFolder = resolveWorkspaceFolder(card.repo, workspaceStore.folders)
    const targetFolderPath = matchedFolder?.available !== false ? matchedFolder?.path : undefined

    // A card kickoff always starts a brand-new conversation (never reuses the focused one) so its
    // thread, worktree, and binding stay one-to-one.
    chatStore.startNewChat()
    const conversationId = await chatStore.ensureConversation(card.title)
    chatStore.setComposerAgent(conversationId, agent, { sticky: false })
    chatStore.setComposerEffort(conversationId, effort, { sticky: false })
    void layoutStore.showConversationPanel(conversationId)
    const terminalId = `stream:${conversationId}`

    const wt = await createCardWorktree(agent, conversationId, terminalId, {
      branchName: suggestedBranch,
      folderPath: targetFolderPath
    })
    if (!wt) return { status: 'error', message: 'Could not create worktree' }

    if (!card.branch?.trim() && wt.branch) {
      try {
        await kanbanStore.updateCard(card.taskId, { branch: wt.branch })
      } catch (err: unknown) {
        diagEvent(
          'kickoff:card',
          'auto-capturing the branch onto the card failed',
          {
            taskId: card.taskId,
            branch: wt.branch,
            error: serializeError(err)
          },
          'warn'
        )
      }
    }

    const checks = kanbanStore.snapshot?.checks
    const hasChecks = checks?.status === 'ok' && checks.checks.some((c) => c.on.includes('verify'))
    const payload = await assembleCardPayload(card, undefined, {
      workstream,
      branch: wt.branch,
      hasChecks
    })

    // hasNoCliTransport and HTTP brands must never fall through to the one-shot terminal branch
    // below — matches kickoff()'s own gate above.
    const useStream =
      hasNoCliTransport(agent.brand) ||
      isHttpAgenticBrand(agent.brand) ||
      (agent.supportsStreamInput && (settingsStore.get('chat.claudeStreamInput') as boolean))

    let spawnedTerminalId = terminalId
    try {
      if (useStream) {
        await window.api.claudeStreamStart({
          conversationId,
          cwd: wt.path,
          model: agent.model,
          effort: effort ?? undefined,
          brand: agent.brand,
          agentLabel: agent.label,
          placement: 'worktree-created'
        })
        const session = chatStore.getChatSessionFor(conversationId)
        session.agentId = agent.id
        session.brand = agent.brand
        chatStore.recordPlacement(conversationId, {
          cwd: wt.path,
          reason: 'worktree-created',
          worktreeId: wt.worktreeId,
          branch: wt.branch,
          at: Date.now()
        })
        chatStore.markPersistentStream(conversationId)
        chatStore.clearSessionEndState(conversationId)

        const userMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'user',
          content: payload,
          displayContent: `Kickoff: ${card.title}`,
          timestamp: new Date().toISOString()
        }
        chatStore.addMessage(userMsg)
        const persisted = await chatStore
          .persistMessage(conversationId, userMsg)
          .catch((err: unknown) => {
            chatStore.reportPersistFailure('saving kickoff message')(err)
            return false
          })
        if (persisted === false) {
          return { status: 'error', message: 'Kickoff message could not be saved' }
        }

        chatStore.startAgentMessage(
          terminalId,
          agent.label,
          agent.icon,
          agent.model ?? '',
          agent.brand
        )
        const sent = await window.api.claudeStreamSendUser(conversationId, payload)
        if (!sent) {
          chatStore.completeAgentMessage(terminalId, false, 'error')
          return { status: 'error', message: 'Agent session rejected the kickoff message' }
        }
      } else {
        const tid = await kickoff({
          agent,
          prompt: payload,
          mode,
          effort
        })
        if (!tid) return { status: 'error', message: 'Agent failed to start' }
        spawnedTerminalId = tid
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      notifyError({ title: 'Kickoff failed', error: err })
      return { status: 'error', message }
    }

    try {
      if (wt.worktreeId === null) {
        await taskBindingsStore.assignToChat(card.taskId, conversationId)
      } else {
        await taskBindingsStore.bind({
          taskId: card.taskId,
          worktreeId: wt.worktreeId,
          conversationId
        })
      }
    } catch (err: unknown) {
      diagEvent(
        'kickoff:card',
        'binding the card to its worktree failed after kickoff started',
        {
          taskId: card.taskId,
          conversationId,
          error: serializeError(err)
        },
        'warn'
      )
      notifyError({
        title: 'Kickoff started, but the card was not linked',
        description:
          'The card is not bound to its worktree, so merge automation will not move it. Rebind it from the card.',
        error: err
      })
    }

    if (settingsStore.get('kanban.moveToInProgressOnKickoff') && card.status !== 'in-progress') {
      try {
        await kanbanStore.moveCard(card.taskId, 'in-progress')
      } catch (err: unknown) {
        diagEvent(
          'kickoff:card',
          'moving the card to in-progress failed after kickoff started',
          {
            taskId: card.taskId,
            error: serializeError(err)
          },
          'warn'
        )
      }
    }

    return {
      status: 'started',
      conversationId,
      terminalId: spawnedTerminalId,
      worktreeId: wt.worktreeId
    }
  }

  async function refineWorkstreamInChat(
    opts: RefineWorkstreamOptions
  ): Promise<RefineWorkstreamResult> {
    const { workstream } = opts
    const project = appStore.currentProject
    if (!project) {
      toast.add({
        title: 'No project open',
        description: 'Open a project folder first to refine a workstream in chat.',
        color: 'warning',
        icon: 'i-tabler-folder-open'
      })
      return { status: 'no-project' }
    }

    if (!layoutStore.isPanelAvailable('chat')) {
      toast.add({
        title: 'Chat is unavailable',
        description: 'Chat is not available in the current workspace configuration.',
        color: 'warning',
        icon: 'i-tabler-message-2-off'
      })
      return { status: 'chat-unavailable' }
    }

    const agent = opts.agent ?? chatStore.selectedAgent
    if (!agent) {
      toast.add({
        title: 'No agent configured',
        description: 'Configure or select an agent in Settings to refine workstreams in chat.',
        color: 'warning',
        icon: 'i-tabler-robot',
        actions: [
          {
            label: 'Open settings',
            onClick: () => layoutStore.ensurePanel('settings')
          }
        ]
      })
      return { status: 'no-agent' }
    }

    const effort = chatStore.boundedEffort(
      agent,
      opts.effort ?? chatStore.effectiveEffortFor(chatStore.currentConversationId)
    )

    let ticket = kanbanStore.ticketSnapshotFor(workstream.tag)?.current ?? null
    if (!ticket && workstream.ticket && workstream.ticket.provider !== 'link') {
      const loaded = await kanbanStore.loadTicketSnapshot(workstream.tag).catch(() => null)
      ticket = loaded?.current ?? null
    }

    const cards = kanbanStore.allCards.filter(
      (c) => c.workstream === workstream.tag && c.status !== TRIAGE_STATUS
    )
    const repos = workspaceStore.isMultiRoot ? workspaceStore.folders.map((f) => f.name) : undefined

    const prompt = buildWorkstreamRefinementPrompt({
      workstream,
      ticket,
      cards,
      repos
    })

    const title = `Refine ${workstream.tag}: ${workstream.name}`
    chatStore.startNewChat()
    const conversationId = await chatStore.ensureConversation(title)
    chatStore.setComposerAgent(conversationId, agent, { sticky: false })
    chatStore.setComposerEffort(conversationId, effort, { sticky: false })
    void layoutStore.showConversationPanel(conversationId)

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: prompt,
      displayContent: title,
      timestamp: new Date().toISOString()
    }
    chatStore.addMessage(userMsg)
    const persisted = await chatStore
      .persistMessage(conversationId, userMsg)
      .catch((err: unknown) => {
        chatStore.reportPersistFailure('saving refinement message')(err)
        return false
      })
    if (persisted === false) {
      return { status: 'error', message: 'Refinement message could not be saved' }
    }

    try {
      if (usesStreamSession(agent, settingsStore)) {
        const terminalId = `stream:${conversationId}`
        const fafo = chatStore.fafoFor(conversationId)
        const placement = await resolvePlacement({ agent, conversationId, terminalId, fafo })
        await window.api.claudeStreamStart({
          conversationId,
          cwd: placement.cwd,
          model: agent.model,
          effort: effort ?? undefined,
          brand: agent.brand,
          agentLabel: agent.label,
          fafo,
          placement: placement.reason
        })
        chatStore.recordPlacement(conversationId, placement)
        const session = chatStore.getChatSessionFor(conversationId)
        session.agentId = agent.id
        session.brand = agent.brand
        chatStore.markPersistentStream(conversationId)
        chatStore.clearSessionEndState(conversationId)

        chatStore.startAgentMessage(
          terminalId,
          agent.label,
          agent.icon,
          agent.model ?? '',
          agent.brand
        )
        const sent = await window.api.claudeStreamSendUser(conversationId, prompt)
        if (!sent) {
          chatStore.completeAgentMessage(terminalId, false, 'error')
          notifyError({
            title: 'Could not start refinement chat',
            description: 'Agent session rejected the initial refinement prompt.'
          })
          return { status: 'error', message: 'Agent session rejected the refinement prompt' }
        }
        return { status: 'started', conversationId, terminalId }
      }

      const tid = await kickoff({
        agent,
        prompt,
        effort,
        fafo: chatStore.fafoFor(conversationId),
        userMsgId: userMsg.id
      })
      if (!tid) return { status: 'error', message: 'Agent failed to start' }
      return { status: 'started', conversationId, terminalId: tid }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      notifyError({ title: 'Could not start refinement chat', error: err })
      return { status: 'error', message }
    }
  }

  return { kickoff, kickoffCard, refineWorkstreamInChat, resolvePlacement, knownPlacement }
}
