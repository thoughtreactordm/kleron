import fs from 'fs/promises'
import path from 'path'
import { ulid } from 'ulid'

/**
 * Write `content` to a temp file beside `filePath`, then rename it into place,
 * so a reader never sees a half-written file. Creates the folder if needed.
 */
export async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath)
  await fs.mkdir(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${ulid()}.tmp`)
  await fs.writeFile(tmp, content, 'utf8')
  try {
    await fs.rename(tmp, filePath)
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {
      // best effort: the rename error below is the one the caller needs
    })
    throw err
  }
}
