// Lists the project's `product` records, restocks one (a schema-checked
// write) and pins one to chat as an entity card.
const list = document.getElementById('list')
const status = document.getElementById('status')

function say(text, error) {
  status.textContent = text
  status.className = error ? 'error' : ''
}

async function load() {
  try {
    const page = await kleron.model.query({ typeId: 'product', limit: 50 })
    list.replaceChildren(...page.records.map(row))
    say(`${page.records.length} products`)
  } catch (err) {
    list.replaceChildren()
    say(err.message, true)
  }
}

function row(record) {
  const li = document.createElement('li')
  const name = document.createElement('span')
  name.textContent = `${record.title} · stock ${record.data.stock ?? 0}`
  const restock = document.createElement('button')
  restock.textContent = '+1'
  restock.title = 'Restock one'
  restock.onclick = async () => {
    const result = await kleron.model.write(record.ref, {
      stock: (record.data.stock ?? 0) + 1
    })
    if (!result.ok) say(result.error, true)
  }
  const pin = document.createElement('button')
  pin.textContent = 'Chat'
  pin.title = 'Add to chat'
  pin.onclick = () =>
    kleron.select(record.ref).then(
      () => say(`Added ${record.title} to chat`),
      (err) => say(err.message, true)
    )
  li.append(name, restock, pin)
  return li
}

kleron.onSpace((space) => {
  document.getElementById('space').textContent = space ? space.name : 'No project'
  void load()
})
// Writes from here, the inspector or an agent all arrive as changes.
kleron.model.subscribe('product', () => void load())
