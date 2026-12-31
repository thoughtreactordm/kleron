// ollamaDisk - free space on the drive that holds Ollama's models.
import { existsSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'

/** The home of the user that Ollama's Linux install script runs its service as. */
const SERVICE_HOME = '/usr/share/ollama'

export function ollamaModelsDir(exists: (dir: string) => boolean = existsSync): string {
  if (process.env.OLLAMA_MODELS) return process.env.OLLAMA_MODELS
  const own = path.join(os.homedir(), '.ollama', 'models')
  if (process.platform !== 'linux' || exists(own)) return own
  // The models folder in there can be closed to other users, so its home is what shows it exists.
  return exists(SERVICE_HOME) ? path.join(SERVICE_HOME, '.ollama', 'models') : own
}

/** undefined when the drive can't be read. A folder that doesn't exist yet uses its parent. */
export async function ollamaDiskFreeBytes(
  dir: string = ollamaModelsDir()
): Promise<number | undefined> {
  let current = path.resolve(dir)
  for (;;) {
    try {
      const stats = await statfs(current)
      return stats.bavail * stats.bsize
    } catch {
      // missing folder: its parent is on the same drive
      const parent = path.dirname(current)
      if (parent === current) return undefined
      current = parent
    }
  }
}
