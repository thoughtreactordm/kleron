import type { SyntaxNode } from '@lezer/common'
import { parser, Strikethrough } from '@lezer/markdown'

const markdown = parser.configure(Strikethrough)

interface Segment {
  text: string
  style: string
}

// Lezer accepts emphasis in paths like src/**tests**/a and @__init__.py.
function inReference(text: string, from: number, to: number): boolean {
  let start = from
  while (start > 0 && !/\s/.test(text[start - 1]!)) start--
  const prefix = text.slice(start, from)
  return /[@/\\]|^!/.test(prefix) || /^(?:[/\\]|\.\w)/.test(text.slice(to))
}

export function composerSegments(text: string): Segment[] {
  const parts: Segment[] = []
  let offset = 0
  function emit(end: number, style: string): void {
    if (end <= offset) return
    style = style.trim()
    const chunk = text.slice(offset, end)
    const last = parts.at(-1)
    if (last && last.style === style) last.text += chunk
    else parts.push({ text: chunk, style })
    offset = end
  }

  function visit(node: SyntaxNode, inherited: string): void {
    const { name, from, to, firstChild } = node
    emit(from, inherited)
    let style = inherited
    switch (name) {
      case 'InlineCode':
      case 'FencedCode': {
        const end = node.lastChild
        if (!firstChild || end?.name !== 'CodeMark' || firstChild.from === end.from) {
          return emit(to, inherited)
        }
        emit(firstChild.to, 'mark')
        emit(end.from, 'code')
        return emit(to, 'mark')
      }
      case 'StrongEmphasis':
        if (inReference(text, from, to)) return emit(to, inherited)
        style = inherited + ' heavy'
        break
      case 'Strikethrough':
        style += ' strike'
        break
      case 'Blockquote':
        style += ' muted'
        break
      case 'ListMark':
        return emit(to, /[-*+]/.test(text[from]!) ? 'bullet' : 'mark')
      case 'HeaderMark':
      case 'QuoteMark':
      case 'StrikethroughMark':
        return emit(to, 'mark')
      case 'EmphasisMark':
        return emit(to, node.parent?.name === 'StrongEmphasis' ? 'mark' : inherited)
      default:
        if (name.startsWith('ATXHeading')) style = inherited + ' heavy'
    }
    for (let child = firstChild; child; child = child.nextSibling) visit(child, style)
    emit(to, style)
  }

  visit(markdown.parse(text).topNode, '')
  return parts
}
