// familiar/squad/jobBrief.ts — the prompt a job runs on (spec-familiar-squad
// §4, U16): the Familiar's playbook, then the card or message. Memory joins it
// in P2. The job chat shows it as the collapsed job brief (WS37-13).

import type { Familiar, Job } from '../../../shared/familiar/squad'

/** What the job is about: a board card, or a message to the Familiar. */
export type JobSubject =
  | { kind: 'card'; ref?: string; title: string; body: string }
  | { kind: 'message'; text: string }

/** The job brief, stored on the job and sent as its first prompt. */
export function jobBrief(familiar: Familiar, subject: JobSubject): string {
  const task =
    subject.kind === 'card'
      ? [
          `## The card${subject.ref ? ` ${subject.ref}` : ''}: ${subject.title}`,
          '',
          subject.body.trim() || '(The card has no description.)'
        ]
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
    '- You run unattended, in your own git worktree on your own branch. Nobody answers questions mid-job: decide, or stop and say what you need.',
    `- Push only your own \`${familiar.id}/*\` branches. Never push to main.`,
    '- When the work changes code, open a pull request and put its link in your last message.',
    "- Posting as the user (comments, issues, email), deleting (remote branches, cards, docs, files outside your worktree) and spending past the squad's allowance wait for the user: hand them back with `kleron_squad_ask` and carry on. Merging is theirs too, and your pull request already asks for it.",
    "- End with a short report: what you did, and what's left."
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
