import { parser } from '@lezer/markdown'

function segments(text, slant) {
  const parts = []
  let pos = 0
  function add(to, look = '') {
    if (to > pos) parts.push({ look, text: text.slice(pos, to) })
    pos = to
  }
  parser.parse(text).iterate({
    enter({ name, from, to, node }) {
      const look = { StrongEmphasis: 'bold', Emphasis: slant && 'italic', InlineCode: 'code' }[name]
      if (look) {
        add(from)
        const mark = look === 'italic' ? 'mark italic' : 'mark'
        add(node.firstChild.to, mark)
        add(node.lastChild.from, look)
        add(to, mark)
        return false
      }
      if (name === 'ListMark' && text[from] === '-') {
        add(from)
        add(to, 'bullet')
      }
    }
  })
  add(text.length)
  return parts
}

// Both bundled families have true italics. Only expose regular faces to the slant.
for (const sheet of document.styleSheets) {
  for (const rule of [...sheet.cssRules]) {
    if (!(rule instanceof CSSFontFaceRule) || rule.style.fontStyle !== 'normal') continue
    const family = rule.style.fontFamily
    if (['"Nunito Sans Variable"', '"Space Mono"'].includes(family)) {
      sheet.insertRule(
        rule.cssText.replace(family, '"' + family.slice(1, -1) + ' Regular"'),
        sheet.cssRules.length
      )
    }
  }
}
const style = document.createElement('style')
style.textContent = `
  .draft-layer { position:absolute; inset:0; overflow:hidden; pointer-events:none; }
  .draft-layer .mark { color:var(--ui-text-muted) }
  .draft-layer .bold { -webkit-text-stroke:0.035em currentColor }
  .draft-layer .italic { font-family:var(--regular); font-style:italic }
  .draft-layer .code { background:color-mix(in srgb, var(--ui-primary) 17%, transparent) }
  .draft-layer .bullet { position:relative; -webkit-text-fill-color:transparent }
  .draft-layer .bullet::after { content:'•'; position:absolute; inset:0; -webkit-text-fill-color:currentColor }
  textarea.layer-on { position:relative; -webkit-text-fill-color:transparent; caret-color:currentColor }
  textarea.layer-on::selection { background:color-mix(in srgb, var(--ui-primary) 38%, transparent) }
`
document.head.append(style)

export function mount(t, slant = false) {
  const layer = document.createElement('div')
  layer.className = 'draft-layer'
  layer.setAttribute('aria-hidden', 'true')
  t.before(layer)
  function size(entries) {
    const s = getComputedStyle(t)
    for (const key of [
      'font',
      'padding',
      'color',
      'whiteSpace',
      'overflowWrap',
      'letterSpacing',
      'tabSize'
    ]) {
      layer.style[key] = s[key]
    }
    layer.style.setProperty('--regular', s.fontFamily.replace('",', ' Regular",'))
    layer.style.width = (entries?.[0].contentRect.width ?? t.clientWidth) + 'px'
    requestAnimationFrame(sync)
  }
  function sync() {
    layer.scrollTop = t.scrollTop
    layer.scrollLeft = t.scrollLeft
  }
  function hide() {
    t.classList.remove('layer-on')
    layer.hidden = true
  }
  function draw(event) {
    if (!t.value || t.disabled || event?.isComposing) return hide()
    const spans = segments(t.value, slant).map(({ look, text }) => {
      const span = document.createElement('span')
      span.className = look
      span.textContent = text
      return span
    })
    if (t.value.endsWith('\n')) spans.push(document.createElement('br'))
    layer.replaceChildren(...spans)
    layer.hidden = false
    t.classList.add('layer-on')
    requestAnimationFrame(sync)
  }
  const observer = new ResizeObserver(size)
  observer.observe(t)
  const events = { input: draw, scroll: sync, compositionstart: hide, compositionend: draw }
  for (const [name, fn] of Object.entries(events)) t.addEventListener(name, fn)
  size()
  draw()
  return () => {
    observer.disconnect()
    for (const [name, fn] of Object.entries(events)) t.removeEventListener(name, fn)
    hide()
    layer.remove()
  }
}
