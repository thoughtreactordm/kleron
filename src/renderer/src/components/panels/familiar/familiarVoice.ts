/**
 * Familiar's voice in the Summary feed: each card as one first-person
 * message, composed from what the card stands for now rather than from the
 * headline its author wrote. The author's own words become the message's
 * note and its details.
 */
import type {
  Approval,
  ChainFailureKind,
  ChainLandingFailure,
  FamiliarFeedCard,
  FamiliarProposal,
  InboxAction,
  Run
} from '@shared/familiar/types'
import { runAgentLabel } from '@shared/familiar/types'
import { describeCadence, describeSlot } from '@shared/familiar/wallClock'
import { describeGrant, plainPreview } from './familiarFormat'

export interface Voice {
  /** Short markdown, first person. */
  text: string
  /** It waits on you: a question with reply buttons. */
  ask: boolean
  /** The author's own words, when they add to `text`. */
  note?: string
}

export interface VoiceLabels {
  goalLabel: (run: Run) => string
}

/** Item actions the feed has a button for; Open is the message itself, approvals decide on their own. */
export const SHOWN_ACTIONS: ReadonlySet<InboxAction> = new Set([
  'resume',
  'discard',
  'continue',
  'run-now',
  'skip',
  'retry',
  'discard-retry',
  'skip-card',
  'stop-chain',
  'mark-done'
])

const CHAIN_FAILURE_PHRASE: Readonly<Record<ChainFailureKind, string>> = {
  checks: 'hit new check failures',
  run: 'stopped before it finished',
  restart: 'was cut off when Kleron stopped',
  blocked: 'is blocked',
  'no-commits': 'finished without committing anything',
  uncommitted: 'left uncommitted changes',
  branch: "ended on a branch that can't merge"
}

const LANDING_FAILURE_PHRASE: Readonly<Record<ChainLandingFailure['kind'], string>> = {
  conflict: 'ran into a merge conflict',
  checks: 'hit new check failures',
  'no-pr': "didn't open a PR"
}

/** Whether a card waits on you: a pending approval or proposal, or an item with something to press. */
export function needsYou(card: FamiliarFeedCard): boolean {
  if (card.approvalId) return card.item?.kind === 'approval'
  if (card.kind === 'proposal') return card.proposal?.status === 'pending'
  const item = card.item
  if (!item || item.kind === 'brief' || item.kind === 'approval') return false
  return item.actions.some((a) => SHOWN_ACTIONS.has(a))
}

/** What an approval asks to do, as the end of "Can I …?". */
export function grantPhrase(approval: Approval): string {
  const sentence = describeGrant(approval.grant).replace(/,? once\.$/, '')
  return sentence.charAt(0).toLowerCase() + sentence.slice(1)
}

export function approvalVoice(card: FamiliarFeedCard, approval: Approval | null): Voice {
  const latest = card.updates[card.updates.length - 1]
  if (!approval) return { text: latest.headline, ask: false }
  const phrase = grantPhrase(approval)
  switch (approval.status) {
    case 'pending':
      return { text: `Can I ${phrase}?`, ask: true }
    case 'approved':
      return { text: `You let me ${phrase}.`, ask: false }
    case 'denied':
      return { text: `You said no to ${phrase}, so I didn't.`, ask: false }
    default:
      return { text: `My request to ${phrase} expired.`, ask: false }
  }
}

/** A run, a chain's landing, a missed schedule, the brief or a Tell reply. */
export function cardVoice(card: FamiliarFeedCard, labels: VoiceLabels): Voice {
  const latest = card.updates[card.updates.length - 1]
  const ask = needsYou(card)
  const authored = latest.author !== 'host' || latest.summarized != null
  const note = authored ? plainPreview(latest.body) || undefined : undefined
  const item = card.item

  // The brief's request speaks as the digest until a reply starts a turn on it.
  if (card.kind === 'digest' || (card.request?.digest && !card.run)) {
    const day =
      card.request?.digest?.day ??
      (item?.kind === 'brief' ? item.brief.day : card.id.replace(/^brief:/, ''))
    const today = new Date().toLocaleDateString('en-CA')
    return {
      text: day === today ? 'Your brief for today is ready.' : `Your brief for ${day} is ready.`,
      ask: false,
      note: plainPreview(latest.body) || undefined
    }
  }

  if (item?.kind === 'catch-up') {
    return {
      text: `I missed **${item.offer.label}**, due ${describeSlot(item.offer.slotAt)}, while Kleron was closed. Run it now?`,
      ask
    }
  }

  if (card.chain) return { ...chainVoice(card), ask, note }

  // A deferred request waits for its start (spec-familiar-p3 §4.2).
  if (card.scheduledAt != null) {
    return { text: `I'll start this ${slotPhrase(card.scheduledAt)}.`, ask }
  }

  const run = card.run
  if (!run) return { text: latest.headline, ask, note }
  if (card.kind === 'request' || card.kind === 'steer') return { ...steerVoice(card, run), ask }
  return { text: runText(run, labels.goalLabel(run), ask), ask, note }
}

function runText(run: Run, goal: string, ask: boolean): string {
  const name = `**${goal}**`
  // The model, said plainly: no effort, and "Claude" for "Claude default".
  const agentId = run.recovery?.agentId
  const agent = agentId ? runAgentLabel({ agentId })?.replace(/ default$/, '') : null
  const using = agent ? ` with ${agent}` : ''
  const reason = run.recovery?.stopReason
  const because = reason ? `: ${lowerFirst(reason)}` : ''
  switch (run.recovery?.resolution) {
    case 'resumed':
      // Said of an earlier attempt, so it says why that one stopped.
      if (run.state === 'waiting-approval') {
        return `I stopped ${name} for your OK, then picked it back up${using}.`
      }
      return `${name} stopped${because}, so I picked it back up${using}.`
    case 'discarded':
      return `I discarded ${name}.`
    case 'continued':
      return `${name} moved to a chat, so it's yours from here.`
    case 'skipped':
      return `I skipped ${name}.`
  }
  switch (run.state) {
    case 'queued':
      if (run.recovery?.held) return `${name} is on hold until you resume it.`
      return reason ? `${name} is queued${because}.` : `${name} is queued. I'll start it soon.`
    case 'running':
      return `I'm working on ${name}${using}.`
    case 'waiting-approval':
      return `I'm working on ${name}, and I need your OK to go on.`
    case 'parked':
      return `I parked ${name}${because}.${ask ? ' Want me to pick it back up?' : ''}`
    case 'done':
      return `I finished ${name}.`
    case 'failed':
      return `${name} failed${because}.`
    case 'interrupted':
      return `${name} got interrupted${because}.${ask ? ' Want me to pick it back up?' : ''}`
  }
}

/**
 * Where a request stands, as my latest turn on it says (`run` is that turn),
 * or a chain coordinator turn I took on my own.
 */
function steerVoice(card: FamiliarFeedCard, run: Run): Omit<Voice, 'ask'> {
  const latest = card.updates[card.updates.length - 1]
  // Your reply waits on my next turn; until it answers, nothing I said is news.
  const answered = latest.author !== 'owner'
  // The card lists what it did under the message, each linked to its run.
  const did = answered && !!latest.actions?.length
  const coordinating = run.recovery?.supervise?.source === 'chain'
  const reason = run.recovery?.stopReason
  const note = (answered && plainPreview(latest.body)) || undefined
  switch (run.state) {
    case 'queued':
      return reason
        ? { text: `I can't act on that yet: ${lowerFirst(reason)}.` }
        : {
            text: coordinating
              ? 'A chain needs me. Getting to it.'
              : "Got it. I'll get to that shortly."
          }
    case 'running':
    case 'waiting-approval':
      return { text: coordinating ? "I'm sorting out a chain." : 'On it.' }
    case 'done':
      return did
        ? {
            text: coordinating
              ? "I stepped in on a chain. Here's what I did:"
              : "Done. Here's what I did:",
            note
          }
        : { text: coordinating ? 'I checked on a chain.' : 'Done.', note }
    case 'parked':
      return { text: `I can't act on that yet${reason ? `: ${lowerFirst(reason)}` : ''}.` }
    case 'interrupted':
      return { text: 'I got cut off before I finished that.', note }
    default:
      return { text: `I couldn't finish that${reason ? `: ${lowerFirst(reason)}` : ''}.`, note }
  }
}

function chainVoice(card: FamiliarFeedCard): Pick<Voice, 'text'> {
  const feed = card.chain!
  const { chain, workstream, merged, total, current } = feed
  const ws = `**${workstream}**`
  const branch = `\`${chain.phaseBranch}\``
  const step = current ? `${current.ref ?? current.title}` : 'the current card'
  const item = card.item
  if (item?.kind === 'chain' && item.step.failure) {
    // Kleron stopped mid-step with uncommitted changes: keep them or drop them.
    const dirty = item.actions.includes('discard-retry')
    const choices = [
      item.actions.includes('retry') && (dirty ? 'retry it with them' : 'retry it'),
      dirty && 'discard them and retry',
      item.actions.includes('skip-card') && 'skip it',
      item.actions.includes('continue') && 'take it over in chat'
    ].filter(Boolean)
    const phrase = dirty
      ? 'had uncommitted changes when Kleron stopped'
      : CHAIN_FAILURE_PHRASE[item.step.failure.kind]
    return {
      text: `**${item.card?.ref ?? step}** ${phrase}, so I parked ${ws}.${
        choices.length ? ` Should I ${joinOr(choices as string[])}?` : ''
      }`
    }
  }
  if (item?.kind === 'episode') {
    const failure = chain.landing?.failure
    if (failure) {
      return {
        text: `Landing ${branch} for ${ws} ${LANDING_FAILURE_PHRASE[failure.kind]}.${
          item.actions.includes('retry') ? ' Want me to try again?' : ''
        }`
      }
    }
    const pr = chain.landing?.pr ? ` in PR #${chain.landing.pr.number}` : ''
    const cards = item.cards.map((c) => c.ref).join(', ')
    return {
      text: `${ws} landed ${branch}${pr}.${
        item.actions.includes('mark-done') && cards ? ` Should I mark ${cards} Done?` : ''
      }`
    }
  }
  const at = `card ${Math.min(merged + 1, total)} of ${total}`
  if (chain.pausedAt && (chain.status === 'running' || chain.status === 'waiting')) {
    return { text: `${ws} is paused at ${at}.` }
  }
  switch (chain.status) {
    case 'running':
      return {
        text: `I'm working through ${ws}: ${at}${current ? `, ${current.ref ? `${current.ref} ` : ''}*${current.title}*` : ''}.`
      }
    case 'waiting':
      return {
        text: `${ws} is waiting${chain.waitReason ? `: ${lowerFirst(chain.waitReason)}` : ''}.`
      }
    case 'parked':
      return { text: `I parked ${ws} at ${at}.` }
    case 'landing':
      return { text: `I'm landing ${branch} for ${ws}.` }
    case 'landed':
      return {
        text: `${ws} landed ${branch}${chain.landing?.pr ? ` in PR #${chain.landing.pr.number}` : ''}.`
      }
    case 'stopped':
      return { text: `I stopped ${ws}.` }
  }
}

/** A lasting edit a Tell turn proposed, by what became of it. */
export function proposalVoice(proposal: FamiliarProposal, target: string): string {
  const name = `**${target}**`
  const loosen = proposal.effect === 'loosen'
  const change = proposal.after.instructions !== undefined ? 'instructions' : 'limits'
  const deferred = proposal.after.deferred
  if (deferred) {
    // A chat agent's one-off request for later (spec-familiar-p3 P4).
    const when = slotPhrase(deferred.at)
    switch (proposal.status) {
      case 'pending':
        return `A chat asked me to do this under ${name}, ${when}. OK?`
      case 'applied':
        return `I'll start it under ${name}, ${when}.`
      case 'rejected':
        return `Okay, I didn't schedule it under ${name}.`
      default:
        return `The chat's request for ${name} expired before you got to it.`
    }
  }
  const job = proposal.after.job
  if (job) {
    // A recurring request (spec-familiar-p3 P4): its cadence, then what it asks.
    const when = lowerFirst(describeCadence(job.weekdays, job.times))
    switch (proposal.status) {
      case 'pending':
        return `I'd like to schedule this under ${name}, ${when}. OK?`
      case 'applied':
        return `I scheduled it under ${name}, ${when}.`
      case 'rejected':
        return `Okay, I didn't schedule it under ${name}.`
      default:
        return `My schedule for ${name} expired before you got to it.`
    }
  }
  switch (proposal.status) {
    case 'pending':
      return change === 'instructions'
        ? `I'd like to rewrite the instructions for ${name}. OK?`
        : `I'd like to ${loosen ? 'loosen' : 'tighten'} the limits on ${name}. OK?`
    case 'applied':
      return change === 'instructions'
        ? `I rewrote the instructions for ${name}.`
        : `I ${loosen ? 'loosened' : 'tightened'} the limits on ${name}.`
    case 'rejected':
      return `Okay, I left ${name} as it was.`
    default:
      return `My suggestion for ${name} expired before you got to it.`
  }
}

/** A slot after a verb: `at 23:00` today, `tomorrow 08:00`, `Tue 08:00`, `on 27 Oct 08:00`. */
export function slotPhrase(at: number): string {
  const slot = describeSlot(at)
  if (/^\d{1,2}:\d{2}/.test(slot)) return `at ${slot}`
  return /^\d/.test(slot) ? `on ${slot}` : slot
}

function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text
}

function joinOr(parts: string[]): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} or ${parts.at(-1)}`
}
