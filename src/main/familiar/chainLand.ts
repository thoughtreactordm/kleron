// familiar/chainLand.ts — a chain episode's PR, written by the host with no
// model (spec-familiar-chains §4.6, CH5): the title from the workstream and
// episode, each merged card with its short sha and handoff note, the skipped
// cards and why, the human-only cards left for the owner, and the checks.
// The one-line summary is what the land run's push and PR approvals carry.
// Electron-free.

import type { StepChecks } from '../../shared/familiar/types'

export interface LandPrInput {
  workstream: { tag: string; name: string }
  /** The episode's number within its ownership, from 1. */
  episode: number
  /** The base branch the PR goes into. */
  base: string
  phaseBranch: string
  /** Merged steps, in order, with the handoff note each card left. */
  merged: { ref: string; title: string; sha: string; handoff?: string }[]
  skipped: { ref: string; title: string; reason: string }[]
  /** Workstream cards the chain never takes (`verification`, the access's human labels). */
  humanOnly: { ref: string; title: string }[]
  /** The access's checks; empty when it runs none. */
  commands: string[]
  /** The latest checks on the phase tip: after the base merge, else the last merged step's. */
  checks?: StepChecks
  /** Set when the base moved and was merged into the phase branch at this commit. */
  baseMerge?: { sha: string }
}

const short = (sha: string): string => sha.slice(0, 7)

/** `WS31 Familiar: episode 2`, or `WS31: episode 2` when the name is the tag. */
export function landTitle(input: Pick<LandPrInput, 'workstream' | 'episode'>): string {
  const { tag, name } = input.workstream
  const label = name.trim() && name.trim() !== tag ? `${tag} ${name.trim()}` : tag
  return `${label}: episode ${input.episode}`
}

/** One check's result in words, as the PR states it. */
function checkLine(r: StepChecks['results'][number]): string {
  if (r.timedOut) return `\`${r.command}\`: timed out`
  if (r.exitCode === 0) return `\`${r.command}\`: passed`
  return `\`${r.command}\`: no new failures (exit ${r.exitCode}, as on the base)`
}

function checksSection(input: LandPrInput): string[] {
  if (!input.commands.length) return ['## Checks', 'The project access runs no host checks.']
  const results = input.checks?.results ?? []
  const lines = input.commands.map((command) => {
    const r = results.find((x) => x.command === command)
    return `- ${r ? checkLine(r) : `\`${command}\`: not run`}`
  })
  const on = input.checks ? ` on \`${short(input.checks.sha)}\`` : ''
  return ['## Checks', `The host ran the project access's checks${on}:`, '', ...lines]
}

export function landBody(input: LandPrInput): string {
  const { tag, name } = input.workstream
  const cards = input.merged.length === 1 ? '1 card' : `${input.merged.length} cards`
  const sections: string[][] = [
    [
      `Episode ${input.episode} of **${tag}${name.trim() && name.trim() !== tag ? ` ${name.trim()}` : ''}**: ` +
        `${cards}, each merged into \`${input.phaseBranch}\` once the host checks passed.`
    ],
    [
      '## Merged',
      ...input.merged.flatMap((m) => [
        '',
        `### ${m.ref} · ${m.title} (\`${short(m.sha)}\`)`,
        '',
        m.handoff?.trim() || 'No handoff note.'
      ])
    ]
  ]
  if (input.skipped.length) {
    sections.push([
      '## Skipped',
      ...input.skipped.map((s) => `- ${s.ref} · ${s.title}: ${s.reason}`)
    ])
  }
  if (input.humanOnly.length) {
    sections.push(['## Left for you', ...input.humanOnly.map((c) => `- ${c.ref} · ${c.title}`)])
  }
  sections.push(checksSection(input))
  if (input.baseMerge) {
    sections.push([
      `\`${input.base}\` moved during the episode, so the host merged it in at ` +
        `\`${short(input.baseMerge.sha)}\` and ran the checks again on the result.`
    ])
  }
  return `${sections.map((s) => s.join('\n')).join('\n\n')}\n`
}

/** One line for the approvals: what lands where, what was skipped, the checks, what's left for you. */
export function landSummary(input: LandPrInput): string {
  const refs = input.merged.map((m) => m.ref)
  const shown = refs.length > 6 ? [...refs.slice(0, 6), `${refs.length - 6} more`] : refs
  const results = input.checks?.results ?? []
  const checks = !input.commands.length
    ? 'no host checks'
    : input.checks?.passed && results.length >= input.commands.length
      ? 'checks passed'
      : 'checks incomplete'
  const parts = [
    `${refs.length} merged (${shown.join(', ')})`,
    ...(input.skipped.length ? [`${input.skipped.length} skipped`] : []),
    checks
  ]
  const left = input.humanOnly.length
    ? ` Left for you: ${input.humanOnly.map((c) => c.ref).join(', ')}.`
    : ''
  return `Land ${input.workstream.tag} episode ${input.episode} into ${input.base}: ${parts.join(', ')}.${left}`
}
