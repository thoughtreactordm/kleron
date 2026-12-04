// plan.ts — kleron_plan_propose (spec-spec-to-ship §v1 B-lite, K10, K43, K44).
//
// A planner hands its plan over once. Kleron writes the plan section into the
// spec (under a section, as a new one, or in a new `plan-<slug>` doc), gives
// the cards' anchors block ids, records the proposal as the planning card's
// pending plan, and raises the approval: a `plan` ask for a squad job, an
// `agent:plan` chat event for a chat run. It never waits; approval cuts the
// cards (WS43-10).

import { z } from 'zod'
import { ulid } from 'ulid'
import { PLAN_CARDS_MAX, PLAN_LANES, type PendingPlan } from '../../shared/plans'
import { parseSpecRef, removeSection } from '../../shared/wikiAnchors'
import type { WikiDoc } from '../../shared/wiki'
import type { WikiService } from '../services/WikiService'
import { pendingPlansFor } from '../services/plans/planStore'
import { checkProposal, composePlan, planDocName } from '../services/plans/composePlan'
import {
  HUB_NEEDS_SPACE,
  defineTool,
  errMessage,
  kanbanFor,
  slog,
  textResult,
  toolRoot,
  wikiFor
} from './core'
import { gateKanban, gateWiki } from './gate'
import type { KleronToolGateInput } from './gate'
import { fileSquadAsk, squadJobOf, withdrawSquadAsk } from './squad'

const gatePlanPropose = (g: KleronToolGateInput): boolean => gateKanban(g) && gateWiki(g)

/** A doc by exact name, else by resolving it as a wikilink target (as `ensureAnchor` does). */
async function docOf(wiki: WikiService, ref: string): Promise<WikiDoc | null> {
  const direct = await wiki.read(ref)
  if (direct) return direct
  const res = await wiki.resolveLink(ref)
  return res.status === 'wiki' && res.target ? wiki.read(res.target.name) : null
}

/** Take a superseded plan's section out of a doc other than the one being written. */
async function dropSection(wiki: WikiService, doc: string, id: string): Promise<void> {
  try {
    const d = await wiki.read(doc)
    const body = d ? removeSection(d.body, id) : null
    if (body !== null) await wiki.update(doc, { body })
  } catch (err) {
    console.warn('[plans] could not remove a superseded plan section', { doc, id, err })
  }
}

const cardSchema = z.object({
  title: z.string().describe('The card title: the work, in a few words'),
  body: z.string().describe('Markdown: what to do and what done looks like'),
  anchor: z
    .string()
    .optional()
    .describe(
      'Where in the spec this card is specified: a heading of your plan, a heading or ' +
        '"^block-id" or decision id (e.g. "K10") in the spec, or "<doc>#<anchor>" in another ' +
        'wiki doc. Leave it out to cite the plan section.'
    ),
  lane: z
    .enum(PLAN_LANES)
    .describe('"agent-todo" for work an agent can take on its own, "todo" for the owner'),
  dependsOn: z
    .array(z.number().int())
    .optional()
    .describe('Numbers of earlier cards in this list it waits on (1 is the first card)')
})

export const planPropose = defineTool({
  name: 'kleron_plan_propose',
  description:
    'Hand over your plan for a planning card, once, when you have it: Kleron writes it into ' +
    'the spec as a section and asks the owner to approve it and the cards you propose. It ' +
    'returns at once and the owner decides later, so stop after calling it. Never create the ' +
    'cards yourself; approval does. Calling it again for the same card replaces the plan. ' +
    `At most ${PLAN_CARDS_MAX} cards: a bigger plan proposes its first phase, plus a card to ` +
    'plan the rest.',
  inputSchema: {
    taskId: z.string().min(1).describe('The planning card'),
    spec: z
      .string()
      .min(1)
      .describe(
        "The wiki doc the plan goes in: the card's or workstream's spec. When no such doc " +
          'exists, Kleron creates a new plan-<slug> doc for it.'
      ),
    anchor: z
      .string()
      .optional()
      .describe(
        'A section of the spec to plan under (a heading, "^block-id" or decision id). Leave ' +
          'it out to add the plan as a new section at the end.'
      ),
    title: z.string().min(1).describe('The plan section heading'),
    markdown: z.string().describe('The plan itself, in markdown, without the heading'),
    cards: z.array(cardSchema).describe('The cards to cut once the owner approves, in order')
  },
  hubScope: 'refuse',
  gate: gatePlanPropose,
  async handler(args, ctx) {
    const root = toolRoot(ctx)
    if (!root) return textResult(HUB_NEEDS_SPACE, true)
    const refuse = (why: string): ReturnType<typeof textResult> =>
      textResult(`The plan was not proposed: ${why}`, true)

    try {
      const card = await kanbanFor(ctx).getCard(args.taskId.trim())
      if (!card) {
        return refuse(
          `there is no card "${args.taskId}" on this space's board. Plan a card from the ` +
            'board you are working in.'
        )
      }
      const problem = checkProposal(args)
      if (problem) return refuse(problem)

      const job = squadJobOf(ctx)
      if (job?.cardId && job.cardId !== card.taskId) {
        return refuse(`this job plans card ${job.cardId}, not ${card.taskId}.`)
      }

      const wiki = wikiFor(ctx)
      const store = pendingPlansFor(root)
      const previous = store.get(card.taskId)
      const previousId = previous ? parseSpecRef(previous.anchor)?.id : undefined

      const existing = await docOf(wiki, args.spec.trim())
      const doc =
        existing?.name ??
        (await planDocName(args.spec, args.title, async (name) => (await wiki.read(name)) !== null))
      let body = existing?.body ?? ''
      // A replaced plan's section in this same doc goes in the same write.
      if (existing && previous && previousId && previous.spec === doc) {
        body = removeSection(body, previousId) ?? body
      }

      const composed = await composePlan({
        ...args,
        doc,
        body,
        isDoc: async (ref) => ref.trim() === doc || (await docOf(wiki, ref.trim()))?.name === doc,
        resolvesElsewhere: async (ref) => (await wiki.resolveAnchor(ref)).found
      })
      if ('error' in composed) return refuse(composed.error)

      if (existing) await wiki.update(doc, { body: composed.body })
      else await wiki.create({ title: args.title.trim(), name: doc, body: composed.body })
      if (previous && previousId && previous.spec !== doc) {
        await dropSection(wiki, previous.spec, previousId)
      }
      if (previous?.raisedIn.kind === 'squad') {
        try {
          await withdrawSquadAsk(previous.raisedIn.askId)
        } catch (err) {
          // Already answered or dismissed: nothing left to withdraw.
          console.debug('[plans] superseded plan ask not withdrawn', errMessage(err))
        }
      }

      const plan: Omit<PendingPlan, 'raisedIn'> = {
        id: ulid(),
        taskId: card.taskId,
        spec: doc,
        createdDoc: !existing,
        anchor: composed.anchor,
        ...(composed.under ? { under: composed.under } : {}),
        title: args.title.trim(),
        markdown: args.markdown,
        cards: composed.cards,
        proposedAt: Date.now()
      }

      let raisedIn: PendingPlan['raisedIn']
      if (job) {
        let askId: string
        try {
          askId = fileSquadAsk(job.id, {
            kind: 'plan',
            planId: plan.id,
            taskId: plan.taskId,
            spec: plan.spec,
            anchor: plan.anchor,
            title: plan.title,
            cards: plan.cards
          }).id
        } catch (err) {
          // Take the section back out, so a retry doesn't leave two.
          if (existing) await dropSection(wiki, doc, parseSpecRef(plan.anchor)!.id)
          else await wiki.delete(doc)
          store.remove(card.taskId)
          return refuse(`the approval couldn't be raised: ${errMessage(err)}`)
        }
        raisedIn = { kind: 'squad', jobId: job.id, askId }
      } else {
        ctx.emit({
          type: 'agent:plan',
          message: `Plan for your OK: ${plan.title}`,
          plan: {
            planId: plan.id,
            taskId: plan.taskId,
            spec: plan.spec,
            anchor: plan.anchor,
            title: plan.title,
            cardCount: plan.cards.length
          }
        })
        raisedIn = { kind: 'chat', conversationId: ctx.conversationId }
      }
      store.put({ ...plan, raisedIn })
      slog('plan-proposed', {
        conversationId: ctx.conversationId,
        taskId: plan.taskId,
        planId: plan.id,
        cards: plan.cards.length,
        via: raisedIn.kind,
        replaced: !!previous
      })

      return textResult(
        JSON.stringify({
          planId: plan.id,
          spec: plan.spec,
          anchor: plan.anchor,
          createdDoc: plan.createdDoc,
          cards: plan.cards.map((c) => ({ title: c.title, specRef: c.specRef, lane: c.lane })),
          note:
            (raisedIn.kind === 'squad' ? 'It is in Needs you' : 'It is in this chat') +
            ' for the owner to approve. Stop here: approval creates the cards and closes the ' +
            'planning card. Do not create cards yourself.'
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return refuse(errMessage(err))
    }
  }
})
