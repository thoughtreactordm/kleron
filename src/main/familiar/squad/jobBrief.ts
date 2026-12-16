// familiar/squad/jobBrief.ts — the prompt a job runs on (spec-familiar-squad
// §4, U16): the Familiar's playbook, then the card, message or schedule slot.
// Its memory lines and the end-of-job memory nudge join it when the job first
// launches (§9, U24–U26). The job chat shows it as the collapsed job brief (WS37-13).

import {
  HANDOFF_MAX_DEPTH,
  type Familiar,
  type Job,
  type SquadMemoryEntry
} from '../../../shared/familiar/squad'
import {
  FAMILIAR_LIBRARY_INDEX_CAP,
  type FamiliarLibraryIndex
} from '../../../shared/familiar/library'

/** Where a hand-off card came from (R34): who filed it, from what, and where that job had got to. */
export interface JobOrigin {
  /** The filing Familiar's name. */
  by: string
  from: string
  summary?: string
  depth: number
}

/** What the job is about: a board card, a message to the Familiar, or a schedule slot. */
export type JobSubject =
  | {
      kind: 'card'
      ref?: string
      title: string
      body: string
      origin?: JobOrigin
      /** The workstream's integration branch: the job is cut from it and lands on it. */
      base?: string
      /** Whether the space has `.kleron/checks.json` verify checks (SH2). */
      hasChecks?: boolean
    }
  | { kind: 'message'; text: string }
  | { kind: 'schedule'; schedule: string; section?: string; space: string }
  /** Orin's morning pass as the cross-space brief (U34): one Hub job for every space. */
  | { kind: 'brief'; schedule: string; section: string }

/** The playbook section card jobs work, by convention (`draftFamiliar` asks for it). */
export const CARD_SECTION = 'Agent To Do cards'

/** The playbook section every job keeps: when to stop and hand back. */
export const HAND_BACK_SECTION = 'Hand back when'

interface PlaybookSection {
  name: string
  text: string
}

/** The playbook's text before its first `##`, and each `##` section after it. */
function splitPlaybook(playbook: string): { intro: string; sections: PlaybookSection[] } {
  // The brief already heads it "## Playbook": drop the file's own `# Playbook`.
  const body = playbook.trim().replace(/^# Playbook[ \t]*(\r?\n|$)/, '')
  const parts = body.split(/^(?=## )/m)
  const intro = parts[0].startsWith('## ') ? '' : (parts.shift() ?? '')
  return {
    intro: intro.trim(),
    sections: parts.map((text) => ({
      name: /^## (.*)/.exec(text)?.[1].trim() ?? '',
      text: text.trim()
    }))
  }
}

const sameName = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The part of the playbook this job works: a card job leaves out the sections
 * its schedules work; a scheduled job keeps only its own section and "Hand
 * back when"; a message keeps it all. Sections are demoted to `###` so they
 * read as the playbook's, not the brief's. A slot whose section isn't in the
 * playbook gets the whole playbook rather than none.
 */
export function playbookFor(familiar: Familiar, subject: JobSubject): string {
  const { intro, sections } = splitPlaybook(familiar.playbook)
  let keep: PlaybookSection[] = sections
  if (subject.kind === 'card') {
    const scheduled = familiar.triggers.flatMap((t) =>
      typeof t === 'object' && t.section ? [t.section] : []
    )
    keep = sections.filter((s) => !scheduled.some((name) => sameName(name, s.name)))
  } else if (subject.kind === 'schedule' || subject.kind === 'brief') {
    const own = subject.section
    if (own && sections.some((s) => sameName(s.name, own))) {
      keep = sections.filter((s) => sameName(s.name, own) || sameName(s.name, HAND_BACK_SECTION))
    } else if (!own) {
      keep = sections.filter((s) => !sameName(s.name, CARD_SECTION))
    }
  }
  return [intro, ...keep.map((s) => s.text.replace(/^## /gm, '### '))].filter(Boolean).join('\n\n')
}

/** A scheduled job's task (WS37-18): its playbook section, in this one space. */
function scheduleSection(s: Extract<JobSubject, { kind: 'schedule' }>): string[] {
  return [
    `## Scheduled: ${s.section ?? 'your scheduled work'} (${s.schedule})`,
    '',
    s.section
      ? `It's time for the "${s.section}" part of your playbook. Work it now.`
      : "It's time for your scheduled work. Do what your playbook says for this schedule.",
    '',
    `This job covers the space ${s.space} only: each open space gets its own job for this slot.`,
    'Share what you found in your last message as a short note to a teammate. Open a pull request only if you changed code.'
  ]
}

/**
 * The brief job's task (U34, U35): every space at once, from the Hub, and a
 * last message in two parts only, which Kleron pins and posts as it stands.
 */
function briefSection(s: Extract<JobSubject, { kind: 'brief' }>): string[] {
  return [
    `## Scheduled: ${s.section} (${s.schedule})`,
    '',
    `It's time for the "${s.section}" part of your playbook. This job runs in the Hub, not in a space, and covers every space at once: there is one brief, not one per space.`,
    '',
    "- Read each space's board, its pull requests and the last day of its job chats with the Kleron tools, passing `space` on every call. `kleron_spaces_list` lists the spaces. Cold spaces are read from disk: never dispatch to one or open it.",
    '- "What the squad saw" below is Kleron\'s own record of the squad\'s asks and jobs across every space. Start from it, and add what the boards and PRs show (a card that moved, a PR someone else opened).',
    '- Your last message is the brief. Kleron posts it as it stands to your thread, pins it in the Hub and sends it to Discord, so write nothing else in it: no preamble, no report of what you did.',
    '',
    'The brief has two parts, and only these two:',
    '',
    "1. `## Needs you`: what waits on the user across every space, blocking first, then oldest first. One line each, naming the space. A board move you'd propose (a merged card still open, a stale card, a card with no acceptance criteria) goes here too, as one line.",
    '2. `## Overnight`: pull requests opened, cards done and jobs stuck since the last brief. One line each, naming the space, with a link: the PR, else the card as `[<id>](kleron://card/<id>)`.',
    '',
    'No suggested picks and no spend line. A part with nothing in it says so in one line.'
  ]
}

/** The receiving job's view of the job that filed its card (R34). */
function originSection(origin: JobOrigin): string[] {
  const summary = origin.summary?.trim()
  return [
    '## Where this card came from',
    '',
    `${origin.by} filed it while working ${origin.from}.` +
      (summary ? ' Where that job had got to:' : ' That job left no checkpoint yet.'),
    ...(summary ? ['', summary] : []),
    '',
    `For more, read that job's chat, the board, the wiki and its PRs. Don't message ${origin.by}: Familiars share work, not messages.`,
    ...(origin.depth >= HANDOFF_MAX_DEPTH
      ? [
          '',
          'This card is a hand-off, and hand-offs go one deep: a card you file from this job waits for the user before it reaches Agent To Do.'
        ]
      : [])
  ]
}

const CHECKS_FIRST_RULE =
  '- Do not run project-wide lint, typecheck, or test suites at the end of your turn: Kleron runs .kleron/checks.json automatically when your card enters In Review and will return any failures to you to fix.'

/** Shared conversational-voice rule for Familiar job updates and thread replies (spec-familiar-polish-2 FP1). */
export const CONVERSATIONAL_VOICE_GUIDANCE =
  'Write in concise, natural first-person prose as a teammate catching the owner up (usually 2–4 plain sentences leading with what happened, what you found, or what needs a call). Skip `# Summary` banners, boilerplate `Status: Done` headers, and repeating card titles verbatim.'

function codeRules(familiar: Familiar, base?: string, hasChecks?: boolean): string[] {
  const unattended =
    '- You run unattended, in your own git worktree on your own branch. Nobody answers questions mid-job: decide, or stop and say what you need.'
  const checks = hasChecks ? [CHECKS_FIRST_RULE] : []
  const closing = `- Your last message appears directly in your thread when the job finishes. ${CONVERSATIONAL_VOICE_GUIDANCE}`
  if (base) {
    return [
      unattended,
      `- Your branch was cut from \`${base}\`, this workstream's integration branch. Commit your work on your branch: don't push, don't open a pull request, and don't merge, whatever your playbook says about pull requests. When you finish, Kleron moves the card to In Review and runs checks on your branch.`,
      '- Leave nothing uncommitted: work left out of a commit is left behind.',
      ...checks,
      closing
    ]
  }
  return [
    unattended,
    `- Push only your own \`${familiar.id}/*\` branches. Never push to main.`,
    '- When the work changes code, open a pull request and put its link in your last message.',
    ...checks,
    closing
  ]
}

/** A Familiar whose file says `code: false` (R35): it reads, and reports. */
const READ_ONLY_RULES = [
  '- You run unattended. Nobody answers questions mid-job: decide, or stop and say what you need.',
  '- You never change code or files: Kleron refuses every write. Read the repo, its history and pull requests, the board and the wiki. Write only wiki docs, with the Kleron wiki tools, when your playbook says to.',
  `- Your last message is what the owner sees in your thread when the job ends. ${CONVERSATIONAL_VOICE_GUIDANCE}`
]

/** A Hub job (the brief): no worktree, no space, and it only reads (U34). */
const HUB_JOB_RULES = [
  '- You run unattended, in a Hub chat: no space, no worktree and no branch. Nobody answers questions mid-job: decide, or say in your last message what you need.',
  '- You never change code or files: Kleron refuses every write. Read the boards, the wiki, pull requests and job chats across the spaces. Propose board moves in your last message rather than make them.',
  `- ${CONVERSATIONAL_VOICE_GUIDANCE}`,
  '- If the owner replies here after the brief and asks for a change, start a job in that space with kleron_squad_start_job (the space, and what to do), and confirm in one short conversational line. A space note takes "space" on kleron_squad_remember.'
]

/** The job brief, stored on the job and sent as its first prompt. */
export function jobBrief(familiar: Familiar, subject: JobSubject): string {
  const base = subject.kind === 'card' ? subject.base : undefined
  const hasChecks = subject.kind === 'card' ? subject.hasChecks : undefined
  const merging = base
    ? `Merging anywhere but \`${base}\` is theirs too.`
    : 'Merging is theirs too, and your pull request already asks for it.'
  const task =
    subject.kind === 'card'
      ? [
          `## The card${subject.ref ? ` ${subject.ref}` : ''}: ${subject.title}`,
          '',
          subject.body.trim() || '(The card has no description.)',
          ...(subject.origin ? ['', ...originSection(subject.origin)] : [])
        ]
      : subject.kind === 'schedule'
        ? scheduleSection(subject)
        : subject.kind === 'brief'
          ? briefSection(subject)
          : ['## The message', '', subject.text.trim()]
  const hub = subject.kind === 'brief'
  const rules = hub
    ? HUB_JOB_RULES
    : familiar.code === false
      ? READ_ONLY_RULES
      : codeRules(familiar, base, hasChecks)
  return [
    `# Job brief`,
    '',
    `You are ${familiar.name}, a Familiar in the user's squad. Your domain's outcome: ${familiar.outcome}`,
    '',
    '## Playbook',
    '',
    playbookFor(familiar, subject) || '(No playbook yet.)',
    '',
    ...task,
    '',
    '## How this job runs',
    '',
    ...rules,
    ...(hub
      ? [
          // The Hub refuses the job tools that need a space: say it in the brief instead.
          "- Work you find for another domain, and anything only the user can do, goes in the brief under Needs you. From the Hub you can't file cards or asks."
        ]
      : [
          "- Work you find for another domain goes on the board, never to another Familiar: file it with `kleron_squad_file_card`, with the context its job needs in the body. Routing picks who takes it, so don't name anyone. There is no one to ask mid-job: read the board, the wiki, PRs and other jobs' chats instead.",
          `- Posting as the user (comments, issues, email), deleting (remote branches, cards, docs, files outside your worktree) and spending past the squad's allowance wait for the user: hand them back with \`kleron_squad_ask\` and carry on. ${merging}`
        ])
  ].join('\n')
}

// ── Memory (§9, U24–U26, U28) ───────────────────────────────────────────────

/** About 1.5k tokens of memory lines (U25), at roughly four characters a token. */
export const MEMORY_BRIEF_CHARS = 6_000

/** A Familiar's own note unused for this many of its jobs is offered for retirement (U26). */
export const MEMORY_UNUSED_JOBS = 20

const RECALL_LINE =
  "One line per note: `id · type · summary`. When one bears on what you're doing, read the " +
  'full note with `kleron_squad_recall` and its id.'

/**
 * The entries as `id · type · summary` lines, in the order given, until about
 * 1.5k tokens: the rest are counted in `cut`, not listed. `spaceName` labels a
 * space's entry, for a reader that spans spaces (a thread).
 */
export function memoryLines(
  entries: readonly SquadMemoryEntry[],
  spaceName?: (spaceId: string) => string,
  budget = MEMORY_BRIEF_CHARS
): { lines: string[]; cut: number } {
  const lines: string[] = []
  let used = 0
  for (const e of entries) {
    const where = spaceName && e.scope.kind === 'space' ? ` (${spaceName(e.scope.spaceId)})` : ''
    const line = `- ${e.id} · ${e.type} · ${e.summary}${where}`
    if (used + line.length + 1 > budget) break
    lines.push(line)
    used += line.length + 1
  }
  return { lines, cut: entries.length - lines.length }
}

/** How many entries didn't fit, said once. */
function cutLine(cut: number): string[] {
  if (!cut) return []
  const notes = cut === 1 ? 'note matches' : 'notes match'
  return ['', `${cut} more ${notes} but didn't fit here.`]
}

/** A job's memory: its matched entries, its own notes long unused, and its Library index. */
export interface JobMemory {
  /** The entries the job matched (`matchMemory`), in brief order. */
  matched: readonly SquadMemoryEntry[]
  /** The Familiar's own notes unused for {@link MEMORY_UNUSED_JOBS} or more of its jobs. */
  unused: readonly SquadMemoryEntry[]
  /** Compact index of docs & artifacts the Familiar manages (FP4 §6.3). */
  library?: FamiliarLibraryIndex
  /** Optional space id → display name resolver for space-scoped Library entries. */
  spaceName?: (spaceId: string) => string
}

/**
 * Compact `## Your Library (N items)` section (spec-familiar-polish-2 §6.3):
 * lists title and key only for the top 15 pinned/recent items so a Familiar
 * updates existing docs in place instead of creating duplicates.
 */
export function libraryIndexSection(
  library: FamiliarLibraryIndex | undefined,
  spaceName?: (spaceId: string) => string
): string[] {
  if (!library || library.total === 0 || library.items.length === 0) return []
  const shown = library.items.slice(0, FAMILIAR_LIBRARY_INDEX_CAP)
  const noun = library.total === 1 ? 'item' : 'items'
  const lines = shown.map((item) => {
    const pin = item.pinned ? '★ ' : ''
    const where =
      item.scope === 'space' && item.spaceId
        ? `${spaceName ? spaceName(item.spaceId) : item.spaceId} · `
        : 'personal · '
    return `- ${pin}${item.title} (\`${item.refKey}\` · ${where}${item.kind})`
  })
  const more = library.total - shown.length
  return [
    `## Your Library (${library.total} ${noun})`,
    '',
    'Docs and artifacts you manage. Pass an existing `refKey` to `kleron_familiar_library_save` to update it in place instead of creating a duplicate.',
    '',
    ...lines,
    ...(more > 0
      ? ['', `(+${more} more — call \`kleron_familiar_library_list\` to browse all)`]
      : [])
  ]
}

/** The brief's Memory section (U25): nothing when nothing matched. */
function memorySection(matched: readonly SquadMemoryEntry[]): string[] {
  if (!matched.length) return []
  const { lines, cut } = memoryLines(matched)
  return [
    '## Memory',
    '',
    `What the squad remembers that bears on this job. ${RECALL_LINE}`,
    '',
    ...lines,
    ...cutLine(cut)
  ]
}

/**
 * What a Familiar is told about writing memory, in a job or its thread (U24,
 * §9): one thing per note, and never a copy of the repo's own conventions.
 * `propose` is where a harness-memory edit is proposed.
 */
export function rememberRules(propose: string): string[] {
  return [
    "- Keep what you'd want to know next time with `kleron_squad_remember`: a preference, a fact or a lesson, one per note. Update a note you already have rather than add a near-copy. What the owner asks of any Familiar working in a space is a `space` note.",
    "- Never copy into squad memory what `AGENTS.md`, `CLAUDE.md` or your CLI's own memory already say: they load in every job. A repo convention they don't say yet belongs in them: propose that edit " +
      propose +
      '.'
  ]
}

/** The end-of-job nudge (U24, U26): remember what you learned, and retire what went unused. */
function nudgeSection(unused: readonly SquadMemoryEntry[]): string[] {
  const { lines, cut } = memoryLines(unused)
  return [
    '## Before you finish',
    '',
    ...rememberRules('in your last message'),
    ...(lines.length
      ? [
          `- These notes of yours went unused for ${MEMORY_UNUSED_JOBS} or more of your jobs. Merge each into another note or retire it with \`kleron_squad_remember\`, unless it still earns its place. It's yours to decide: don't ask.`,
          '',
          ...lines,
          ...cutLine(cut)
        ]
      : [])
  ]
}

/**
 * The brief with its memory (U25), Library index (FP4 §6.3), and the end-of-job
 * nudge (U24, U26): Memory and Your Library go before "How this job runs", the
 * nudge at the end.
 */
export function withMemory(brief: string, memory: JobMemory): string {
  const withMem = withSection(brief, memorySection(memory.matched))
  const withLib = withSection(withMem, libraryIndexSection(memory.library, memory.spaceName))
  const nudge = ['', ...nudgeSection(memory.unused)].join('\n')
  return withLib + '\n' + nudge
}

/**
 * The brief with a section joined before "How this job runs": its memory, or
 * the brief job's facts.
 */
export function withSection(brief: string, section: readonly string[]): string {
  if (!section.length) return brief
  const at = brief.indexOf('\n## How this job runs')
  const block = '\n' + section.join('\n') + '\n'
  return at === -1 ? brief + block : brief.slice(0, at) + block + brief.slice(at)
}

/**
 * The prompt for a job's next attempt. Check/CI failures get a dedicated
 * `## Checks failed` section with the full digest (SH10, SH11); other resumed
 * attempts (cut off by a quit, a pause or a failed turn) pick up in the same
 * worktree, told where they got to.
 */
export function jobPrompt(job: Job): string {
  if (job.verifyFailure) {
    const { digest, source, sha } = job.verifyFailure
    const isCi = source === 'github-ci'
    const what = isCi
      ? `GitHub Actions CI failed on your pull request${sha ? ` (commit \`${sha.slice(0, 7)}\`)` : ''}.`
      : "Kleron's local checks (`.kleron/checks.json`) failed when this card entered In Review."
    const finishAction = job.base
      ? 'commit your fixes on your branch (do not push or open a PR)'
      : 'commit and push your fixes to your branch'
    const hint = job.hint?.trim()
    return [
      job.brief,
      '',
      '## Checks failed',
      '',
      what,
      '',
      job.worktree
        ? `Your worktree and branch are as you left them. Inspect the errors below, fix them in your worktree, ${finishAction}, and finish your reply so Kleron moves the card back to In Review and re-runs checks.`
        : `Inspect the errors below, fix them, ${finishAction}, and finish your reply so Kleron moves the card back to In Review and re-runs checks.`,
      '',
      digest.trim(),
      ...(hint ? ['', "It got stuck, and the user's hint for this attempt is:", '', hint] : [])
    ].join('\n')
  }
  if (!job.startedAt) return job.brief
  const where = job.checkpoint?.summary.trim()
  return [
    job.brief,
    '',
    '## Picking back up',
    '',
    job.worktree
      ? 'This job stopped before it finished. Your worktree and branch are as you left them: check `git status` and `git log` there before carrying on.'
      : 'This job stopped before it finished. Start again from the brief above.',
    ...(where ? ['', 'Where it got to:', '', where] : []),
    ...(job.hint?.trim()
      ? ['', "It got stuck, and the user's hint for this attempt is:", '', job.hint.trim()]
      : [])
  ].join('\n')
}
