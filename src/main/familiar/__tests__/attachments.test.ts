import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectFromToolResult,
  createAttachmentHooks,
  readMediaDataUri,
  writeMarkdownArtifact
} from '../attachments'

const dirs: string[] = []
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'familiar-attachments-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('collectFromToolResult', () => {
  const root = '/projA'

  it('reads an artifact, a card and a doc from their tools, by any MCP name', () => {
    expect(
      collectFromToolResult(
        'mcp__kleron__kleron_create_artifact',
        JSON.stringify({ id: '01abc-plan', version: 3, type: 'svg', title: 'Plan', changed: true }),
        root
      )
    ).toEqual({
      attachment: {
        kind: 'artifact',
        artifactId: '01abc-plan',
        artifactType: 'svg',
        title: 'Plan',
        version: 3,
        path: path.join(root, '.kleron', 'artifacts', '01abc-plan', 'v3.svg')
      }
    })
    expect(
      collectFromToolResult(
        'kleron_kanban_create_card',
        '{"taskId":"WS9-2","title":"Cut","status":"backlog"}',
        root
      )
    ).toEqual({ attachment: { kind: 'card', taskId: 'WS9-2', title: 'Cut' } })
    // Text around the JSON, as some brands flatten a result's blocks.
    expect(
      collectFromToolResult(
        'mcp__kleron__kleron_wiki_create',
        'Result: {"name":"notes/plan","title":"Plan","body":"…"}',
        root
      )
    ).toEqual({ attachment: { kind: 'doc', name: 'notes/plan', title: 'Plan' } })
  })

  it('reads a screenshot as a file to copy, with its artifact as the caption', () => {
    expect(
      collectFromToolResult(
        'mcp__kleron__kleron_screenshot_artifact',
        JSON.stringify({
          id: '01abc-page',
          title: 'Page',
          version: 2,
          screenshotPath: '/tmp/s.png'
        }),
        root
      )
    ).toEqual({ screenshot: { path: '/tmp/s.png', caption: 'Page v2' } })
  })

  it('ignores other tools, other servers, and results it cannot read', () => {
    const artifact = JSON.stringify({ id: 'x', version: 1, type: 'markdown', title: 'X' })
    expect(collectFromToolResult('mcp__other__kleron_create_artifact', artifact, root)).toBeNull()
    expect(collectFromToolResult('mcp__kleron__kleron_wiki_read', '{"name":"a"}', root)).toBeNull()
    expect(collectFromToolResult('kleron_create_artifact', 'No project is open.', root)).toBeNull()
    expect(
      collectFromToolResult(
        'kleron_create_artifact',
        JSON.stringify({ id: 'x', version: 1, type: 'react', title: 'X' }),
        root
      )
    ).toBeNull()
  })
})

describe('createAttachmentHooks', () => {
  it('copies an image into its card folder once, and reads it back only from there', () => {
    const media = tmp()
    const src = path.join(tmp(), 'shot.PNG')
    fs.writeFileSync(src, Buffer.from([1, 2, 3]))
    const hooks = createAttachmentHooks(media)

    const copy = hooks.copyImage('request:01ABC', src)
    expect(path.dirname(copy)).toBe(path.join(media, 'request_01ABC'))
    expect(hooks.copyImage('request:01ABC', src)).toBe(copy)
    expect(readMediaDataUri(media, copy)).toBe('data:image/png;base64,AQID')

    expect(() => readMediaDataUri(media, src)).toThrow(/isn't one of Familiar's card images/)
    expect(() => readMediaDataUri(media, path.join(media, '..', 'x.png'))).toThrow()
    expect(() => hooks.copyImage('run:1', path.join(tmp(), 'notes.txt'))).toThrow(/isn't an image/)
  })

  it('refuses to fetch anything but http and https', async () => {
    const hooks = createAttachmentHooks(tmp())
    await expect(hooks.fetchImage('run:1', 'file:///etc/passwd')).rejects.toThrow(/Only http/)
  })

  it('writes a long answer as a markdown artifact in the project', () => {
    const root = tmp()
    const answer = createAttachmentHooks(tmp()).writeAnswer(root, 'The answer', '# Long\n\nText.')
    expect(answer).toMatchObject({ kind: 'artifact', artifactType: 'markdown', version: 1 })
    if (answer.kind !== 'artifact') throw new Error('not an artifact')
    expect(fs.readFileSync(answer.path!, 'utf8')).toBe('# Long\n\nText.')
    // The same title and text again is a no-op version.
    expect(
      writeMarkdownArtifact(root, 'The answer', '# Long\n\nText.', answer.artifactId)
    ).toMatchObject({ version: 1, changed: false })
  })
})
