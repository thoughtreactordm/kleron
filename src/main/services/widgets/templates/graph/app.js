// Graph: the records of one model type as nodes on a circle, joined by the
// fields that point from one record of the type to another (the type's
// `relations`). Click a node to add it to chat. Swap the layout for your own.
// In a project, Kleron asks you to trust it again after an edit.
const TYPE = '__KLERON_TYPE_ID__'
const SVG = 'http://www.w3.org/2000/svg'
const LABEL_ROOM = 110

/** A title short enough to fit beside its node. */
function label(title) {
  return title.length > 16 ? `${title.slice(0, 15)}…` : title
}

const graph = document.getElementById('graph')
const status = document.getElementById('status')
const legend = document.getElementById('legend')

/** Field names whose values are ids of other records of this type. */
let links = null

function say(text, error) {
  status.textContent = text
  status.className = error ? 'k-field-error' : 'k-muted'
}

function svg(tag, attrs, ...children) {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value))
  node.append(...children)
  return node
}

async function loadLinks() {
  const { types } = await kleron.model.types()
  const type = types.find((t) => t.id === TYPE)
  if (!type) throw new Error(`This project has no "${TYPE}" type.`)
  links = Object.entries(type.relations ?? {})
    .filter(([, target]) => target === TYPE)
    .map(([field]) => field)
  legend.textContent = links.length
    ? `Linked by ${links.join(', ')}`
    : `"${type.label}" has no fields that point at another ${type.label}`
}

async function load() {
  try {
    if (!links) await loadLinks()
    const page = await kleron.model.query({ typeId: TYPE, limit: 200 })
    draw(page.records)
    say(`${page.records.length} records`)
  } catch (err) {
    graph.replaceChildren()
    say(err.message, true)
  }
}

function draw(records) {
  const { width, height } = graph.getBoundingClientRect()
  const w = Math.max(width, 200)
  const h = Math.max(height, 200)
  graph.setAttribute('viewBox', `0 0 ${w} ${h}`)
  // Leave room either side for a label; long titles are cut (the tooltip has them whole).
  const r = Math.max(30, Math.min(w - 2 * LABEL_ROOM, h - 40) / 2)
  const at = new Map()
  records.forEach((record, i) => {
    const angle = (2 * Math.PI * i) / records.length - Math.PI / 2
    at.set(record.ref.recordId, { x: w / 2 + r * Math.cos(angle), y: h / 2 + r * Math.sin(angle) })
  })

  const edges = []
  for (const record of records) {
    const from = at.get(record.ref.recordId)
    for (const field of links) {
      const value = record.data[field]
      for (const id of Array.isArray(value) ? value : [value]) {
        const to = typeof id === 'string' ? at.get(id) : undefined
        if (to) edges.push(svg('line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y }))
      }
    }
  }

  const nodes = records.map((record) => {
    const { x, y } = at.get(record.ref.recordId)
    const node = svg(
      'g',
      {},
      svg('title', {}, `${record.title}: add to chat`),
      svg('circle', { cx: x, cy: y, r: 6 }),
      // Labels point away from the centre, so the ring's left side stays readable.
      x < w / 2
        ? svg('text', { x: x - 9, y: y + 4, 'text-anchor': 'end' }, label(record.title))
        : svg('text', { x: x + 9, y: y + 4 }, label(record.title))
    )
    node.addEventListener('click', () =>
      kleron.select(record.ref).then(
        () => say(`Added ${record.title} to chat`),
        (err) => say(err.message, true)
      )
    )
    return node
  })
  graph.replaceChildren(...edges, ...nodes)
}

let last = null
new ResizeObserver(() => {
  clearTimeout(last)
  last = setTimeout(load, 150)
}).observe(graph)
kleron.onSpace(() => {
  links = null
  void load()
})
// Writes from here, the inspector or an agent all arrive as changes.
kleron.model.subscribe(TYPE, () => void load())
