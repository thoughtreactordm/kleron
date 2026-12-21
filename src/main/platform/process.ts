import {
  spawn as cpSpawn,
  spawnSync as cpSpawnSync,
  execFile as cpExecFile,
  execFileSync as cpExecFileSync,
  type ChildProcess,
  type ChildProcessWithoutNullStreams
} from 'child_process'
import { promisify } from 'util'

export type { ChildProcess, ChildProcessWithoutNullStreams }

function withWindowsHide<T extends Record<string, unknown>>(
  options?: T
): T & { windowsHide: boolean } {
  return { windowsHide: true, ...options } as T & { windowsHide: boolean }
}

export const spawn: typeof cpSpawn = ((
  cmd: string,
  argsOrOptions?: readonly string[] | Record<string, unknown>,
  maybeOptions?: Record<string, unknown>
): ChildProcess => {
  if (Array.isArray(argsOrOptions)) {
    return cpSpawn(cmd, argsOrOptions, withWindowsHide(maybeOptions))
  }
  return cpSpawn(cmd, withWindowsHide(argsOrOptions as Record<string, unknown> | undefined))
}) as typeof cpSpawn

export const spawnSync: typeof cpSpawnSync = ((
  cmd: string,
  argsOrOptions?: readonly string[] | Record<string, unknown>,
  maybeOptions?: Record<string, unknown>
) => {
  if (Array.isArray(argsOrOptions)) {
    return cpSpawnSync(cmd, argsOrOptions, withWindowsHide(maybeOptions))
  }
  return cpSpawnSync(cmd, withWindowsHide(argsOrOptions as Record<string, unknown> | undefined))
}) as typeof cpSpawnSync

export const execFileSync: typeof cpExecFileSync = ((
  cmd: string,
  argsOrOptions?: readonly string[] | Record<string, unknown>,
  maybeOptions?: Record<string, unknown>
) => {
  if (Array.isArray(argsOrOptions)) {
    return cpExecFileSync(cmd, argsOrOptions, withWindowsHide(maybeOptions))
  }
  return cpExecFileSync(cmd, withWindowsHide(argsOrOptions as Record<string, unknown> | undefined))
}) as typeof cpExecFileSync

function execFileImpl(file: string, ...rest: unknown[]): ChildProcess {
  const trailing = rest[rest.length - 1]
  let cb:
    ((error: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void) | undefined
  if (typeof trailing === 'function') {
    cb = trailing as (error: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void
    rest = rest.slice(0, -1)
  }
  const args = Array.isArray(rest[0]) ? (rest[0] as readonly string[]) : []
  const optionsArg = Array.isArray(rest[0]) ? rest[1] : rest[0]
  const options = (
    typeof optionsArg === 'object' && optionsArg !== null ? optionsArg : {}
  ) as Record<string, unknown>
  const merged = withWindowsHide(options)
  return cpExecFile(
    file,
    args,
    merged,
    cb as
      ((error: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void) | undefined
  )
}

Object.defineProperty(execFileImpl, promisify.custom, {
  value: (
    file: string,
    ...rest: unknown[]
  ): Promise<{ stdout: string | Buffer; stderr: string | Buffer }> => {
    return new Promise<{ stdout: string | Buffer; stderr: string | Buffer }>((resolve, reject) => {
      execFileImpl(
        file,
        ...rest,
        (error: Error | null, stdout: string | Buffer, stderr: string | Buffer): void => {
          if (error) {
            Object.assign(error, { stdout, stderr })
            reject(error)
            return
          }
          resolve({ stdout, stderr })
        }
      )
    })
  }
})

export const execFile: typeof cpExecFile = execFileImpl as unknown as typeof cpExecFile
