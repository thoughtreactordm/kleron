// familiar/connectors/render.ts — notices as chat messages (spec-familiar-connectors
// C6, §3.3, §3.6, §4). Each notice kind reads its row (the approval, run,
// request card or brief) from the store when it renders; nothing is cached.
// Outside text (PR titles, ticket text, commit messages, agent words) is
// escaped so it can't format, link or mention anything. Electron-free.

import type {
  ActionClass,
  Approval,
  FamiliarCard,
  FamiliarNotice,
  FamiliarPushEvent
} from '../../../shared/familiar/types'
import { waitingLine } from '../push'
import type { FamiliarStore } from '../store'
import type { ConnectorAction, ConnectorConfig, ConnectorRefKind, OutboundMessage } from './types'

/** Discord's message limit; the adapter clips too, but by then the tail is gone. */
export const MESSAGE_LIMIT = 2000
/** Room for the owner mention the adapter puts in front (`<@` + a 20-digit id + `> `). */
const MENTION_RESERVE = 24
/** Discord's embed description limit, for one block of prose. */
export const PROSE_LIMIT = 4096
/** Discord's limit on all of a message's embed text together, kept under with room to spare. */
export const PROSE_TOTAL_LIMIT = 5800
/** Discord's embeds per message. */
const PROSE_BLOCKS = 10
/** Telegram's callback_data limit, which Discord's custom_id (100) is under. */
export const ACTION_ID_LIMIT = 64

/** Events that mention the owner, so the phone pings. */
const MENTIONS: ReadonlySet<FamiliarPushEvent> = new Set(['approval', 'parked'])

export type RenderStore = Pick<FamiliarStore, 'getApproval' | 'getRun' | 'getCard' | 'getBrief'>

/** What a sent message gets recorded as, so later messages and decisions find it. */
export interface RenderedRef {
  kind: ConnectorRefKind
  itemId: string
}

/** One notice's message, before coalescing joins it with others for the same target. */
export interface RenderedNotice {
  message: OutboundMessage
  /** The count sentence, kept apart so a coalesced message carries only the newest. */
  waiting: string
  /** Thread-map rows to write once it's sent. */
  refs: RenderedRef[]
  /** The approval whose `deliveries` record the send. */
  approvalId?: string
}

// ── Escaping (§4) ─────────────────────────────────────────────────────────────

/**
 * Text from outside, made inert for Discord: markdown, links, headings, quotes
 * and spoilers are backslash-escaped, and every `@` gets a zero-width space so
 * `@everyone` and `<@id>` neither ping nor render as mentions.
 */
export function escapeText(text: string): string {
  return text.replace(/[\\*_~`|>#\-[\]()<]/g, '\\$&').replace(/@/g, '@\u200b')
}

/** Code spans and fences: left as written, since nothing inside them renders. */
const CODE = /(```[\s\S]*?```|`[^`\n]+`)/g

/**
 * Text the Familiar wrote, kept as markdown (bold, italics, code, lists,
 * headings, quotes) with the parts that could mislead made inert: a masked
 * link `[text](url)` shows its real address as `text (<url>)`, `<` can't open
 * a mention, channel or emoji tag, and every `@` gets a zero-width space.
 * Code is left alone. Outside text the Familiar quotes still goes through
 * `escapeText` where it's known to be outside (titles, approvals, status).
 */
export function formatText(text: string): string {
  return text
    .split(CODE)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/<(?!https?:\/\/)/g, '\\<')
            .replace(/@/g, '@​')
            .replace(
              /\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?[^)\n]*\)/g,
              (_, label: string, url: string) =>
                label.trim() && label.trim() !== url ? `${label} (<${url}>)` : `<${url}>`
            )
    )
    .join('')
}

/** Text inside a code span: only a backtick could break out of it. */
function code(text: string): string {
  return `\`${text.replace(/`/g, "'")}\``
}

function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  // Never leave half an escape at the cut.
  return `${text.slice(0, Math.max(0, limit - 1)).replace(/\\+$/, '')}…`
}

/** Prose clipped to `limit`, closing a code fence the cut left open. */
function clipProse(text: string, limit: number): string {
  if (text.length <= limit) return text
  const cut = clip(text, limit - 4)
  return (cut.match(/```/g)?.length ?? 0) % 2 ? `${cut}\n\`\`\`` : cut
}

/** Prose blocks within Discord's per-embed, per-message and total limits. */
function fitProse(prose: string[]): string[] {
  const out: string[] = []
  let left = PROSE_TOTAL_LIMIT
  for (const block of prose.slice(0, PROSE_BLOCKS)) {
    if (left < 16) break
    const fitted = clipProse(block, Math.min(PROSE_LIMIT, left))
    out.push(fitted)
    left -= fitted.length
  }
  return out
}

/** The message's text as the adapter will join it: bold title, then the lines. */
function length(msg: OutboundMessage): number {
  return [`**${msg.title}**`, ...msg.lines].join('\n').length
}

/**
 * Clip the longest lines until the message fits Discord's limit with room for
 * the mention, so the closing lines ("Full brief in Kleron", the count) survive.
 */
export function fit(msg: OutboundMessage): OutboundMessage {
  const budget = MESSAGE_LIMIT - MENTION_RESERVE
  const lines = [...msg.lines]
  let title = clip(msg.title, 200)
  for (let i = 0; i < 16; i++) {
    const over = length({ ...msg, title, lines }) - budget
    if (over <= 0) break
    const longest = lines.reduce((best, l, j) => (l.length > lines[best].length ? j : best), 0)
    if (!lines.length || lines[longest].length <= over + 1) {
      // No one line can absorb it: fall back to clipping the whole text.
      if (lines.length) lines.splice(longest, 1)
      else title = clip(title, budget - 4)
      continue
    }
    lines[longest] = clip(lines[longest], lines[longest].length - over)
  }
  return { ...msg, title, lines, ...(msg.prose?.length ? { prose: fitProse(msg.prose) } : {}) }
}

/**
 * Text the Familiar wrote, formatted (`formatText`) and split into blocks of
 * at most `limit` characters, one message each, on paragraph boundaries. A
 * code fence stays in one block when it fits; a paragraph too long for a
 * block splits at its lines, and a line too long at the limit.
 */
export function splitProse(text: string, limit = PROSE_LIMIT): string[] {
  const paragraphs: string[] = []
  for (const para of text.trim().split(/\n{2,}/)) {
    const last = paragraphs.length - 1
    // Inside an open fence a blank line is part of the code.
    if (last >= 0 && (paragraphs[last].match(/```/g)?.length ?? 0) % 2) {
      paragraphs[last] += `\n\n${para}`
    } else if (para.trim()) {
      paragraphs.push(para)
    }
  }
  const blocks: string[] = []
  let current = ''
  const push = (piece: string, joiner: string): void => {
    if (current && current.length + joiner.length + piece.length <= limit) {
      current += joiner + piece
      return
    }
    if (current) blocks.push(current)
    current = piece
  }
  for (const para of paragraphs) {
    const formatted = formatText(para)
    if (formatted.length <= limit) {
      push(formatted, '\n\n')
      continue
    }
    for (const [i, line] of formatted.split('\n').entries()) {
      for (let at = 0; at < Math.max(line.length, 1); at += limit) {
        push(line.slice(at, at + limit), at === 0 ? (i === 0 ? '\n\n' : '\n') : '')
      }
    }
  }
  if (current) blocks.push(current)
  return blocks
}

// ── Approval buttons (C9, §4) ─────────────────────────────────────────────────

/** `fa:<approvalId>:<a|d>:<hash8>`: the approval, the decision, and the payload it saw. */
export function approvalActionId(
  approval: Pick<Approval, 'id' | 'payloadHash'>,
  approve: boolean
): string {
  return `fa:${approval.id}:${approve ? 'a' : 'd'}:${approval.payloadHash.slice(0, 8)}`
}

/** An approval button's parts, or null when the id isn't one. */
export function parseApprovalAction(
  actionId: string
): { approvalId: string; approve: boolean; hash: string } | null {
  const m = /^fa:([^:]+):([ad]):([^:]{1,8})$/.exec(actionId)
  return m ? { approvalId: m[1], approve: m[2] === 'a', hash: m[3] } : null
}

// ── Rendering (§3.6) ──────────────────────────────────────────────────────────

const ACTION_VERBS: Partial<Record<ActionClass, string>> = {
  push: 'push',
  'open-pr': 'open a pull request',
  comment: 'comment',
  merge: 'merge',
  send: 'send',
  'spend-over': 'spend past the budget',
  'card-done': 'mark a card Done'
}

/** A request card's headline: the owner's words, its first update. */
function requestHeadline(card: FamiliarCard | null): string | null {
  return card?.updates[0]?.headline.trim() || null
}

/** `2026-11-01` → `Sun 1 Nov`. */
function briefDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  if (!y || !m || !d) return day
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short'
  })
}

/** The ntfy-level message: the title and the count, nothing from the row (C6 `counts`). */
function counts(notice: FamiliarNotice, event: FamiliarPushEvent): RenderedNotice {
  const approvalId = notice.itemId?.startsWith('approval:')
    ? notice.itemId.slice('approval:'.length)
    : undefined
  return {
    message: {
      title: escapeText(notice.title),
      lines: [],
      ...(MENTIONS.has(event) && { mentionOwner: true })
    },
    waiting: waitingLine(notice.waiting),
    refs: approvalId ? [{ kind: 'approval', itemId: approvalId }] : [],
    ...(approvalId && { approvalId })
  }
}

/**
 * A notice as a message, at the configured detail. A row that's gone (or a
 * notice whose kind this doesn't know) falls back to the counts message.
 */
export function renderNotice(
  notice: FamiliarNotice,
  event: FamiliarPushEvent,
  ctx: {
    store: RenderStore
    config: Pick<ConnectorConfig, 'detail' | 'allowApprove'>
    /** Familiar's name, for "Pip wants to push". */
    name: string
  }
): RenderedNotice {
  if (ctx.config.detail === 'counts') return counts(notice, event)
  const rendered = summary(notice, event, ctx)
  return rendered ?? counts(notice, event)
}

function summary(
  notice: FamiliarNotice,
  event: FamiliarPushEvent,
  { store, config, name }: Parameters<typeof renderNotice>[2]
): RenderedNotice | null {
  const itemId = notice.itemId ?? ''
  const waiting = waitingLine(notice.waiting)
  const mention = MENTIONS.has(event) ? { mentionOwner: true as const } : {}

  if (event === 'approval' && itemId.startsWith('approval:')) {
    const approval = store.getApproval(itemId.slice('approval:'.length))
    if (!approval) return null
    const requestId = store.getRun(approval.runId)?.requestId
    return {
      message: { ...approvalMessage(approval, { store, config, name }), ...mention },
      waiting,
      refs: [
        ...(requestId ? [{ kind: 'request' as const, itemId: requestId }] : []),
        { kind: 'approval', itemId: approval.id }
      ],
      approvalId: approval.id
    }
  }

  if (event === 'parked' && itemId.startsWith('run:')) {
    const run = store.getRun(itemId.slice('run:'.length))
    if (!run) return null
    const headline =
      (run.requestId && requestHeadline(store.getCard(run.requestId))) || notice.title
    const stage = run.recovery?.stage
    const reason = run.recovery?.stopReason?.trim() || notice.body.trim()
    const why = [stage && `Stage: ${escapeText(stage)}`, reason && escapeText(reason)]
      .filter(Boolean)
      .join('. ')
    return {
      message: {
        ...thread(run.requestId, store),
        title: `${run.state === 'failed' ? 'Run failed' : 'Run parked'}: ${escapeText(headline)}`,
        lines: why ? [why] : [],
        ...mention
      },
      waiting,
      refs: run.requestId ? [{ kind: 'request', itemId: run.requestId }] : []
    }
  }

  if (event === 'parked') {
    // A parked chain or landing: no request, so the main channel.
    return {
      message: {
        title: escapeText(notice.title),
        lines: notice.body.trim() ? [escapeText(notice.body.trim())] : [],
        ...mention
      },
      waiting,
      refs: []
    }
  }

  if (event === 'finished' && itemId.startsWith('request:')) {
    const card = store.getCard(itemId)
    if (!card) return null
    const headline = requestHeadline(card) ?? notice.title
    const last = [...card.updates]
      .reverse()
      .find((u) => u.author === 'supervisor' && (u.headline.trim() || u.body?.trim()))
    const lines: string[] = []
    const prose: string[] = []
    if (last) {
      // The supervisor's own words: formatted, the body as an embed.
      if (last.headline.trim()) lines.push(formatText(last.headline.trim()))
      if (last.body?.trim()) prose.push(formatText(last.body.trim()))
      for (const a of last.attachments ?? []) {
        if (a.kind === 'artifact')
          lines.push(`Full answer in Kleron: artifact *${escapeText(a.title)}*`)
      }
    }
    return {
      message: {
        ...thread(itemId, store),
        title: `Done: ${escapeText(headline)}`,
        lines,
        ...(prose.length > 0 && { prose }),
        ...mention
      },
      waiting,
      refs: [{ kind: 'request', itemId }]
    }
  }

  if (event === 'brief' && itemId.startsWith('brief:')) {
    const day = itemId.slice('brief:'.length)
    const brief = store.getBrief(day)
    if (!brief) return null
    const prose = brief.narrative.trim() || brief.markdown.trim()
    return {
      message: {
        title: `Brief for ${briefDay(day)}`,
        lines: ['Full brief in Kleron.'],
        ...(prose && { prose: [formatText(prose)] }),
        ...mention
      },
      waiting,
      refs: [{ kind: 'brief', itemId: day }]
    }
  }

  return null
}

/**
 * An approval's message: what it wants, why, and the impact. Without an
 * `outcome` it ends on the buttons, or on why there are none; with one (a
 * decision or refusal from the chat app, C9) it ends on that line instead
 * and has no buttons.
 */
function approvalMessage(
  approval: Approval,
  { store, config, name }: Parameters<typeof renderNotice>[2],
  outcome?: string
): OutboundMessage {
  const verb = ACTION_VERBS[approval.action]
  const lines = [
    approval.grant.kind === 'git'
      ? code(`${approval.grant.target} → ${approval.grant.remote}`)
      : escapeText(approval.summary),
    `Why: ${approval.why?.trim() ? escapeText(approval.why.trim()) : 'No reason given.'}`,
    ...(approval.impact?.trim() ? [`Impact: ${escapeText(approval.impact.trim())}`] : [])
  ]
  let actions: ConnectorAction[] | undefined
  if (outcome) {
    lines.push(escapeText(outcome))
  } else if (approval.status !== 'pending') {
    lines.push(`Already ${approval.status} in Kleron.`)
  } else if (!config.allowApprove) {
    lines.push('Approve in Kleron.')
  } else {
    actions = [
      { id: approvalActionId(approval, true), label: 'Approve', style: 'primary' },
      { id: approvalActionId(approval, false), label: 'Deny', style: 'danger' }
    ]
  }
  return {
    ...thread(store.getRun(approval.runId)?.requestId, store),
    title: escapeText(verb ? `${name} wants to ${verb}` : `${name} needs your approval`),
    lines,
    ...(actions && { actions })
  }
}

/**
 * An approval's message edited to end on `outcome` (decided, or why a click
 * was refused), without buttons. At `counts` detail it stays the title and
 * that line, so an edit shows no more than the message did.
 */
export function approvalOutcome(
  approval: Approval,
  outcome: string,
  ctx: Parameters<typeof renderNotice>[2]
): OutboundMessage {
  if (ctx.config.detail === 'counts') {
    return { title: escapeText(`${ctx.name} needs your approval`), lines: [escapeText(outcome)] }
  }
  return fit(approvalMessage(approval, ctx, outcome))
}

/** `14:02`, local time: when an approval was decided, for its edited message. */
export function clock(at: number): string {
  return new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

/** A request's thread: its key, and the plain headline a new thread is named after. */
function thread(
  requestId: string | undefined,
  store: RenderStore
): Pick<OutboundMessage, 'threadKey' | 'threadName'> {
  if (!requestId) return {}
  const headline = requestHeadline(store.getCard(requestId))
  return { threadKey: requestId, ...(headline && { threadName: headline }) }
}

/**
 * Notices for one target as one message (§3.2's coalescing): the first's
 * title, every other notice's title as a bold line before its lines, and only
 * the newest count. Buttons never coalesce, so there are none to merge.
 */
export function joinRendered(parts: RenderedNotice[]): OutboundMessage {
  const [first, ...rest] = parts
  const last = parts[parts.length - 1]
  const lines = [...first.message.lines]
  for (const p of rest) lines.push(`**${p.message.title}**`, ...p.message.lines)
  lines.push(last.waiting)
  const prose = parts.flatMap((p) => p.message.prose ?? [])
  return fit({
    ...first.message,
    lines,
    ...(prose.length > 0 && { prose }),
    ...(parts.some((p) => p.message.mentionOwner) && { mentionOwner: true })
  })
}
