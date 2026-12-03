// =============================================================================
// Agent spec context (spec-spec-to-ship K34): the cited spec section and, for
// a planned card, the plan section, handed to a work card's agent at kickoff
// and by `kleron_task_status`. Main resolves it (specContext.ts); this file
// holds the shape and the prompt text, shared by both consumers.
// =============================================================================

/** Excerpt cap per section, so a long section never floods the prompt. */
export const SPEC_EXCERPT_LIMIT = 4000

/** One resolved section of a wiki doc. */
export interface SpecSectionContext {
  /** The cited `specRef` (`doc#H21`, `doc#^id`). */
  ref: string
  /** The wiki doc name to pass to `kleron_wiki_read` for the whole doc. */
  doc: string
  /** False when the doc or the anchor no longer resolves. */
  found: boolean
  /** Short title of the section (empty when not found). */
  title: string
  /** The section text, capped at {@link SPEC_EXCERPT_LIMIT}. */
  excerpt: string
  /** True when the excerpt was cut. */
  truncated: boolean
}

/** What a work card's agent gets about its spec. Every part is optional. */
export interface CardSpecContext {
  /** The card's own `specRef`, resolved. */
  spec?: SpecSectionContext
  /** The plan section of the planning card in `plannedFrom`. */
  plan?: SpecSectionContext & { taskId: string }
  /**
   * One-line marker for a linked ticket when the workstream is bound
   * (post-v1, spec section I). Never set yet; the prompt renders it when it is.
   */
  ticket?: string
}

/** Cap an excerpt at {@link SPEC_EXCERPT_LIMIT}. */
export function capExcerpt(text: string): { excerpt: string; truncated: boolean } {
  if (text.length <= SPEC_EXCERPT_LIMIT) return { excerpt: text, truncated: false }
  return { excerpt: text.slice(0, SPEC_EXCERPT_LIMIT).trimEnd(), truncated: true }
}

function sectionText(heading: string, s: SpecSectionContext): string {
  if (!s.found) {
    return [
      heading,
      `The card cites \`${s.ref}\`, which no longer resolves. Read the doc with \`kleron_wiki_read\` (name: "${s.doc}") to find the section.`
    ].join('\n')
  }
  const tail = s.truncated
    ? `[excerpt truncated — read the full doc with \`kleron_wiki_read\` (name: "${s.doc}")]`
    : `The full doc is available with \`kleron_wiki_read\` (name: "${s.doc}").`
  return [heading, `Cited: \`${s.ref}\` — ${s.title}`, '', s.excerpt, '', tail].join('\n')
}

/** The context as prompt markdown; empty when there is nothing to add. */
export function formatSpecContext(ctx: CardSpecContext | null | undefined): string {
  if (!ctx) return ''
  const parts: string[] = []
  if (ctx.ticket) parts.push(`## Linked ticket\n${ctx.ticket}`)
  if (ctx.spec) parts.push(sectionText('## Spec section', ctx.spec))
  if (ctx.plan) {
    parts.push(sectionText(`## Plan section (from planning card ${ctx.plan.taskId})`, ctx.plan))
  }
  return parts.join('\n\n')
}
