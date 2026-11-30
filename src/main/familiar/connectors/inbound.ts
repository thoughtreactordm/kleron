// familiar/connectors/inbound.ts — what the owner does from the chat app
// (spec-familiar-connectors C9, C10, §3.2, §4). The hub has already checked
// the owner and channel (C8); this turns each event into the same RunEngine
// and FamiliarHost calls the window makes: Approve/Deny buttons, Tells, thread
// replies, and `/status`, `/pause`, `/resume`. Nothing is swallowed: a refusal
// or a RunEngine error goes back to the owner where they acted. Electron-free.

import type {
  ApprovalVia,
  ProjectAccess,
  Run,
  SuperviseInput
} from '../../../shared/familiar/types'
import { waitingLine } from '../push'
import type { RunEngine } from '../RunEngine'
import type { FamiliarStore } from '../store'
import { approvalOutcome, clock, escapeText, fit, parseApprovalAction } from './render'
import {
  appName,
  type ConnectorBinding,
  type ConnectorConfig,
  type InboundEvent,
  type OutboundMessage
} from './types'

export interface InboundDeps {
  store: Pick<
    FamiliarStore,
    | 'getApproval'
    | 'getRun'
    | 'getCard'
    | 'getBrief'
    | 'getAccess'
    | 'findConnectorRef'
    | 'listAccesses'
    | 'listApprovals'
    | 'listRuns'
  >
  /** Read per event: the host builds the engine after the hub. */
  engine: () => Pick<RunEngine, 'approve' | 'deny' | 'supervise' | 'replyToRequest'>
  /** `FamiliarHost.pauseAccesses()`: every active access; returns those it paused. */
  pauseAccesses: () => ProjectAccess[]
  /** `FamiliarHost.resumeAccesses()`: every paused access; returns those it resumed. */
  resumeAccesses: () => ProjectAccess[]
  settings: () => ConnectorConfig
  /** Familiar's name. */
  name: () => string
  /** Send a message now (`ConnectorHub.post`): in a request's thread when `threadKey` is set. */
  post: (msg: OutboundMessage) => Promise<unknown>
  now?: () => number
}

/** How many approvals, parked runs and running runs `/status` lists by name. */
const STATUS_LIST = 5

/** Run states `/status` counts as running. */
const RUNNING: Run['state'][] = ['running', 'waiting-approval']

/** The hub's `inbound`: one owner event, already past the owner check. */
export function createInboundHandler(
  deps: InboundDeps
): (event: InboundEvent, binding: ConnectorBinding) => Promise<void> {
  const name = (): string => deps.name().trim() || 'Familiar'
  const now = deps.now ?? Date.now

  /** A Familiar ask or reply failed: say why, in the thread it belongs to. */
  const fail = (err: unknown, threadKey?: string): Promise<unknown> =>
    deps.post(say(errorText(err), threadKey))

  async function action(
    event: Extract<InboundEvent, { kind: 'action' }>,
    binding: ConnectorBinding
  ): Promise<void> {
    const button = parseApprovalAction(event.actionId)
    if (!button) {
      return event.ack(say("Kleron doesn't know this button. Decide in Kleron."))
    }
    const { store } = deps
    const approval = store.getApproval(button.approvalId)
    if (!approval) {
      return event.ack(say(`Approval #${button.approvalId} is gone from Kleron.`))
    }
    const config = deps.settings()
    const ctx = { store, config, name: name() }
    const refuse = (why: string): Promise<void> =>
      event.ack(approvalOutcome(store.getApproval(approval.id) ?? approval, why, ctx))
    if (!config.allowApprove) {
      return refuse(`Deciding from ${appName(binding.provider)} is off. Decide in Kleron.`)
    }
    if (approval.payloadHash.slice(0, 8) !== button.hash) {
      return refuse("This button doesn't match the request any more. Decide in Kleron.")
    }
    if (approval.status !== 'pending') return refuse(`Already ${approval.status}.`)
    const via: ApprovalVia = 'connector'
    let decided
    try {
      const engine = deps.engine()
      decided = button.approve ? engine.approve(approval.id, via) : engine.deny(approval.id, via)
    } catch (err) {
      // surfaced: acked to the chat app as the refusal text
      return refuse(`Not ${button.approve ? 'approved' : 'denied'}: ${errorText(err)}`)
    }
    const verb = decided.status === 'approved' ? 'Approved' : 'Denied'
    return event.ack(
      approvalOutcome(
        decided,
        `${verb} from ${appName(binding.provider)}, ${clock(decided.decidedAt ?? now())}.`,
        ctx
      )
    )
  }

  async function text(
    event: Extract<InboundEvent, { kind: 'text' }>,
    binding: ConnectorBinding
  ): Promise<void> {
    const words = event.text.trim()
    let threadKey: string | undefined
    if (event.threadId) {
      threadKey = deps.store.findConnectorRef(binding.provider, {
        threadId: event.threadId
      })?.itemId
    }
    if (event.attachments) {
      await deps.post(
        say(
          words
            ? "Files aren't read from the chat app yet, so only your text went through."
            : "Files aren't read from the chat app yet. Type what you want instead.",
          threadKey
        )
      )
    }
    if (!words) return
    if (event.threadId && !threadKey) {
      await deps.post(
        say(
          `That thread isn't a ${name()} request, so nothing happened. ` +
            `Type in the channel to tell ${name()} something new.`
        )
      )
      return
    }
    try {
      if (threadKey) {
        deps.engine().replyToRequest(threadKey, words, 'connector')
      } else {
        const target = tellTarget(undefined)
        if (typeof target === 'string') return void (await deps.post(say(target)))
        deps.engine().supervise({ text: words, origin: 'connector', ...target })
      }
    } catch (err) {
      // surfaced: fail() posts the error back to the chat app
      await fail(err, threadKey)
    }
  }

  async function command(event: Extract<InboundEvent, { kind: 'command' }>): Promise<void> {
    switch (event.name) {
      case 'tell': {
        const words = (event.args.text ?? '').trim()
        const target = tellTarget(event.args.project, true)
        if (typeof target === 'string') return event.reply(say(target))
        try {
          deps.engine().supervise({ text: words, origin: 'connector', ...target })
        } catch (err) {
          // surfaced: replied to the chat app as the command's answer
          return event.reply(say(errorText(err)))
        }
        return event.reply(say(`Told ${name()}. The answer opens a thread in this channel.`))
      }
      case 'status':
        return event.reply(status())
      case 'pause': {
        let paused: ProjectAccess[]
        try {
          paused = deps.pauseAccesses()
        } catch (err) {
          // surfaced: replied to the chat app as the command's answer
          return event.reply(say(errorText(err)))
        }
        return event.reply(
          say(
            paused.length
              ? `Paused ${accesses(paused)}. No new runs start until you /resume.`
              : 'Nothing to pause: no project access is active.'
          )
        )
      }
      case 'resume': {
        let resumed: ProjectAccess[]
        try {
          resumed = deps.resumeAccesses()
        } catch (err) {
          // surfaced: replied to the chat app as the command's answer
          return event.reply(say(errorText(err)))
        }
        return event.reply(
          say(
            resumed.length
              ? `Resumed ${accesses(resumed)}.`
              : 'Nothing to resume: no access is paused.'
          )
        )
      }
      case 'pair':
        // The hub answers `/pair` itself.
        return
    }
  }

  /** The project accesses a Tell from the chat app can be pinned to. */
  const pickable = (): ProjectAccess[] =>
    deps.store.listAccesses({ kind: 'project', status: 'active' })

  /**
   * Where a Tell from the chat app goes: the `project` it names (by the id
   * autocomplete fills in, or typed by name), else unscoped. Unscoped only
   * works with a personal access or one active project (the engine's
   * `superviseScope`), so with several it asks for one by name instead of the
   * engine's `@` hint, which the chat app has no way to type. A string is
   * the refusal to send back.
   */
  function tellTarget(
    project: string | undefined,
    viaCommand = false
  ): Pick<SuperviseInput, 'scope' | 'pins'> | string {
    const active = pickable()
    const wanted = project?.trim()
    const pickHint = viaCommand
      ? `Run /tell again with project: ${or(active)}.`
      : `Use /tell with project: ${or(active)}.`
    if (!wanted) {
      const personal = deps.store.listAccesses({ kind: 'personal' }).length > 0
      return personal || active.length <= 1 ? {} : `Several projects could take this. ${pickHint}`
    }
    const lower = wanted.toLowerCase()
    const access =
      active.find((a) => a.id === wanted) ?? active.find((a) => a.name.toLowerCase() === lower)
    if (!access) {
      return active.length
        ? `No active project is called ${wanted}. ${pickHint}`
        : 'No active project access can take this. Approve one in Kleron first.'
    }
    return {
      scope: { accessId: access.id },
      pins: [{ kind: 'access', id: access.id, label: `@access ${access.name}` }]
    }
  }

  /** Autocomplete for `/tell`'s `project`: active projects whose name has the typed text. */
  async function suggest(event: Extract<InboundEvent, { kind: 'suggest' }>): Promise<void> {
    if (event.option !== 'project') return event.respond([])
    const query = event.query.trim().toLowerCase()
    return event.respond(
      pickable()
        .filter((a) => a.name.toLowerCase().includes(query))
        .map((a) => ({ name: a.name, value: a.id }))
    )
  }

  /** `/status`: what waits on the owner, then what's running, from the store. */
  function status(): OutboundMessage {
    const { store } = deps
    const approvals = store.listApprovals({ status: 'pending' })
    const parked = store.listRuns({ states: ['parked'] })
    const running = store.listRuns({ states: RUNNING })
    const queued = store.listRuns({ states: ['queued'] })
    const lines = [waitingLine({ approvals: approvals.length, parked: parked.length })]
    for (const a of approvals.slice(0, STATUS_LIST)) {
      lines.push(`• Approve: ${escapeText(a.summary)} (#${escapeText(a.id)})`)
    }
    for (const r of parked.slice(0, STATUS_LIST)) lines.push(`• Parked: ${runLabel(r)}`)
    lines.push(
      running.length
        ? `${count(running.length, 'run')} running${queued.length ? `, ${queued.length} queued` : ''}.`
        : queued.length
          ? `Nothing running, ${queued.length} queued.`
          : 'Nothing running.'
    )
    for (const r of running.slice(0, STATUS_LIST)) lines.push(`• ${runLabel(r)}`)
    return fit({ title: escapeText(`${name()}: status`), lines })
  }

  /** A run as the owner knows it: its request's words, its summary or its card, and its project. */
  function runLabel(run: Run): string {
    const { store } = deps
    const headline = run.requestId
      ? store.getCard(run.requestId)?.updates[0]?.headline.trim()
      : undefined
    const what = headline || run.summary?.trim() || run.goalRef || `run ${run.id}`
    const where = store.getAccess(run.accessId)?.name
    return escapeText(where ? `${what} (${where})` : what)
  }

  return async (event, binding) => {
    switch (event.kind) {
      case 'action':
        return action(event, binding)
      case 'text':
        return text(event, binding)
      case 'command':
        return command(event)
      case 'suggest':
        return suggest(event)
    }
  }
}

/** A plain one-line answer from the hub, in `threadKey`'s thread when set. */
function say(line: string, threadKey?: string): OutboundMessage {
  return { ...(threadKey && { threadKey }), title: escapeText(line), lines: [] }
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

/** "Kleron and Oscine", or "3 project accesses". */
function accesses(list: ProjectAccess[]): string {
  if (list.length > 3) return `${list.length} project accesses`
  const names = list.map((a) => a.name)
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/** "Kleron or Oscine": every name, so the owner can type one. */
function or(list: ProjectAccess[]): string {
  const names = list.map((a) => a.name)
  return names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
