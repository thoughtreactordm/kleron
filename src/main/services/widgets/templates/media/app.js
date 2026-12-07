// Media grid: the records of one model type as cards, each with the image a
// field links to. Images load only from hosts the widget may reach: add each
// one to "network" in manifest.json (e.g. "network": ["images.example.com"]).
// A record with no image, or one from a host not listed, shows its initial.
// In a project, Kleron asks you to trust it again after an edit.
const TYPE = '__KLERON_TYPE_ID__'
// Field names that usually hold an image link, tried in order.
const IMAGE_FIELD =
  /^(image|img|cover|photo|picture|thumbnail|thumb|avatar|poster|art|icon)(url|_url|src)?$/i

const grid = document.getElementById('grid')
const status = document.getElementById('status')
const search = document.getElementById('search')

let imageField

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

async function loadField() {
  const { types } = await kleron.model.types()
  const type = types.find((t) => t.id === TYPE)
  if (!type) throw new Error(`This project has no "${TYPE}" type.`)
  const props = type.schema.properties ?? {}
  const strings = Object.keys(props).filter((key) => props[key].type === 'string')
  imageField =
    strings.find((key) => IMAGE_FIELD.test(key)) ??
    strings.find((key) => props[key].format === 'uri') ??
    null
}

async function load() {
  try {
    if (imageField === undefined) await loadField()
    const page = await kleron.model.query({
      typeId: TYPE,
      search: search.value.trim() || undefined,
      limit: 200
    })
    grid.replaceChildren(...page.records.map(tile))
    say(`${page.records.length} records` + (imageField ? '' : ' · no image field'))
  } catch (err) {
    grid.replaceChildren()
    say(err.message, true)
  }
}

function initial(record) {
  return el('span', { textContent: (record.title || '?').slice(0, 1).toUpperCase() })
}

function tile(record) {
  const src = imageField ? record.data[imageField] : null
  const art = el('div', { className: 'art' })
  if (typeof src === 'string' && /^(https:|data:image\/)/.test(src)) {
    art.append(el('img', { src, alt: '', onerror: () => art.replaceChildren(initial(record)) }))
  } else {
    art.append(initial(record))
  }
  return el(
    'div',
    {
      className: 'k-card tile',
      title: 'Add to chat',
      onclick: () =>
        kleron.select(record.ref).then(
          () => say(`Added ${record.title} to chat`),
          (err) => say(err.message, true)
        )
    },
    art,
    el('div', { className: 'name', textContent: record.title })
  )
}

let typing
search.addEventListener('input', () => {
  clearTimeout(typing)
  typing = setTimeout(load, 200)
})
kleron.onSpace(() => {
  imageField = undefined
  void load()
})
// Writes from here, the inspector or an agent all arrive as changes.
kleron.model.subscribe(TYPE, () => void load())
