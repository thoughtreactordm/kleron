// familiar/squad/draftFamiliar.ts — New Familiar from a sentence (spec-familiar-squad
// R11, U19). The app, not a Familiar, drafts the domain file: one tool-less
// `writing` completion through Smart Routing. You review the draft and add it.
// Electron-free: the completion comes in from squadMain.

import {
  FAMILIAR_EYE_COLORS,
  FAMILIAR_FUR_COLORS,
  FAMILIAR_SPECIES_IDS
} from '../../../shared/familiar/avatar'
import type { Familiar, FamiliarDraftCheck } from '../../../shared/familiar/squad'
import { parse as parseFrontmatter } from '../../util/frontmatter'
import { builtInFile } from './builtIns'
import { parseFamiliarFile } from './familiarFile'

/** The squad as the draft must fit around it: who exists, and what they own. */
export interface DraftContext {
  familiars: readonly Pick<Familiar, 'id' | 'name' | 'outcome'>[]
  /** Built-in ids, removed or not: a new Familiar can't take one (U9's restore needs it). */
  reserved: readonly string[]
}

/** The prompt that drafts a domain file from your sentence. */
export function draftPrompt(sentence: string, ctx: DraftContext): string {
  const taken = [...new Set([...ctx.familiars.map((f) => f.id), ...ctx.reserved])]
  return [
    "Draft a Familiar's domain file for Kleron, a desktop app where Familiars are autonomous agents that each own one domain of the owner's work.",
    '',
    'The owner described the domain in a sentence:',
    '',
    `> ${sentence.trim().replace(/\n+/g, ' ')}`,
    '',
    'The squad already has these Familiars. Keep the new domain clear of theirs:',
    ...ctx.familiars.map((f) => `- ${f.name} (${f.id}): ${f.outcome}`),
    '',
    'Write the file exactly in this shape, with nothing before or after it:',
    '',
    '```',
    '---',
    'id: <lowercase letters, digits and dashes; the file name>',
    'name: <a short, friendly given name, not a job title>',
    'avatar: { species: <species>, color: <fur> }',
    "outcome: <one sentence: the outcome this Familiar owns, as 'Keeps …'>",
    'on: false',
    'triggers:',
    '  - agent-todo',
    "  - schedule: '<days> <HH:MM>'",
    '    section: <the name of the playbook section that schedule works>',
    'agent: null',
    '---',
    '# Playbook',
    '',
    '<one line on what the Familiar looks after>',
    '',
    '## <a section per kind of work, in plain prose and short lists>',
    '',
    '## Hand back when',
    '',
    '- <when it should stop and ask the owner>',
    '```',
    '',
    'Rules:',
    `- id must not be any of: ${taken.join(', ')}.`,
    `- species is one of: ${FAMILIAR_SPECIES_IDS.join(', ')}. color is one of: ${FAMILIAR_FUR_COLORS.join(', ')}. You may add \`accent: <${FAMILIAR_EYE_COLORS.join(' | ')}>\` inside the avatar braces.`,
    "- triggers: `agent-todo` when the domain takes cards from the board's Agent To Do column, with a `## Agent To Do cards` section saying which cards it takes; `agent-planning` only when the domain plans work (specs, projects), with a `## Agent Planning cards` section. Add at most two schedules, only for recurring work the domain needs. Days are `daily`, `weekdays`, or a comma list such as `mon` or `mon,thu`. Every schedule's `section` must name a `##` section of the playbook exactly.",
    '- Add the line `code: false` after `on: false` only when the domain never changes code or files: it only reads, reports and writes wiki docs.',
    "- The playbook is how the Familiar works its domain: what to do first, what good looks like, what to leave to the other Familiars. Write to the Familiar as 'you'. Keep it under 300 words.",
    '- No job titles, org charts or hierarchy: a Familiar owns an outcome, not a role.'
  ].join('\n')
}

/** The file inside a reply that wrapped it in a code fence or talked around it. */
export function fileFromReply(reply: string): string {
  const fenced = /```[a-z]*\r?\n(---[\s\S]*?)\r?\n```/.exec(reply)
  const text = fenced ? fenced[1] : reply
  const start = text.indexOf('---')
  return (start === -1 ? text : text.slice(start)).trim() + '\n'
}

/** Check a drafted or edited file the way the roster will load it, and where it would go. */
export function checkDraft(file: string, ctx: DraftContext): FamiliarDraftCheck {
  let id: unknown
  try {
    id = parseFrontmatter(file).data.id
  } catch (err) {
    // surfaced: returned as ok:false so the draft editor shows the YAML error
    return { ok: false, file, error: `the frontmatter isn't valid YAML: ${(err as Error).message}` }
  }
  if (typeof id !== 'string' || !id.trim()) return { ok: false, file, error: 'id is required' }
  const parsed = parseFamiliarFile(id.trim(), file)
  if (!parsed.ok) return { ok: false, file, error: parsed.error }
  const { familiar } = parsed
  if (ctx.reserved.includes(familiar.id) || builtInFile(familiar.id)) {
    return { ok: false, file, error: `${familiar.id} is a built-in's id. Pick another.` }
  }
  if (ctx.familiars.some((f) => f.id === familiar.id)) {
    return { ok: false, file, error: `${familiar.id}.md is already in the squad. Pick another id.` }
  }
  return { ok: true, file, familiar }
}
