// checks.ts — kleron_run_checks (spec-spec-to-ship §v1 F, K26, WS43-11).
//
// Runs the project's checks (.kleron/checks.json) in the caller's worktree, or
// the checkout, and hands back the digest and a pass or fail per check, never
// raw output. Agent CLIs drop a tool call after ~60s, so a long run returns its
// runId while it goes on, and the caller waits on it with a second call.

import { z } from 'zod'
import { SHARED_CHECKOUT_LABEL, type CheckRun } from '../../shared/checks'
import { checkRunner, checkoutDirOf } from '../services/checks'
import { defineTool, errMessage, HUB_NEEDS_SPACE, textResult, toolRoot } from './core'
import { gateChecks } from './gate'
import { resolveBoundTaskId } from './conversation'

/** How long one call waits on the run: under the ~60s an agent CLI gives a tool call. */
const WAIT_MS = 45_000

const KEEP_WAITING =
  'Still running; nothing has failed yet. Call kleron_run_checks again with this runId to ' +
  'keep waiting. Do not run the checks in your shell.'

const QUEUED_WAITING =
  'Queued behind another check run in this folder. Call kleron_run_checks again with this runId to ' +
  'keep waiting. Do not run the checks in your shell.'

/** What the caller sees of a run: the status per check, and the digest on a fail. */
function runResult(run: CheckRun): string {
  return JSON.stringify({
    runId: run.id,
    status: run.status,
    checks: run.results.map((r) => ({ name: r.name, status: r.status })),
    ...(run.status === 'running' && { note: KEEP_WAITING }),
    ...(run.status === 'queued' && { note: QUEUED_WAITING }),
    ...(run.status === 'failed' && run.digest && { digest: run.digest }),
    ...(run.sharedCheckout && { checkout: SHARED_CHECKOUT_LABEL })
  })
}

export const runChecks = defineTool({
  name: 'kleron_run_checks',
  description:
    "Run this project's checks (typecheck, lint, tests from .kleron/checks.json) in your " +
    'worktree and get back a pass or fail per check, plus a short digest of what failed ' +
    '(file:line and the first error). Use this instead of running test suites, linters or ' +
    'type checkers in your shell: you never see raw output, only the digest. A run that ' +
    'takes longer than ~45s returns { runId, status: "running" | "queued" }; call again with ' +
    'that runId to keep waiting. If another run is already active in this folder, this run ' +
    'queues behind it in FIFO order.',
  inputSchema: {
    checks: z
      .array(z.string())
      .optional()
      .describe('Run only these checks, by their name in checks.json. Leave out to run them all'),
    stage: z
      .enum(['verify'])
      .optional()
      .describe('Which stage\'s checks to run. Only "verify" for now, the default'),
    runId: z
      .string()
      .optional()
      .describe('Keep waiting on a run an earlier call returned as still running')
  },
  gate: gateChecks,
  async handler({ checks, stage, runId }, ctx) {
    const pmRoot = toolRoot(ctx)
    if (!pmRoot) return textResult(HUB_NEEDS_SPACE, true)
    if (runId) {
      const run = await checkRunner.wait(pmRoot, runId, WAIT_MS)
      return run ? textResult(runResult(run)) : textResult(`No check run "${runId}".`, true)
    }
    const dir = ctx.cwd ?? checkoutDirOf(pmRoot)
    let handle: ReturnType<typeof checkRunner.start>
    try {
      handle = checkRunner.start({
        dir,
        pmRoot,
        cardId: resolveBoundTaskId(ctx),
        stage,
        only: checks,
        conversationId: ctx.conversationId,
        trigger: 'tool'
      })
    } catch (err) {
      // surfaced: no checks.json, an unknown check name, or the app quitting
      return textResult(errMessage(err), true)
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<null>((resolve) => (timer = setTimeout(resolve, WAIT_MS, null)))
    try {
      const run = await Promise.race([handle.done, timedOut])
      if (run) return textResult(runResult(run))
    } catch (err) {
      return textResult(errMessage(err), true)
    } finally {
      clearTimeout(timer)
    }
    // Still going: a late rejection only means the app quit under it.
    handle.done.catch((err) => console.warn('[checks] run ended without a record', { dir }, err))
    const live = checkRunner.getRun(pmRoot, handle.runId)
    return live
      ? textResult(runResult(live))
      : textResult('The check run ended without a record.', true)
  }
})
