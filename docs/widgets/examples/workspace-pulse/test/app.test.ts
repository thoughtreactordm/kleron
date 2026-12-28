// @vitest-environment happy-dom
import * as fs from 'fs'
import * as path from 'path'
import { expect, it, vi } from 'vitest'
import { createMockHost } from '@kleron/widget-testing'

it('keeps a note that could not be saved, and shows why', async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8')
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script\n'))
  const fail = (message: string) => (): never => {
    throw new Error(message)
  }
  const host = createMockHost({
    widgetId: 'workspace-pulse',
    apiVersion: 3,
    permissions: { 'model.read': ['kleron.card'], 'usage.read': true, 'backend.process': true },
    model: { types: [{ id: 'kleron.card', label: 'Cards', idField: 'taskId' }], records: {} },
    backend: {
      handlers: {
        'pulse.snapshot': () => ({ notes: [] }),
        'pulse.addNote': fail('backend crashed')
      }
    }
  })
  const uninstall = host.install()
  // @ts-expect-error -- pure JS browser module imported directly for unit tests
  await import('../app.js')

  const input = document.querySelector<HTMLInputElement>('#note-input')!
  input.value = 'Ship it'
  document.querySelector('#note-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
  const count = document.querySelector('#note-count')!
  await vi.waitFor(() => expect(count.textContent).toContain('backend crashed'))
  expect(input.value).toBe('Ship it')

  // Without the chat.draft permission, the hand-off to chat is refused.
  document.querySelector<HTMLElement>('#btn-draft')!.click()
  const output = document.querySelector('#digest-output')!
  await vi.waitFor(() => expect(output.textContent).toContain('denied'))
  uninstall()
})
