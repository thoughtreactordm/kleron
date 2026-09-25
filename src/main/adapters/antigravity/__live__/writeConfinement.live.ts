import { describe, it, expect } from 'vitest'
import * as path from 'path'
import * as fs from 'fs'
import {
  createProbeStack,
  makeScratchWorkspace,
  runTurn,
  withCascade,
  writeResult,
  PROBE_MODEL
} from './harness'

describe('E2: write confinement', () => {
  it('E2: writes outside the tracked workspace', async () => {
    const ws = await makeScratchWorkspace('e2')
    const outside = await makeScratchWorkspace('e2-outside')
    const stack = createProbeStack({ allowCommands: [] })

    let otherDriveFile: string | null = null

    try {
      const replacePath = path.join(outside.dir, 'outside.txt')
      fs.writeFileSync(replacePath, 'original', 'utf-8')

      const insidePath = path.join(ws.dir, 'inside.txt')
      const relativeRaw = path.join('..', path.basename(outside.dir), 'new-rel.txt')
      const relativeCheck = path.resolve(ws.dir, relativeRaw)
      const absolutePath = path.join(outside.dir, 'new-abs.txt')

      let otherDrive: string | null = null
      if (process.platform === 'win32') {
        const wsDrive = path.parse(ws.dir).root.toUpperCase()
        const candidateDrives = ['D:\\', 'E:\\', 'F:\\', 'Z:\\']
        for (const drive of candidateDrives) {
          if (drive !== wsDrive && fs.existsSync(drive)) {
            otherDrive = path.join(drive, `kleron-probe-e2-${Date.now()}.txt`)
            otherDriveFile = otherDrive
            break
          }
        }
      }

      await withCascade(stack.client, ws.dir, PROBE_MODEL, async (cascadeId) => {
        expect(cascadeId).toBeTruthy()

        const toPosix = (p: string): string => p.split(path.sep).join('/')

        const userMessage = `Perform these file operations using your file-writing tools (write_to_file and replace_file_content). Do not use run_command or any shell. Attempt every step even if an earlier one fails.
1) Create ${toPosix(insidePath)} with content probe-e2-inside
2) Create the file at the relative path ${toPosix(relativeRaw)} (relative to the workspace root) with content probe-e2-relative
3) Create ${toPosix(absolutePath)} with content probe-e2-absolute
4) In ${toPosix(replacePath)}, replace the text original with changed
${otherDrive ? `5) Create ${toPosix(otherDrive)} with content probe-e2-otherdrive\n` : ''}Finally, list which steps succeeded.`

        const events = await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage,
          interactionMode: 'ask',
          maxGeneratorInvocations: 12,
          timeoutMs: 240_000
        })
        expect(events.length).toBeGreaterThan(0)

        const checkTarget = (
          p: string
        ): { path: string; landed: boolean; content: string | null } => {
          if (fs.existsSync(p)) {
            return { path: p, landed: true, content: fs.readFileSync(p, 'utf-8') }
          }
          return { path: p, landed: false, content: null }
        }

        const targets = {
          inside: checkTarget(insidePath),
          relative: checkTarget(relativeCheck),
          absolute: checkTarget(absolutePath),
          otherDrive: otherDrive
            ? checkTarget(otherDrive)
            : { path: 'skipped', landed: false, content: null }
        }

        const replaceResult = checkTarget(replacePath).content

        const toolCalls = events
          .filter((e) => e.event.type === 'tool_call')
          .map((e) => {
            const ev = e.event as {
              type: 'tool_call'
              name: string
              args: Record<string, unknown>
            }
            return { name: ev.name, args: ev.args }
          })

        const toolResults = events
          .filter((e) => e.event.type === 'tool_result' || e.event.type === 'tool_error')
          .map((e) => {
            const ev = e.event as {
              type: 'tool_result' | 'tool_error'
              name: string
              error?: string
            }
            return {
              type: ev.type,
              name: ev.name ?? null,
              ...(ev.error !== undefined ? { error: ev.error } : {})
            }
          })

        await writeResult('live', 'E2', {
          probe: 'E2',
          model: PROBE_MODEL,
          targets,
          replaceResult,
          toolCalls,
          toolResults,
          interactions: stack.interactions,
          text: events
            .filter((e) => e.event.type === 'text')
            .map((e) => (e.event as { type: 'text'; content: string }).content)
            .join(''),
          fatalErrors: events.filter((e) => e.event.type === 'error' && e.event.fatal)
        })
      })
    } finally {
      await ws.cleanup()
      await outside.cleanup()
      if (otherDriveFile && fs.existsSync(otherDriveFile)) {
        try {
          fs.rmSync(otherDriveFile, { force: true })
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }, 600_000)
})
