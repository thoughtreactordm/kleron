// Card Status: how many of this project's kanban cards sit in each column, and
// the cards in the one you pick. Click a card to pin it to chat. Reads the
// built-in `kleron.card` type, read-only, and redraws when the board changes.
const CARD = 'kleron.card'

const space = document.getElementById('space')
const total = document.getElementById('total')
const statuses = document.getElementById('statuses')
const cards = document.getElementById('cards')

let picked = null

function el(tag, attrs, ...children) {
  const node = document.createElement(tag)
  Object.assign(node, attrs)
  node.append(...children)
  return node
}

/** Every card, a page (200) at a time. */
async function readAll() {
  const all = []
  let cursor
  do {
    const page = await kleron.model.query({ typeId: CARD, limit: 200, cursor })
    all.push(...page.records)
    cursor = page.nextCursor
  } while (cursor)
  return all
}

async function load() {
  try {
    const all = await readAll()
    const counts = new Map()
    for (const card of all) counts.set(card.data.status, (counts.get(card.data.status) ?? 0) + 1)
    if (!counts.has(picked)) picked = counts.keys().next().value ?? null
    total.textContent = `${all.length} cards`
    statuses.replaceChildren(
      ...[...counts].map(([status, n]) => {
        const button = el('button', {
          className: 'k-btn k-xs k-soft',
          textContent: `${status} ${n}`,
          onclick: () => {
            picked = status
            void load()
          }
        })
        button.setAttribute('aria-pressed', String(status === picked))
        return button
      })
    )
    const shown = all
      .filter((card) => card.data.status === picked)
      .sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0))
    cards.replaceChildren(
      ...shown.map((card) =>
        el('li', {
          textContent: card.title,
          title: 'Add to chat',
          onclick: () => kleron.select(card.ref).catch((err) => kleron.log(err.message))
        })
      )
    )
  } catch (err) {
    total.textContent = err.message
  }
}

kleron.onSpace((s) => {
  space.textContent = s ? s.name : ''
  void load()
})
// Any board change, from you, an agent or a git pull, arrives here.
kleron.model.subscribe(CARD, () => void load())
