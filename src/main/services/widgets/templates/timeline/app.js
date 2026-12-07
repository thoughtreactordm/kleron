// Timeline: the records of one model type in order of a date field (or an
// ordering number such as `chapter`), grouped by year. Click a record to add
// it to chat. Change anything here. In a project, Kleron asks you to trust it again after an edit.
const TYPE = '__KLERON_TYPE_ID__'
// Integer fields whose name says they order records, like the inspector's timeline.
const ORDER_FIELD =
  /^(order|position|sequence|seq|index|rank|step|chapter|episode|scene|part|act)$/i

const timeline = document.getElementById('timeline')
const status = document.getElementById('status')
const picker = document.getElementById('field')

/** Fields to order by: `{ key, label, kind: 'date' | 'order' }`. */
let fields = []

function say(text, error) {
  status.textContent = text
  status.className = error ? 'k-field-error' : 'k-muted'
}

function el(tag, attrs, ...children) {
  const node = document.createElement(tag)
  Object.assign(node, attrs)
  node.append(...children)
  return node
}

async function loadFields() {
  const { types } = await kleron.model.types()
  const type = types.find((t) => t.id === TYPE)
  if (!type) throw new Error(`This project has no "${TYPE}" type.`)
  const props = type.schema.properties ?? {}
  const dates = []
  const orders = []
  for (const [key, sub] of Object.entries(props)) {
    const label = sub.title ?? key
    if (sub.type === 'string' && (sub.format === 'date' || sub.format === 'date-time')) {
      dates.push({ key, label, kind: 'date' })
    } else if ((sub.type === 'integer' || sub.type === 'number') && ORDER_FIELD.test(key)) {
      orders.push({ key, label, kind: 'order' })
    }
  }
  fields = [...dates, ...orders]
  if (!fields.length) throw new Error(`"${type.label}" has no date or ordering field to lay out.`)
  picker.replaceChildren(...fields.map((f) => el('option', { value: f.key, textContent: f.label })))
}

async function load() {
  try {
    if (!fields.length) await loadFields()
    const field = fields.find((f) => f.key === picker.value) ?? fields[0]
    const page = await kleron.model.query({
      typeId: TYPE,
      sort: [{ field: field.key, dir: 'asc' }],
      limit: 200
    })
    const placed = page.records.filter(
      (r) => r.data[field.key] !== undefined && r.data[field.key] !== null
    )
    render(placed, field)
    const unplaced = page.records.length - placed.length
    say(`${placed.length} on the timeline${unplaced ? `, ${unplaced} without ${field.label}` : ''}`)
  } catch (err) {
    timeline.replaceChildren()
    say(err.message, true)
  }
}

function render(records, field) {
  if (!records.length) {
    timeline.replaceChildren(el('p', { className: 'k-muted', textContent: 'Nothing to show yet.' }))
    return
  }
  // Dates group by year; ordering numbers make one list.
  const groups = new Map()
  for (const record of records) {
    const value = record.data[field.key]
    const group = field.kind === 'date' ? String(value).slice(0, 4) : ''
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(record)
  }
  timeline.replaceChildren(
    ...[...groups].flatMap(([group, items]) => [
      ...(group ? [el('h3', { textContent: group })] : []),
      el('ol', {}, ...items.map((record) => item(record, field)))
    ])
  )
}

/** A date-time reads as its date; an ordering number as itself. */
function when(value, field) {
  return field.kind === 'date' ? String(value).slice(0, 10) : String(value)
}

function item(record, field) {
  return el(
    'li',
    {
      title: 'Add to chat',
      onclick: () =>
        kleron.select(record.ref).then(
          () => say(`Added ${record.title} to chat`),
          (err) => say(err.message, true)
        )
    },
    el('span', { className: 'when', textContent: when(record.data[field.key], field) }),
    el('span', { className: 'title', textContent: record.title })
  )
}

picker.addEventListener('change', () => void load())
kleron.onSpace(() => {
  fields = []
  void load()
})
// Writes from here, the inspector or an agent all arrive as changes.
kleron.model.subscribe(TYPE, () => void load())
