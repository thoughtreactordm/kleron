// familiar/squad/jobBrief.ts — the prompt a job runs on (spec-familiar-squad
// §4, U16): the Familiar's playbook, then the card, message or schedule slot. Memory joins it
// in P2. The job chat shows it as the collapsed job brief (WS37-13).

import { HANDOFF_MAX_DEPTH, type Familiar, type Job } from '../../../shared/familiar/squad'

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
    }
  | { kind: 'message'; text: string }
  | { kind: 'schedule'; schedule: string; section?: string; space: string }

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
    'Report what you found in your last message. Open a pull request only if you changed code.'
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

function codeRules(familiar: Familiar, base?: string): string[] {
  const unattended =
    '- You run unattended, in your own git worktree on your own branch. Nobody answers questions mid-job: decide, or stop and say what you need.'
  if (base) {
    return [
      unattended,
      `- Your branch was cut from \`${base}\`, this workstream's integration branch, and your work lands there. Commit it on your branch: don't push, don't open a pull request, and don't merge, whatever your playbook says about pull requests. When you finish, Kleron fast-forwards \`${base}\` to your branch.`,
      '- Leave nothing uncommitted: work left out of a commit is left behind.'
    ]
  }
  return [
    unattended,
    `- Push only your own \`${familiar.id}/*\` branches. Never push to main.`,
    '- When the work changes code, open a pull request and put its link in your last message.'
  ]
}

/** A Familiar whose file says `code: false` (R35): it reads, and reports. */
const READ_ONLY_RULES = [
  '- You run unattended. Nobody answers questions mid-job: decide, or stop and say what you need.',
  '- You never change code or files: Kleron refuses every write. Read the repo, its history and pull requests, the board and the wiki. Write only wiki docs, with the Kleron wiki tools, when your playbook says to.',
  '- Your last message is what the owner sees in your thread when the job ends, so put your result there, ready to read: not a report of what you did.'
]

/** The job brief, stored on the job and sent as its first prompt. */
export function jobBrief(familiar: Familiar, subject: JobSubject): string {
  const base = subject.kind === 'card' ? subject.base : undefined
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
        : ['## The message', '', subject.text.trim()]
  return [
    `# Job brief`,
    '',
    `You are ${familiar.name}, a Familiar in the user's squad. Your domain's outcome: ${familiar.outcome}`,
    '',
    '## Playbook',
    '',
    familiar.playbook.trim() || '(No playbook yet.)',
    '',
    ...task,
    '',
    '## How this job runs',
    '',
    ...(familiar.code === false ? READ_ONLY_RULES : codeRules(familiar, base)),
    "- Work you find for another domain goes on the board, never to another Familiar: file it with `kleron_squad_file_card`, with the context its job needs in the body. Routing picks who takes it, so don't name anyone. There is no one to ask mid-job: read the board, the wiki, PRs and other jobs' chats instead.",
    `- Posting as the user (comments, issues, email), deleting (remote branches, cards, docs, files outside your worktree) and spending past the squad's allowance wait for the user: hand them back with \`kleron_squad_ask\` and carry on. ${merging}`,
    ...(familiar.code === false
      ? []
      : ["- End with a short report: what you did, and what's left."])
  ].join('\n')
}

/**
 * The prompt for a job's next attempt. One that ran before (cut off by a quit,
 * a pause or a failed turn) picks up in the same worktree, told where it got to.
 */
export function jobPrompt(job: Job): string {
  if (!job.startedAt) return job.brief
  const where = job.checkpoint?.summary.trim()
  return [
    job.brief,
    '',
    '## Picking back up',
    '',
    'This job stopped before it finished. Your worktree and branch are as you left them: check `git status` and `git log` there before carrying on.',
    ...(where ? ['', 'Where it got to:', '', where] : []),
    ...(job.hint?.trim()
      ? ['', "It got stuck, and the user's hint for this attempt is:", '', job.hint.trim()]
      : [])
  ].join('\n')
}
