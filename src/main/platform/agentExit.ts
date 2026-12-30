export interface AgentProcessExit {
  code: number | null
  signal: string | null
  stderr: boolean
  /** The memory limit was checked and did not end it. */
  oomRuledOut: boolean
}

/**
 * Whether an agent's process crashed or was killed, with nothing else to blame. A CLI that gives up
 * over a limit or a sign-in says so on stderr, and an unexplained SIGKILL can be the system running
 * out of memory. Those would happen again, so they don't count.
 */
export function diedUnexpectedly({ code, signal, stderr, oomRuledOut }: AgentProcessExit): boolean {
  if ((signal === 'SIGKILL' || code === 137) && !oomRuledOut) return false
  return !!signal || (!!code && !stderr)
}
