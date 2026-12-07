// Table with detail: lists the records of one model type, with every field of
// the record you pick. "Add to chat" pins the record as a context card.
// Change anything here. In a project, Kleron asks you to trust it again after an edit.
const TYPE = '__KLERON_TYPE_ID__'
// How many fields the table shows next to the title.
const COLUMNS = 3

const head = document.getElementById('head')
const rows = document.getElementById('rows')
const detail = document.getElementById('detail')
const status = document.getElementById('status')
const search = document.getElementById('search')

let fields = []
let selected = null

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

/** A field value as short text. */
function show(value) {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.map(show).join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/** The type's scalar fields, in schema order, minus the one the title comes from. */
async function loadFields() {
  const { types } = await kleron.model.types()
  const type = types.find((t) => t.id === TYPE)
  if (!type) throw new Error(`This project has no "${TYPE}" type.`)
  const props = type.schema.properties ?? {}
  fields = Object.keys(props).filter(
    (name) => name !== type.titleField && props[name].type !== 'object'
  )
  head.replaceChildren(
    el('th', { textContent: type.label }),
    ...fields.slice(0, COLUMNS).map((name) => el('th', { textContent: props[name].title ?? name }))
  )
}

async function load() {
  try {
    if (!fields.length) await loadFields()
    const page = await kleron.model.query({
      typeId: TYPE,
      search: search.value.trim() || undefined,
      limit: 200
    })
    rows.replaceChildren(...page.records.map(row))
    if (!page.records.length) {
      rows.append(
        el(
          'tr',
          {},
          el('td', { className: 'k-table-empty', colSpan: COLUMNS + 1, textContent: 'No records' })
        )
      )
    }
    say(`${page.total ?? page.records.length} records`)
    if (selected)
      showDetail(page.records.find((r) => r.ref.recordId === selected.ref.recordId) ?? null)
  } catch (err) {
    rows.replaceChildren()
    say(err.message, true)
  }
}

function row(record) {
  const tr = el(
    'tr',
    { onclick: () => showDetail(record) },
    el('td', { textContent: record.title }),
    ...fields.slice(0, COLUMNS).map((name) => el('td', { textContent: show(record.data[name]) }))
  )
  tr.dataset.id = record.ref.recordId
  return tr
}

function showDetail(record) {
  selected = record
  for (const tr of rows.children) {
    if (record && tr.dataset.id === record.ref.recordId) tr.setAttribute('aria-selected', 'true')
    else tr.removeAttribute('aria-selected')
  }
  if (!record) {
    detail.replaceChildren(
      el('div', { className: 'k-card-body k-muted', textContent: 'Pick a record.' })
    )
    return
  }
  const list = el('dl')
  for (const [name, value] of Object.entries(record.data)) {
    list.append(el('dt', { textContent: name }), el('dd', { textContent: show(value) }))
  }
  const pin = el('button', {
    className: 'k-btn k-xs k-ghost',
    textContent: 'Add to chat',
    onclick: () =>
      kleron.select(record.ref).then(
        () => say(`Added ${record.title} to chat`),
        (err) => say(err.message, true)
      )
  })
  detail.replaceChildren(
    el(
      'div',
      { className: 'k-card-header k-row' },
      el('strong', { textContent: record.title }),
      pin
    ),
    el('div', { className: 'k-card-body' }, list)
  )
}

let typing
search.addEventListener('input', () => {
  clearTimeout(typing)
  typing = setTimeout(load, 200)
})
kleron.onSpace(() => {
  fields = []
  selected = null
  showDetail(null)
  void load()
})
// Writes from here, the inspector or an agent all arrive as changes.
kleron.model.subscribe(TYPE, () => void load())
