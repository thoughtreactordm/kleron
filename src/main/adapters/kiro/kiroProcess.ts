/**
 * One `kiro-cli acp` child process and its NDJSON ACP stream, on the shared
 * ACP plumbing (`../acp/acpProcess`). Electron-free so `KiroAcpSession` stays
 * reachable from vitest.
 */
import { redactAcpStderr, spawnAcpProcess, type AcpExit, type AcpProcess } from '../acp/acpProcess'

/** Locked by WS28-1: V3 engine, and the wrapper answers auth from its own store. */
export const KIRO_ACP_ARGV = ['acp', '--agent-engine=v3', '--auth-method=cli']

export type KiroExit = AcpExit
export type KiroProcess = AcpProcess

export const redactKiroStderr = redactAcpStderr

export function spawnKiroProcess(cwd: string, onStderrLine: (line: string) => void): KiroProcess {
  return spawnAcpProcess({ command: 'kiro-cli', args: KIRO_ACP_ARGV, cwd, onStderrLine })
}
