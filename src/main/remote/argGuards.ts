/**
 * What arguments may reach a handler from a remote device
 * (spec-kleron-remote D10, D13, §4).
 *
 * The channel allowlist says *which* handlers a device may call. It says
 * nothing about what it may pass them, and several allowed handlers take
 * objects wide enough to step outside D10 on their own:
 *
 * - `claudeStream:start` is cast to the service's own `AgentSessionStartOpts`
 *   and forwarded whole (`src/main/ipc/claudeStreamIpc.ts:17-19`). Its `cwd` is
 *   unvalidated, so a phone could run an agent anywhere on the disk, against
 *   D13; and `AgentSessionService.start` takes the caller's `toolGate` in
 *   preference to the squad's (`:176-179`), so a `toolGate` key arriving as
 *   JSON would displace the gate a squad worktree runs under.
 * - `chat:createConversation` / `chat:updateConversation` can pin or retarget a
 *   conversation's `cwd`, which is where a later `claudeStream:start` runs.
 * - `claudeStream:respondToPermission` passes `updatedInput` straight through
 *   (`:47-62`), so an "allow" could approve one tool call and run another.
 *
 * So every control channel has a guard, and the guard **rebuilds** its
 * arguments field by field rather than validating in place: a key the guard
 * does not name cannot reach the handler, including a key added to the
 * contract later. The table is typed over `REMOTE_CONTROL_INVOKE`, so adding a
 * channel to the allowlist without a guard is a compile error.
 *
 * Read channels need no guards: their arguments are ids and queries, and the
 * worst a bad one does is return nothing.
 */
import { isAbsolute, relative, resolve } from 'path'
import { hasLocalPath } from '@shared/platform'
import { REMOTE_CONTROL_INVOKE } from '@shared/remote/allowlist'
import { isAgentBrand, type AgentBrand } from '@shared/adapters/types'
import {
  clampEffortForBrand,
  EFFORT_ORDER,
  resolveEffectiveEffort
} from '@shared/agents/chatBounds'
import type { ChatEffortCeiling } from '@shared/settings'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import type { PermissionDecision } from '@shared/permissions'

/** A guard refused the call. The message reaches the device as the RPC error. */
export class RemoteGuardError extends Error {
  /** The one refusal a caller may answer by provisioning, rather than by giving up. */
  readonly needsWorktree: boolean

  constructor(message: string, needsWorktree = false) {
    super(message)
    this.name = 'RemoteGuardError'
    this.needsWorktree = needsWorktree
  }
}

export interface RemoteGuardContext {
  /**
   * Absolute directories a remote-started session may run in: the open PM root,
   * the live workspace roots, and their worktrees. Supplied by the gateway so
   * this module reads no project state of its own.
   */
  allowedRoots: readonly string[]
  /**
   * The permission request the gateway recorded when it forwarded one, by
   * conversation and request id. `undefined` means the gateway never saw that
   * request, or it has already been answered, so a decision for it is refused.
   *
   * This is *not* a per-device check and does not claim to be: every device in
   * scope is sent every request (§10, S3), so any of them may answer one. What
   * it pins is that the request was really asked, and what it really asked for.
   */
  pendingRequest(
    conversationId: string,
    requestId: string
  ): { toolName: string; toolInput: Record<string, unknown> } | undefined
  /**
   * The agent session ids this conversation already owns, read from its own
   * row before the guard runs; empty when the conversation has none or could
   * not be read.
   *
   * It is what lets `claudeStream:start` accept a `resumeSessionId` without
   * taking a device's word for it. Supplied per request by the gateway rather
   * than looked up here, because a guard is synchronous.
   */
  knownSessionIds: readonly string[]
  /**
   * Every space the registry knows, by its local path: a project folder or a
   * `.kleron-workspace.json`. Supplied by the gateway, like `allowedRoots`.
   *
   * It is what bounds `space:open` (R1-7). The channel takes a path, so an
   * unguarded call would open any folder on the disk as a space — claiming it,
   * starting its watchers and giving the phone a workspace Kleron was never
   * pointed at. A device may open a space the person has already opened on this
   * machine, and nothing else.
   */
  knownSpacePaths: readonly string[]
  /**
   * The isolation worktree this conversation is bound to, or null when it has
   * none. Read by the desktop, because a device's own worktree store is always
   * empty (`worktree:` is denied).
   */
  conversationWorktree: string | null
  /**
   * `chat.effortCeiling` as the desk has it. The renderer bounds a pick before
   * it sends, but that is the honest client's own courtesy: `effort` reaches
   * the CLI as `--effort <value>`, so without this a device could ask for more
   * than the desk allows, or for a level that is not one (review).
   */
  effortCeiling: ChatEffortCeiling
}

/**
 * The effort a remote-started session runs at, held to what this desk allows.
 *
 * Runs whether or not the device sent one: with a ceiling set, the desktop
 * never starts a turn above it (`effectiveEffortFor` resolves a null pick to
 * the richest level the ceiling allows), so a device that simply omits the
 * field must not get the CLI's own default instead (review). A level that is
 * not a level is refused, and a Claude-only level without a brand to carry it
 * is refused rather than quietly lowered.
 */
function boundedEffort(
  value: string | undefined,
  brand: string | undefined,
  ctx: RemoteGuardContext
): ReasoningEffort | undefined {
  if (value !== undefined && !(EFFORT_ORDER as readonly string[]).includes(value)) {
    throw new RemoteGuardError(`"${value}" is not an effort level.`)
  }
  if ((value === 'max' || value === 'ultracode') && brand === undefined) {
    throw new RemoteGuardError(
      `"${value}" needs opts.brand, because only some agents have that level.`
    )
  }
  // The brand's own set first: `resolveEffectiveEffort` hands back an
  // unlimited-ceiling request untouched, which would put `--effort ultracode`
  // in front of a CLI that has no such flag.
  const wanted = value === undefined ? null : clampEffortForBrand(value as ReasoningEffort, brand)
  return (
    resolveEffectiveEffort(
      { brand: brand as AgentBrand | undefined, supportsEffort: true },
      wanted,
      {
        ceiling: ctx.effortCeiling,
        // The device's own picker is its business; what this bounds is the start.
        // `supportsEffort` is assumed: main has the brand, not the agent config,
        // so an agent with no effort gets the ceiling where the desktop would
        // send none. Harmless — those adapters ignore the flag (review).
        pickerShown: true
      }
    ) ?? undefined
  )
}

export type RemoteArgGuard = (args: unknown[], ctx: RemoteGuardContext) => unknown[]

/**
 * The only fields a device may merge into a recorded `toolInput`, and only for
 * `AskUserQuestion`: the selection the CLI reads back out
 * (`stores/chat/permissions.ts:518-537`).
 *
 * `answers` maps a question's text to the chosen label; `annotations` carries
 * optional free-text notes per question. Both are rebuilt entry by entry, so a
 * third key cannot ride along inside either.
 */
function questionAnswers(d: Record<string, unknown>): Record<string, unknown> {
  const updated =
    d.updatedInput === undefined ? {} : asObject(d.updatedInput, 'decision.updatedInput')
  const out: Record<string, unknown> = {}
  if (updated.answers !== undefined) {
    const answers = asObject(updated.answers, 'decision.updatedInput.answers')
    const picked: Record<string, string> = {}
    for (const [question, label] of Object.entries(answers)) {
      picked[question] = str(label, `decision.updatedInput.answers[${question}]`)
    }
    out.answers = picked
  }
  if (updated.annotations !== undefined) {
    const annotations = asObject(updated.annotations, 'decision.updatedInput.annotations')
    const picked: Record<string, { notes?: string }> = {}
    for (const [question, note] of Object.entries(annotations)) {
      const n = asObject(note, `decision.updatedInput.annotations[${question}]`)
      picked[question] =
        n.notes === undefined
          ? {}
          : { notes: str(n.notes, `decision.updatedInput.annotations[${question}].notes`) }
    }
    out.annotations = picked
  }
  return out
}

// ── Field helpers ──────────────────────────────────────────────────────────

function asObject(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RemoteGuardError(`${what} must be an object`)
  }
  return value as Record<string, unknown>
}

function str(value: unknown, what: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new RemoteGuardError(`${what} must be a non-empty string`)
  }
  return value
}

function optStr(value: unknown, what: string): string | undefined {
  if (value === undefined || value === null) return undefined
  return str(value, what)
}

function optBool(value: unknown, what: string): boolean | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'boolean') throw new RemoteGuardError(`${what} must be a boolean`)
  return value
}

function posInt(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
    throw new RemoteGuardError(`${what} must be a whole number above zero.`)
  return value
}

function enumOf<T extends string>(value: unknown, allowed: readonly T[], what: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new RemoteGuardError(`${what} must be one of ${allowed.join(', ')}`)
  }
  return value as T
}

function strArray(value: unknown, what: string): string[] {
  if (!Array.isArray(value)) throw new RemoteGuardError(`${what} must be an array`)
  return value.map((v, i) => str(v, `${what}[${i}]`))
}

/**
 * Where a remotely started turn runs.
 *
 * `projectPath` keeps it inside the open project, which is D13. This adds the
 * part a device cannot decide for itself: **isolation**.
 *
 * A phone can't see the conversation's worktree (`worktree:` is denied, so its
 * store is empty) and can't cut a new one. Left alone, `resolveStreamCwd`
 * reaches `worktreeCreate`, reads the 403 as "git couldn't", warns, and returns
 * the project root — so the phone runs on the live branch, which is exactly
 * what isolation exists to prevent, and it does it quietly (review).
 *
 * So: a conversation with a worktree runs in it, whatever the device asked for;
 * a conversation without one may not start from a device at all, and is told to
 * start at the desk. A device never sets FAFO — `fafoMode` is in-memory
 * renderer state that starts false and the mobile shell has no control for it —
 * so "no worktree" here really means "not isolated yet", not "isolation
 * waived".
 *
 * _Round 6:_ the no-worktree case refuses **every** path, not just the project
 * root. `projectPath` has already proved the asked-for value is somewhere under
 * a root, and everything under a root that isn't a worktree is the live branch:
 * `<root>/docs` runs there exactly as `<root>` does, and `<root>/.claude/
 * worktrees/<another chat's>` is a second isolation failure on top. The only
 * answer a device gets is the worktree its own conversation owns.
 */
function streamCwd(ctx: RemoteGuardContext): string {
  // The asked-for `cwd` is not read at all, not even for shape. A phone's
  // `resolveStreamCwd` has nothing to resolve — its worktree store is empty and
  // an evicted conversation has no `cwd` of its own — so it really does send an
  // empty string, and checking that would refuse every send for a value the
  // answer never comes from.
  if (!ctx.conversationWorktree) {
    throw new RemoteGuardError(
      'This chat has no worktree a device may run in. A space with no git repo has none to ' +
        'cut, and a chat whose worktree belongs to a card keeps it. Carry this one on at the desk.',
      true
    )
  }
  // D13 governs the bound worktree too. `worktrees.records` keeps a bucket per
  // owning folder and leaves folders outside the open workspace untouched, so a
  // conversation from a project that is not open resolves to a path no device
  // may reach (review, round 6).
  return projectPath(ctx.conversationWorktree, ctx, "the chat's worktree")
}

/**
 * A path pinned to the open project (D13). One outside every allowed root is
 * refused rather than silently rewritten, so a mistake shows up as an error on
 * the phone instead of a session in the wrong place.
 */
/**
 * The brand a remote start names, checked against the registered ones.
 *
 * It is not only a label: the gateway reads `sessionIds[brand]` to decide which
 * sessions this conversation may resume, and that map also holds
 * `<brand>AgentId` markers. A free-text brand therefore aimed the lookup at a
 * key of the device's choosing — `brand: 'kiroAgentId'` resolved an **agent
 * id** and had it accepted as a session to resume, which is the very case the
 * brand-keyed check was added to close (review, round 7). Refusing an
 * unregistered brand leaves the lookup only real slots to land on.
 */
function streamBrand(value: unknown): string {
  const brand = str(value, 'opts.brand')
  if (!isAgentBrand(brand)) {
    throw new RemoteGuardError(`opts.brand is not an agent brand this desktop knows: ${brand}`)
  }
  return brand
}

function projectPath(value: unknown, ctx: RemoteGuardContext, what: string): string {
  const raw = str(value, what)
  if (!isAbsolute(raw)) throw new RemoteGuardError(`${what} must be an absolute path`)
  const target = resolve(raw)
  const inside = ctx.allowedRoots.some((root) => {
    const rel = relative(resolve(root), target)
    // '' is the root itself; a '..' segment escapes it; an absolute result means
    // a different drive on Windows.
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  })
  if (!inside) {
    throw new RemoteGuardError(
      `${what} must be inside the project open on the desktop. Remote can't choose where a session runs.`
    )
  }
  return target
}

// ── The table ──────────────────────────────────────────────────────────────

/**
 * One guard per control channel. The mapped type means a channel added to
 * `REMOTE_CONTROL_INVOKE` without a guard here fails to compile — which is the
 * point: the allowlist and this table widen together or not at all.
 */
export const REMOTE_ARG_GUARDS: {
  [C in (typeof REMOTE_CONTROL_INVOKE)[number]]: RemoteArgGuard
} = {
  // ── Chat rows ────────────────────────────────────────────────────────────
  // Everything here is the conversation's own history; the only field that reaches
  // further is the brand, which picks the summary model.
  'chat:buildHandoffContext': ([req]) => {
    const o = asObject(req, 'req')
    return [
      {
        conversationId: str(o.conversationId, 'req.conversationId'),
        targetBrand: streamBrand(o.targetBrand),
        targetAgentLabel: str(o.targetAgentLabel, 'req.targetAgentLabel'),
        ...(o.targetModel === undefined
          ? {}
          : { targetModel: optStr(o.targetModel, 'req.targetModel') }),
        ...(o.targetContextLimit === undefined
          ? {}
          : { targetContextLimit: posInt(o.targetContextLimit, 'req.targetContextLimit') }),
        ...(o.sinceMessageId === undefined
          ? {}
          : { sinceMessageId: optStr(o.sinceMessageId, 'req.sinceMessageId') }),
        ...(o.excludeFromMessageId === undefined
          ? {}
          : { excludeFromMessageId: optStr(o.excludeFromMessageId, 'req.excludeFromMessageId') })
        // `modeOverride` is dropped: the desk's `chat.handoff.mode` setting stands.
      }
    ]
  },

  'chat:createConversation': ([input], ctx) => {
    const o = asObject(input, 'input')
    return [
      {
        id: str(o.id, 'input.id'),
        title: str(o.title, 'input.title'),
        ...(o.cwd === undefined || o.cwd === null
          ? {}
          : { cwd: projectPath(o.cwd, ctx, 'input.cwd') }),
        ...(o.agentIcon === undefined ? {} : { agentIcon: optStr(o.agentIcon, 'input.agentIcon') }),
        ...(o.groupId === undefined || o.groupId === null
          ? {}
          : { groupId: optStr(o.groupId, 'input.groupId') }),
        ...(o.titleManuallySet === undefined
          ? {}
          : { titleManuallySet: optBool(o.titleManuallySet, 'input.titleManuallySet') })
        // Dropped on purpose: sessionIds (hands a chat someone else's agent
        // session), origin (would let a device forge where a message came
        // from), composerSelection (desktop UI state), pinned (desktop UI).
      }
      // The scope argument is dropped, so the chat is created in the space the
      // request names and nowhere else (§3.8, R1-8).
      //
      // `{ spaceId }` is dropped rather than refused: it cannot escape the
      // request's space anyway, so there is nothing to 400 over. The two
      // strings are dropped for a different reason: 'hub' would create a chat
      // with no space of its own, whose board and wiki tools then refuse every
      // call (`HUB_NEEDS_SPACE`), and a phone has no Hub to put it in.
      // With the argument gone, `createKey(undefined)` resolves the request's
      // space, which is the only answer a device can mean.
    ]
  },

  'chat:addMessage': ([payload]) => {
    const p = asObject(payload, 'payload')
    const input = asObject(p.input, 'payload.input')
    return [
      {
        conversationId: str(p.conversationId, 'payload.conversationId'),
        input: {
          id: str(input.id, 'input.id'),
          // `user` and nothing else. An `assistant` or `system` row from a
          // phone is a forged transcript entry, and a transcript is replayed
          // into a later turn's context — so it would be prompt injection with
          // a role the model trusts. A remote device speaks as the user.
          role: enumOf(input.role, ['user'] as const, 'input.role'),
          content: str(input.content, 'input.content'),
          timestamp: str(input.timestamp, 'input.timestamp'),
          sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : 0,
          ...(input.displayContent === undefined
            ? {}
            : { displayContent: optStr(input.displayContent, 'input.displayContent') }),
          ...(input.agentLabel === undefined
            ? {}
            : { agentLabel: optStr(input.agentLabel, 'input.agentLabel') }),
          ...(input.agentIcon === undefined
            ? {}
            : { agentIcon: optStr(input.agentIcon, 'input.agentIcon') }),
          // `parts` is passed through: it is the message body the transcript
          // renders, it is persisted rather than acted on, and rebuilding its
          // union here would mean a second copy of ChatMessagePart.
          ...(input.parts === undefined ? {} : { parts: input.parts })
          // Dropped: terminalId — a remote message belongs to no terminal.
        }
      }
    ]
  },

  'chat:updateConversation': ([payload]) => {
    const p = asObject(payload, 'payload')
    const input = asObject(p.input, 'payload.input')
    return [
      {
        id: str(p.id, 'payload.id'),
        input: {
          ...(input.title === undefined ? {} : { title: str(input.title, 'input.title') }),
          ...(input.titleManuallySet === undefined
            ? {}
            : { titleManuallySet: optBool(input.titleManuallySet, 'input.titleManuallySet') }),
          ...(input.onlyIfNotManual === undefined
            ? {}
            : { onlyIfNotManual: optBool(input.onlyIfNotManual, 'input.onlyIfNotManual') })
          // Dropped: cwd — retargeting where a conversation's sessions run is
          // exactly what D13 reserves to the desktop, and it is a quieter route
          // to the same place as claudeStream:start's cwd. Also sessionIds,
          // composerSelection, pinned, agentIcon (desktop UI state).
        }
      }
    ]
  },

  /**
   * Starting a turn.
   *
   * `resumeSessionId` is checked, not dropped. Dropping it looked safe and was
   * not: the renderer that sent it goes on believing the session resumed
   * (`useChatSend.ts`: `resumed = confirmsResume && !!resumeSessionId`), the
   * fresh session main started answers `claudeStreamIsAlive` with `true` so
   * the fallback never fires, and `needsContextInjection` therefore comes out
   * false. A phone's reply to a cold Claude thread reached the agent with no
   * session *and* no history — the whole conversation, silently gone (review).
   *
   * So it follows the same rule as `cwd`: refused rather than rewritten. An id
   * is accepted only if the conversation already owns it, which is every id a
   * renderer could legitimately send — they are hydrated from that row's
   * `sessionIds` in the first place (`stores/chat/hydration.ts:290-318`).
   */
  'claudeStream:start': ([opts], ctx) => {
    const o = asObject(opts, 'opts')
    // Before the resume check, because the brand is what decided which sessions
    // that check compares against: a start naming an unregistered one has to
    // say so, rather than report the resume it caused to come back empty.
    const brand = o.brand === undefined ? undefined : streamBrand(o.brand)
    const resumeSessionId =
      o.resumeSessionId === undefined
        ? undefined
        : optStr(o.resumeSessionId, 'opts.resumeSessionId')
    if (resumeSessionId !== undefined && !ctx.knownSessionIds.includes(resumeSessionId)) {
      throw new RemoteGuardError(
        'That session does not belong to this conversation, so it cannot be resumed from a device.'
      )
    }
    // Refused, not dropped, for the reason above: the renderer that asked for a cut session sends
    // no history with it. Told no, it sends the message with the history instead.
    if (o.rewind != null) {
      throw new RemoteGuardError('Only the desk can go back to an earlier point in a session.')
    }
    // Every other field first: `streamCwd` is the one refusal a caller answers by
    // cutting a worktree, and a start refused for its brand or its model must not
    // leave one on disk.
    const rest = {
      conversationId: str(o.conversationId, 'opts.conversationId'),
      ...(resumeSessionId === undefined ? {} : { resumeSessionId }),
      // Forking is a flag on a resume, so it rides on the same check: with no
      // accepted `resumeSessionId` there is nothing to fork.
      ...(resumeSessionId === undefined || o.forkSession === undefined
        ? {}
        : { forkSession: optBool(o.forkSession, 'opts.forkSession') }),
      ...(o.model === undefined ? {} : { model: optStr(o.model, 'opts.model') }),
      // Not conditional on the device sending one: an omitted effort under a
      // ceiling has to become that ceiling, as it does on the desktop.
      ...(() => {
        const effort = boundedEffort(optStr(o.effort, 'opts.effort'), brand, ctx)
        return effort === undefined ? {} : { effort }
      })(),
      ...(brand === undefined ? {} : { brand }),
      ...(o.agentLabel === undefined ? {} : { agentLabel: optStr(o.agentLabel, 'opts.agentLabel') })
    }
    return [
      {
        ...rest,
        cwd: streamCwd(ctx)
        // Dropped on purpose:
        // - toolGate / permissionHandler: AgentSessionService prefers the
        //   caller's gate over the squad's (:176-179), so accepting either
        //   would let a device run ungated inside a squad worktree.
        // - fafo: "live branch, no worktree" is a deliberate desk decision.
        // - retryOfMessageId: a retry replaces an answer, which is the desk's.
        // - anything else the opts type grows later.
      }
    ]
  },

  'claudeStream:sendUser': ([conversationId, text, images, messageId]) => {
    // The id the agent's own session keeps for this message, so the desk can later retry or rewind
    // a turn a phone asked for. It is the same id `chat:addMessage` already takes.
    const id = optStr(messageId, 'messageId')
    return [
      str(conversationId, 'conversationId'),
      str(text, 'text'),
      // Images are passed through when present: they are content, and the
      // composer on the phone is where attaching one makes sense.
      // Over JSON RPC an omitted 3rd arg (`undefined`) serialises as `null`,
      // which bypasses default parameters in downstream session handlers.
      ...(images == null && id === undefined ? [] : [images ?? undefined]),
      ...(id === undefined ? [] : [id])
    ]
  },

  'claudeStream:interrupt': ([conversationId, opts]) => [
    str(conversationId, 'conversationId'),
    ...(opts == null
      ? []
      : [{ endCommands: optBool(asObject(opts, 'opts').endCommands, 'opts.endCommands') === true }])
  ],

  'claudeStream:end': ([conversationId]) => [str(conversationId, 'conversationId')],

  /**
   * A decision may answer a request the gateway actually forwarded, and may not
   * change what the tool was asked to do: `updatedInput` is rebuilt from the
   * input recorded when the request went out, never taken from the device.
   *
   * `AskUserQuestion` is the one exception, because its answer *is* its input:
   * the CLI reads the selection from `toolInput.answers`
   * (`stores/chat/permissions.ts:518-537`). So for that tool name alone the
   * device may contribute `answers` and `annotations`, merged onto the recorded
   * input, each shape-checked. Everything else in the input still comes from
   * the recording. `ExitPlanMode` needs no exception: it answers through
   * `behavior` and `optionId`, which are already the device's to set.
   */
  'claudeStream:respondToPermission': ([conversationId, decision], ctx) => {
    const convId = str(conversationId, 'conversationId')
    const d = asObject(decision, 'decision')
    const requestId = str(d.requestId, 'decision.requestId')
    const behavior = enumOf(d.behavior, ['allow', 'deny'] as const, 'decision.behavior')
    const pending = ctx.pendingRequest(convId, requestId)
    if (behavior === 'allow' && pending === undefined) {
      throw new RemoteGuardError('That permission request is no longer open, or was never asked.')
    }
    const input =
      pending === undefined
        ? undefined
        : pending.toolName === 'AskUserQuestion'
          ? { ...pending.toolInput, ...questionAnswers(d) }
          : pending.toolInput
    const out: PermissionDecision = {
      requestId,
      behavior,
      ...(input === undefined ? {} : { updatedInput: input }),
      ...(d.optionId === undefined ? {} : { optionId: optStr(d.optionId, 'decision.optionId') }),
      ...(d.message === undefined ? {} : { message: optStr(d.message, 'decision.message') }),
      ...(d.interrupt === undefined
        ? {}
        : { interrupt: optBool(d.interrupt, 'decision.interrupt') })
    }
    // Retiring the request — so the same id can't be answered twice — is the
    // gateway's to do once the decision has actually been dispatched. Doing it
    // here would drop it on the floor if `respondToPermission` then threw, and
    // the phone could never retry the allow (review).
    return [convId, out]
  },

  // ── Familiars ────────────────────────────────────────────────────────────
  'squad:act-ask': ([input]) => {
    const o = asObject(input, 'input')
    return [
      {
        id: str(o.id, 'input.id'),
        action: enumOf(o.action, ['do', 'dismiss'] as const, 'input.action'),
        ...(o.draft === undefined ? {} : { draft: optStr(o.draft, 'input.draft') })
      }
    ]
  },

  'squad:act-asks': ([input]) => {
    const o = asObject(input, 'input')
    return [
      {
        ids: strArray(o.ids, 'input.ids'),
        action: enumOf(o.action, ['do', 'dismiss'] as const, 'input.action')
      }
    ]
  },

  'squad:answer-route': ([input]) => {
    const o = asObject(input, 'input')
    return [{ askId: str(o.askId, 'input.askId'), familiar: str(o.familiar, 'input.familiar') }]
  },

  'squad:retry-job': ([input]) => {
    const o = asObject(input, 'input')
    // `hint` is free text that becomes part of a Familiar's prompt. It is
    // length-capped rather than filtered: a device with `control` is trusted to
    // talk to an agent, and that is what the composer does too.
    const hint = str(o.hint, 'input.hint')
    if (hint.length > 4000) throw new RemoteGuardError('input.hint is too long')
    return [{ jobId: str(o.jobId, 'input.jobId'), hint }]
  },

  'squad:stuck-to-todo': ([input]) => [
    { jobId: str(asObject(input, 'input').jobId, 'input.jobId') }
  ],

  'squad:stop-job': ([input]) => [{ jobId: str(asObject(input, 'input').jobId, 'input.jobId') }],

  // ── Spaces ───────────────────────────────────────────────────────────────

  'space:open': ([input], ctx) => {
    const o = asObject(input, 'input')
    const raw = str(o.path, 'input.path')
    if (!isAbsolute(raw)) throw new RemoteGuardError('input.path must be an absolute path')
    const target = resolve(raw)
    if (!hasLocalPath(ctx.knownSpacePaths, target)) {
      throw new RemoteGuardError(
        'That space is not one this Kleron has opened. Remote can only reopen a space you already have.'
      )
    }
    return [
      {
        kind: enumOf(o.kind, ['project', 'workspace'] as const, 'input.kind'),
        path: target
        // `name` is dropped: it names a space the registry has never seen, and
        // a device may only reopen one it already holds — so the entry already
        // has its name, and a device cannot rename it through the back door.
      }
    ]
  },

  'squad:pause': ([input]) => {
    const o = asObject(input, 'input')
    return [
      {
        paused: optBool(o.paused, 'input.paused') === true,
        ...(o.familiar === undefined || o.familiar === null
          ? {}
          : { familiar: str(o.familiar, 'input.familiar') })
      }
    ]
  }
}

/**
 * Guarded arguments for `channel`, or the arguments unchanged when the channel
 * is a read. Throws {@link RemoteGuardError} when a device sent something the
 * guard will not pass on.
 */
export function guardRemoteArgs(
  channel: string,
  args: unknown[],
  ctx: RemoteGuardContext
): unknown[] {
  const guard = (REMOTE_ARG_GUARDS as Record<string, RemoteArgGuard | undefined>)[channel]
  return guard ? guard(args, ctx) : args
}
