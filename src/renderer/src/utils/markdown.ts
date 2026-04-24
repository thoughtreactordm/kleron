import MarkdownIt from 'markdown-it'
import { fromHighlighter } from '@shikijs/markdown-it/core'
import taskLists from 'markdown-it-task-lists'
import { fileRefPlugin } from './markdownFileRef'
import { getHighlighter, currentTheme } from './shiki'

const md = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  breaks: false
})
  .use(taskLists, { enabled: false, label: false })
  .use(fileRefPlugin)

export async function initMarkdown(): Promise<void> {
  const highlighter = await getHighlighter()
  md.use(
    fromHighlighter(highlighter, {
      theme: currentTheme.value
    })
  )
}

export async function syncMarkdownTheme(): Promise<void> {
  const highlighter = await getHighlighter()
  md.use(
    fromHighlighter(highlighter, {
      theme: currentTheme.value
    })
  )
}

function unwrapWholeFence(text: string): string {
  const trimmed = text.trim()
  const match = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*)\n```\s*$/i)
  return match ? match[1] : text
}

export function renderMarkdown(text: string): string {
  return md.render(unwrapWholeFence(text))
}
