import { spawnAcpProcess, type AcpProcess } from '../acp/acpProcess'

export const KIRO_V3_REQUIRED_MESSAGE = 'Kiro CLI is too old for ACP V3: run `kiro-cli update`.'

/** Locked: V3 engine, and the wrapper answers auth from its own store. */
const KIRO_ACP_ARGV = ['acp', '--agent-engine=v3', '--auth-method=cli']

/** One `kiro-cli acp` child process and its NDJSON ACP stream. */
export function spawnKiroProcess(
  cwd: string,
  onStderrLine: (line: string) => void,
  role = 'acp-kiro'
): AcpProcess {
  return spawnAcpProcess({
    command: 'kiro-cli',
    args: KIRO_ACP_ARGV,
    cwd,
    onStderrLine,
    containment: { role }
  })
}
