// Lists the project's `product` records, restocks one (a schema-checked
// write) and pins one to chat as an entity card. Styled with the UI kit
// (`/__kleron.css`); `kleron.log` lines show in kleron_widget_logs in dev mode.
const list = document.getElementById('list')
const status = document.getElementById('status')

function say(text, error) {
  status.textContent = text
  status.className = error ? 'k-field-error' : 'k-muted'
}

function button(label, title, classes, onclick) {
  const b = document.createElement('button')
  b.className = `k-btn k-xs ${classes}`
  b.textContent = label
  b.title = title
  b.onclick = onclick
  return b
}

async function load() {
  try {
    const page = await kleron.model.query({ typeId: 'product', limit: 50 })
    list.replaceChildren(...(page.records.length > 0 ? page.records.map(row) : [emptyRow()]))
    say(`${page.records.length} products`)
    kleron.log('loaded products', page.records.length)
  } catch (err) {
    list.replaceChildren()
    say(err.message, true)
  }
}

function emptyRow() {
  const tr = document.createElement('tr')
  const td = document.createElement('td')
  td.colSpan = 3
  td.className = 'k-table-empty'
  td.textContent = 'No products yet'
  tr.append(td)
  return tr
}

function row(record) {
  const tr = document.createElement('tr')
  const name = document.createElement('td')
  name.textContent = record.title
  const stock = document.createElement('td')
  const n = record.data.stock ?? 0
  const badge = document.createElement('span')
  badge.className = `k-badge k-subtle ${n > 0 ? 'k-success' : 'k-error'}`
  badge.textContent = String(n)
  stock.append(badge)
  const actions = document.createElement('td')
  actions.className = 'actions'
  const restock = button('+1', 'Restock one', 'k-neutral k-outline', async () => {
    const result = await kleron.model.write(record.ref, { stock: n + 1 })
    if (!result.ok) say(result.error, true)
  })
  const pin = button('Chat', 'Add to chat', 'k-ghost', () =>
    kleron.select(record.ref).then(
      () => say(`Added ${record.title} to chat`),
      (err) => say(err.message, true)
    )
  )
  actions.append(restock, ' ', pin)
  tr.append(name, stock, actions)
  return tr
}

kleron.onSpace((space) => {
  document.getElementById('space').textContent = space ? space.name : 'No project'
  void load()
})
// Writes from here, the inspector or an agent all arrive as changes.
kleron.model.subscribe('product', () => void load())
