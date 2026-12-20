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
import {
  agentContentForHistory,
  historyBeforeCurrentTurn
} from '@renderer/utils/conversationHistory'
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
import { hasNoCliTransport } from '@shared/adapters'

// ───────────────────────────────────────────────────────────────────────────
// Card kickoff payload assembly (D3)
// ───────────────────────────────────────────────────────────────────────────
// Turning a kanban card into agent work means handing the agent more than the
// card body: a preamble that teaches it the board lifecycle (what to do on push,
// when to mark blocked, how Done is gated, how to file follow-ups) plus the card
// body with any `[[wikilinks]]` expanded inline.
//
// Wikilink expansion is the integration seam for A3: it ships here as a no-op
// resolver (links pass through untouched) and A3 swaps in the real one via
// `setWikilinkResolver`. Kept as a single injected function with a clean
// signature so the swap is a one-liner.

/**
 * Resolve a `[[target]]` wikilink to inline markdown, or null to leave the link
 * as-is. May be async (the real resolver reads files / the wiki index).
 */
export type WikilinkResolver = (target: string) => string | null | Promise<string | null>

/** Default resolver — expands nothing. A3 replaces it with the real wiki lookup. */
const noopWikilinkResolver: WikilinkResolver = () => null

let wikilinkResolver: WikilinkResolver = noopWikilinkResolver

/** Inject the wikilink resolver (A3 integration point). */
export function setWikilinkResolver(resolver: WikilinkResolver): void {
  wikilinkResolver = resolver
}

const WIKILINK_RE = /\[\[([^\][\]]+)\]\]/g

/** Hard cap on total inlined wiki content per kickoff payload (~32k). */
const KICKOFF_TOTAL_EXPANSION_LIMIT = 32768

/**
 * Expand `[[target]]` references using `resolve`; unresolved links pass through.
 * `totalLimit` caps accumulated resolved content (chars) across all links.
 */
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

/** Extra context passed to the card kickoff preamble (workstream ticket key, resolved branch, and checks). */
export interface KickoffPreambleContext {
  workstream?: Pick<Workstream, 'tag' | 'ticketKey'> | null
  branch?: string
  /** Whether the project has `.kleron/checks.json` verify checks (SH2). */
  hasChecks?: boolean
}

/** The lifecycle preamble prepended to every card kickoff payload. */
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

/**
 * Assemble the full kickoff payload for a card: lifecycle preamble + the card
 * body with wikilinks expanded. Pure and resolver-injectable so it can be unit
 * tested with the no-op stub (preamble + body, no expansion).
 */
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

/**
 * Wire up the real wikilink resolver (A3). Call once from App.vue after
 * `settingsStore.hydrate()`. The resolver reads from `window.api.wiki*` IPC
 * and applies the per-doc cap from `wiki.kickoffLinkExpansionLimit`.
 */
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
      console.warn('[kickoff:wiki] failed to expand wikilink', { target, err })
      return null
    }
  })
}

/** Options for {@link useKickoff().kickoffCard}. */
export interface KickoffCardOptions {
  card: KanbanCard
  agent: AgentConfig
  effort?: EffortLevel | null
  mode?: ExecutionMode
  /** Bypass the orphan warning when re-kicking an already-bound card. */
  force?: boolean
}

/** Outcome of a card kickoff — the popover drives UI off the discriminant. */
export type KickoffCardResult =
  | { status: 'started'; conversationId: string; terminalId: string; worktreeId: string | null }
  | { status: 'orphan-confirm-needed'; existing: TaskWorktreeBinding }
  | { status: 'no-project' }
  | { status: 'error'; message: string }

/** Options for {@link useKickoff().refineWorkstreamInChat}. */
export interface RefineWorkstreamOptions {
  workstream: Workstream
  agent?: AgentConfig | null
  effort?: EffortLevel | null
}

/** Outcome of starting an interactive workstream refinement conversation (V16). */
export type RefineWorkstreamResult =
  | { status: 'started'; conversationId: string; terminalId: string }
  | { status: 'no-project' }
  | { status: 'chat-unavailable' }
  | { status: 'no-agent' }
  | { status: 'error'; message: string }

/**
 * Build a multi-turn prompt from conversation history.
 * If there's prior conversation context, wraps it in XML tags
 * so the agent can see the full thread.
 */
/**
 * `priorMessages` must contain ONLY genuine prior turns — the current user
 * message is appended separately as `currentPrompt`. Callers pass
 * `historyBeforeCurrentTurn(...)` so a fresh/cleared conversation (no prior
 * turns) sends the bare prompt instead of framing its own first message as a
 * resumed session.
 */
function buildMultiTurnPrompt(currentPrompt: string, priorMessages: ChatMessage[]): string {
  // Filter to user and agent messages with content (skip system messages)
  const history = priorMessages.filter(
    (m) => (m.role === 'user' || m.role === 'agent') && m.content.trim()
  )

  // No prior history — just send the current prompt bare.
  if (history.length === 0) return currentPrompt

  const turns = history
    .map((m) => {
      if (m.role === 'user') return `<user>\n${m.content}\n</user>`
      return `<assistant>\n${agentContentForHistory(m.content)}\n</assistant>`
    })
    .join('\n')

  return (
    `<conversation_history>\n${turns}\n</conversation_history>\n\n` +
    `The above is earlier conversation history. Continue the conversation naturally, ` +
    `taking it into account.\n\n${currentPrompt}`
  )
}

interface KickoffOptions {
  agent: AgentConfig
  /** Free-form prompt forwarded to the CLI. */
  prompt?: string
  mode?: ExecutionMode
  /** When true, starts the session with --remote-control so it can be steered from the Claude app. Only valid in confirm mode with agents that support it. */
  remoteControl?: boolean
  /** Reasoning effort level — only applied when agent.supportsEffort is true. */
  effort?: EffortLevel | null
  /**
   * FAFO mode — when true, skip worktree creation and run the agent directly
   * in the project root on the current branch. No isolation, no session binding.
   */
  fafo?: boolean
  /** ID of the chat user message that triggered this kickoff — stored on the tab for diff card scoping. */
  userMsgId?: string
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
  /** The agent command with flags and prompt (if any) */
  agent: string
  /** Prompt data to write to the process's stdin (avoids shell escaping issues) */
  stdinData?: string
}

/** Build the full command parts for a one-shot chat turn. */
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
  // Kleron MCP bridge flags (auto mode only) — pre-escaped by the caller.
  const mcpPart = mcpFlags ? ` ${mcpFlags}` : ''
  // Codex uses positional `resume <id>` after exec; Claude uses `--resume <id>` flag
  const resumePart = resumeSessionId
    ? agent.brand === 'openai'
      ? ` resume ${resumeSessionId}`
      : ` --resume ${resumeSessionId}`
    : ''
  const flags =
    mode === 'auto' ? `${baseFlags}${modelFlag}${effortFlag}${mcpPart}${resumePart} ` : ''

  // Remote control: build --remote-control command (confirm mode only)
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

    // No prompt — open a bare remote-control session
    return { agent: rcParts }
  }

  if (prompt) {
    if (mode === 'auto') {
      // Codex always uses stdin (with `-` marker) to avoid shell escaping issues.
      // Other agents use stdin for non-resume turns (multi-turn history can contain
      // markdown and code that breaks PowerShell); resume turns use inline prompt
      // since the bare new message is short and safe.
      const useStdin = agent.brand === 'openai' || !resumeSessionId
      if (useStdin) {
        // Codex requires `-` as prompt arg to indicate stdin reading.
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

/**
 * Why a send stopped when isolation is required (FAFO disallowed) but no
 * worktree could be made. Never silently fall back to the project root.
 */
function isolationFailedMessage(reason: string): string {
  return `${reason}. This chat must run in an isolated worktree, so it wasn't sent. Fix the repository (it needs git), then retry.`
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
   * Resolve the working directory for a stream-session turn, creating and
   * binding a worktree when isolation is on. Shared by the chat send handler
   * (`streamSessionKickoff` in Chat.vue) and mirrors the one-shot worktree
   * logic below.
   *
   * - `fafo` → run in the project root on the live branch (no worktree, and
   *   chatSession is left untouched so toggling FAFO off next turn reuses or
   *   creates cleanly).
   * - already bound → reuse the conversation's worktree.
   * - otherwise → create a fresh worktree, register it in the store (tagged
   *   with `conversationId`), and bind it to the chat thread so later turns
   *   reuse it.
   *
   * A worktree-creation failure falls back to the project root with a warning
   * toast only while FAFO is allowed. When it's disallowed (WS24-12) it throws,
   * so the send fails with a Retry instead of silently running unisolated.
   */
  async function resolveStreamCwd(opts: {
    agent: AgentConfig
    conversationId: string
    terminalId: string
    fafo: boolean
  }): Promise<string> {
    // The chat's own space's project: a hidden space's chat (a Hub dispatch,
    // a queued send) isn't the shown one's.
    const home = chatStore.spaceOfConversation(opts.conversationId)
    const project = (home && appStore.projectFor(home)) || appStore.currentProject
    // Bug-diagnosis sessions already run inside their own isolated worktree or
    // fork clone prepared by DiagnosisWorkspaceService — never nest a second worktree.
    if (chatStore.summaryOf(opts.conversationId)?.origin?.kind === 'bug-diagnosis') {
      return chatStore.cwdFor(opts.conversationId) ?? ''
    }

    // No project, or a Hub chat (spec-hub): no worktree, and only a cwd the user
    // picked, else main's '' → home.
    if (!project || chatStore.inHub(opts.conversationId)) {
      return chatStore.cwdFor(opts.conversationId) ?? ''
    }
    // The conversation's pinned working directory (WS19-14) — stable under a
    // Picker switch — is the base cwd and the repo any isolation worktree is cut
    // from. Falls back to the project root for legacy/unpinned conversations.
    const cwd = chatStore.cwdFor(opts.conversationId) ?? project.path

    if (opts.fafo && chatStore.fafoAllowed) return cwd

    const session = chatStore.getChatSessionFor(opts.conversationId)
    if (session.worktreeId && session.worktreePath) return session.worktreePath

    // The session binding is in-memory only, but the worktree record persists
    // with its conversation. After a restart, pick the kept worktree back up
    // rather than cutting a second one beside it (WS24-13 Keep for later).
    const kept = worktreesStore.byConversationId(opts.conversationId)[0]
    if (kept) {
      chatStore.bindChatWorktree(kept.id, kept.path, opts.agent.id, opts.conversationId)
      return kept.path
    }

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
      return wtInfo.path
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
            ? String((err as { message: unknown }).message)
            : String(err)
      if (!chatStore.fafoAllowed) throw new Error(isolationFailedMessage(msg))
      toast.add({
        title: 'Worktree creation failed',
        description: `${msg} — agent will run in project root.`,
        color: 'warning',
        icon: 'i-tabler-alert-triangle'
      })
      return cwd
    }
  }

  async function kickoff(opts: KickoffOptions): Promise<string | null> {
    const { agent, prompt, mode = 'auto', remoteControl, userMsgId } = opts
    // Chat bounds (WS24-9): clamp to the effort ceiling, and never skip the
    // worktree when FAFO is disallowed.
    const effort = chatStore.boundedEffort(agent, opts.effort)
    const fafo = (opts.fafo ?? false) && chatStore.fafoAllowed

    // Chat can run project-less: with no project open, or from the Hub chat even
    // with one open (spec-hub). It falls back to the home directory with no
    // worktree (see cwd handling below).
    const project = chatStore.inHub(chatStore.currentConversationId)
      ? null
      : appStore.currentProject

    // The conversation's pinned working directory (WS19-14): a persisted pin for
    // an existing conversation, else the active-repo default for a fresh draft
    // (ensureConversation pins it identically below). Stable under a Picker
    // switch. Empty when project-less (the Hub chat) — main resolves '' to home.
    const cwd = chatStore.cwdFor(chatStore.currentConversationId) ?? ''

    // ── Stream-session branch (C1, builds on B6) ────────────────────
    // When the agent supports stream-input and the feature flag is on,
    // route through the persistent stream-json transport instead of a
    // one-shot terminal process.
    //
    // `hasNoCliTransport` brands (Antigravity, Kiro: drive an ACP session
    // directly via AgentSessionService) must never fall through to the
    // terminal-spawn path below, which would shell out a nonexistent
    // `cliCommand`. Unconditional on `mode`/the stream-input flag, unlike
    // Claude's branch: there is no one-shot mode for these brands to fall
    // back to.
    if (
      hasNoCliTransport(agent.brand) ||
      (mode === 'auto' && agent.supportsStreamInput && settingsStore.get('chat.claudeStreamInput'))
    ) {
      const convTitle = prompt?.slice(0, 80) ?? 'Agent session'
      const convId = await chatStore.ensureConversation(convTitle)
      void layoutStore.showConversationPanel(convId)

      const isAlive = await window.api.claudeStreamIsAlive(convId)
      const terminalId = `stream:${convId}`

      if (!isAlive) {
        // ── Resolve working directory ──────────────────────────────
        let streamCwd = cwd

        if (!fafo) {
          const sess = chatStore.chatSession
          if (sess.worktreePath) {
            streamCwd = sess.worktreePath
          }
        }

        const session = chatStore.chatSession
        const resumeSessionId = agent.supportsResume ? resumeSessionFor(session, agent) : undefined

        await window.api.claudeStreamStart({
          conversationId: convId,
          cwd: streamCwd,
          model: agent.model,
          effort: effort ?? undefined,
          resumeSessionId,
          forkSession: !!resumeSessionId && forkSessionFor(session, agent),
          brand: agent.brand,
          agentLabel: agent.label
        })

        // Capture which brand/agent actually started this stream — unconditionally,
        // not only when bindChatWorktree fires (worktree-creation paths only) — so
        // setClaudeSessionId attributes this turn's session id to the right
        // sessionIds slot even if the composer moves to a different brand before
        // the stream finishes. See the ChatSession.brand doc in chat.ts.
        session.agentId = agent.id
        session.brand = agent.brand

        chatStore.markPersistentStream(convId)
        chatStore.clearSessionEndState(convId)
      }

      if (prompt) {
        chatStore.startAgentMessage(terminalId, agent.label, agent.icon, agent.model ?? '')
        const sent = await window.api.claudeStreamSendUser(convId, prompt)
        if (!sent) {
          // A rejected send leaves the optimistic bubble with nothing to close
          // it except the previous turn's turn:end ("no text output").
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

    // Capture git baseline BEFORE spawn so the review bridge can correctly
    // attribute agent changes vs pre-existing state.
    const [baselineSha, untrackedBaseline] = await Promise.all([
      window.api.gitHeadSha().catch(() => {
        // Expected in non-git folders or repos with an unborn HEAD.
        return null
      }),
      window.api.gitDiffNames('HEAD').catch(() => {
        // Expected in non-git folders or repos with an unborn HEAD.
        return [] as string[]
      })
    ])

    // Decide whether this chat turn can resume the prior CLI session.
    // Resume requires: a previously captured session id, an agent
    // that supports --resume, and the same agent.id as the session was opened
    // with (different model => different session).
    const session = chatStore.chatSession
    const canResumeChat =
      mode === 'auto' &&
      !!agent.supportsResume &&
      !!session.claudeSessionId &&
      session.agentId === agent.id

    // When resuming, the CLI carries its own conversation state, so don't
    // re-inject the XML history blob — just send the bare new user turn.
    const effectivePrompt =
      prompt && !canResumeChat
        ? buildMultiTurnPrompt(prompt, historyBeforeCurrentTurn(chatStore.messages))
        : prompt

    // Kleron MCP bridge — ephemeral per-spawn attachment (auto-mode runs only).
    // Best-effort: bridge failures must never block the kickoff.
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
          // Main writes a temp config file for every Claude session anyway
          // (WS38-4); shell-quoted one-shot spawns depend on it, so ask.
          wantsConfigFile: agent.brand === 'claude'
        })
        mcpFlags = adapter.mcpInjection
          .buildArgs(mcpEndpoint)
          .map((arg) => (arg.startsWith('-') ? arg : escapeForShell(arg, agent.shell)))
          .join(' ')
        mcpEnv = adapter.mcpInjection.buildEnv?.(mcpEndpoint)
      } catch (err) {
        console.error('[kickoff] Kleron MCP injection failed — continuing without bridge:', err)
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
      canResumeChat ? session.claudeSessionId : undefined,
      effort,
      mcpFlags
    )

    // Assemble the final shell command. In auto mode the exit suffix forces the shell to terminate — ConPTY on Windows doesn't
    // always propagate child exit to the PTY cleanly.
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

    // Create worktree for agent run (auto mode only).
    //
    // Chat threads bind to a single worktree on the first turn and reuse it for
    // every subsequent turn so the agent can see and test code it produced
    // earlier in the conversation.
    let worktreeId: string | undefined
    let worktreeCwd = cwd
    const reuseChatWorktree =
      !fafo && mode === 'auto' && !!session.worktreePath && !!session.worktreeId
    if (fafo) {
      // Run directly in the project root on the live branch. No worktree, and
      // do not touch chatSession — if the user toggles FAFO off next turn, we
      // want the kickoff path to either reuse a previously-bound worktree or
      // create a fresh one, not pick up state from this run.
      worktreeCwd = cwd
    } else if (reuseChatWorktree) {
      worktreeId = session.worktreeId
      worktreeCwd = session.worktreePath as string
    } else if (mode === 'auto' && project) {
      try {
        // Generate a temporary ID for the terminal (openTab will assign the real ID)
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
        // Bind this worktree to the chat thread so the next turn reuses it.
        chatStore.bindChatWorktree(wtInfo.id, wtInfo.path, agent.id)
      } catch (err: unknown) {
        // Worktree creation failed — fall back to running in project root.
        // IPC-serialized errors may not be Error instances — extract message defensively.
        const msg =
          err instanceof Error
            ? err.message
            : typeof err === 'object' && err !== null && 'message' in err
              ? String((err as { message: unknown }).message)
              : String(err)
        if (!chatStore.fafoAllowed) {
          notifyError({
            title: 'Worktree creation failed',
            description: isolationFailedMessage(msg)
          })
          return null
        }
        toast.add({
          title: 'Worktree creation failed',
          description: `${msg} — agent will run in project root.`,
          color: 'warning',
          icon: 'i-tabler-alert-triangle'
        })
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

    // Late-bind the MCP session to the spawned terminal so synthetic events
    // (questions, task updates) route to this conversation's chat.
    if (mcpEndpoint) {
      window.api.kleronMcpBindTerminal(mcpEndpoint.sessionToken, tabId).catch((error: unknown) => {
        notifyError({
          title: "The agent's questions won't reach this chat",
          description:
            'Kleron could not link its tools to the new session. Restart the task to retry.',
          error
        })
      })
    }

    // Update the worktree's terminalId to match the actual tab ID
    if (worktreeId) {
      const wt = worktreesStore.byId(worktreeId)
      if (wt) wt.terminalId = tabId
    }
    if (mode === 'confirm') {
      appStore.isTerminalPanelOpen = true
    }

    chatStore.startAgentMessage(tabId, agent.label, agent.icon, agent.model ?? '')

    return tabId
  }

  /**
   * Create a fresh isolated worktree, register it, and bind it to the chat
   * thread. Returns the worktree path, or null on failure (after a warning toast).
   * Unlike chat/spec kickoffs a card always gets its own worktree — isolation is
   * what makes the later Merge → Done automation safe.
   */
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

  /**
   * Turn a kanban card into running agent work: assemble the lifecycle payload,
   * open a fresh conversation in its own worktree, route the agent stream, bind
   * the card to the worktree (D1), and move the card to In Progress.
   *
   * Re-kicking an already-bound card returns `orphan-confirm-needed` so the caller
   * can warn (the old worktree would be orphaned); pass `force: true` to proceed.
   */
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

    // A card kickoff always starts a brand-new conversation (never reuses the
    // focused one) so its thread, worktree, and binding stay one-to-one.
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

    // Auto-capture the created branch back onto the card when unset (V10).
    if (!card.branch?.trim() && wt.branch) {
      try {
        await kanbanStore.updateCard(card.taskId, { branch: wt.branch })
      } catch (err: unknown) {
        console.warn('[kickoff-card] auto-capture branch failed:', err)
      }
    }

    const checks = kanbanStore.snapshot?.checks
    const hasChecks = checks?.status === 'ok' && checks.checks.some((c) => c.on.includes('verify'))
    const payload = await assembleCardPayload(card, undefined, {
      workstream,
      branch: wt.branch,
      hasChecks
    })

    // hasNoCliTransport brands (Antigravity) must never fall through to the
    // one-shot terminal branch below — matches kickoff()'s own gate above.
    const useStream =
      hasNoCliTransport(agent.brand) ||
      (agent.supportsStreamInput && (settingsStore.get('chat.claudeStreamInput') as boolean))

    let spawnedTerminalId = terminalId
    try {
      if (useStream) {
        await window.api.claudeStreamStart({
          conversationId,
          cwd: wt.path,
          model: agent.model,
          effort: effort ?? undefined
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

        chatStore.startAgentMessage(terminalId, agent.label, agent.icon, agent.model ?? '')
        const sent = await window.api.claudeStreamSendUser(conversationId, payload)
        if (!sent) {
          chatStore.completeAgentMessage(terminalId, false, 'error')
          return { status: 'error', message: 'Agent session rejected the kickoff message' }
        }
      } else {
        // Non-stream agents (one-shot CLI): reuse the standard kickoff, which
        // picks up the worktree we just bound to the chat session.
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

    // Bind the card to its worktree (D1). Upserts by taskId, so a forced
    // re-kickoff repoints the binding and leaves the old worktree orphaned.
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
      console.error('[kickoff-card] bind failed:', err)
    }

    // Move the card to In Progress (gated by setting).
    if (settingsStore.get('kanban.moveToInProgressOnKickoff') && card.status !== 'in-progress') {
      try {
        await kanbanStore.moveCard(card.taskId, 'in-progress')
      } catch (err: unknown) {
        console.error('[kickoff-card] move to in-progress failed:', err)
      }
    }

    return {
      status: 'started',
      conversationId,
      terminalId: spawnedTerminalId,
      worktreeId: wt.worktreeId
    }
  }

  /**
   * Open a normal chat seeded with a Workstream's ticket snapshot (if bound),
   * existing local cards, and workspace repos so the user and agent can
   * interactively refine business case / acceptance criteria and break down
   * child cards before creating anything (spec-kanban-v2 §5.3.2, V16).
   */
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

    // Ensure the cached external ticket snapshot is loaded when the workstream is bound.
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
        const streamCwd = await resolveStreamCwd({
          agent,
          conversationId,
          terminalId,
          fafo: chatStore.fafoFor(conversationId)
        })
        await window.api.claudeStreamStart({
          conversationId,
          cwd: streamCwd,
          model: agent.model,
          effort: effort ?? undefined,
          brand: agent.brand,
          agentLabel: agent.label
        })
        const session = chatStore.getChatSessionFor(conversationId)
        session.agentId = agent.id
        session.brand = agent.brand
        chatStore.markPersistentStream(conversationId)
        chatStore.clearSessionEndState(conversationId)

        chatStore.startAgentMessage(terminalId, agent.label, agent.icon, agent.model ?? '')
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

  return { kickoff, kickoffCard, refineWorkstreamInChat, resolveStreamCwd }
}
