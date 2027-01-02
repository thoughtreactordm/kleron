export const MAX_TABLE_ROWS = 10
export const MAX_TABLE_HEIGHT = 500
/** Hiding less than this isn't worth a click. */
const MIN_HIDDEN_HEIGHT = 100

export interface TableFold {
  /** Clip height, from the table's top. */
  height: number
  /** Rows past this index are out of sight. */
  visibleRows: number
  /** The fold runs through a row instead of between two. */
  cutsRow: boolean
  label: string
}

/**
 * Where to fold a table, given each body row's bottom edge measured from the table's top. Null
 * when it fits. It folds between rows, except when the first row alone is too tall.
 */
export function foldTable(rowBottoms: number[]): TableFold | null {
  const total = rowBottoms.length
  if (total === 0) return null
  let visibleRows = Math.min(total, MAX_TABLE_ROWS)
  while (visibleRows > 1 && rowBottoms[visibleRows - 1] > MAX_TABLE_HEIGHT) visibleRows--

  const height = Math.min(rowBottoms[visibleRows - 1], MAX_TABLE_HEIGHT)
  if (rowBottoms[total - 1] - height < MIN_HIDDEN_HEIGHT) return null

  const hidden = total - visibleRows
  const cutsRow = rowBottoms[visibleRows - 1] > height
  const label = cutsRow ? 'Show more' : `Show ${hidden} more ${hidden === 1 ? 'row' : 'rows'}`
  return { height, visibleRows, cutsRow, label }
}

// Chat rows are torn down and re-rendered (theme change, switching chats), which would otherwise
// fold a table the user opened. Rendered markdown carries no id, so the first rows name the table:
// its last ones are still arriving while a reply streams.
const expandedTables = new Set<string>()

function tableKey(table: HTMLTableElement): string {
  const firstRows = [...table.querySelectorAll('tr')].slice(0, 2)
  return firstRows.map((row) => row.textContent ?? '').join('\n')
}

/**
 * Markdown reaches the page through `v-html` in many components, so the clamp is a custom element:
 * it works wherever the HTML lands, with no handler in the host component.
 */
export function defineChatTableClamp(): void {
  // Node (unit tests) has no DOM.
  if (typeof customElements === 'undefined' || customElements.get('chat-table-clamp')) return

  customElements.define(
    'chat-table-clamp',
    class extends HTMLElement {
      private observer?: ResizeObserver
      private button?: HTMLButtonElement

      connectedCallback(): void {
        const table = this.querySelector('table')
        if (!table) return
        // The clamp clips the wrapper, never the table, so applying it can't re-trigger this.
        this.observer = new ResizeObserver(() => this.update())
        this.observer.observe(table)
      }

      disconnectedCallback(): void {
        this.observer?.disconnect()
      }

      private update(): void {
        const wrapper = this.querySelector<HTMLElement>('.chat-table-wrapper')
        const table = wrapper?.querySelector('table')
        // Zero height means the panel is hidden; measuring now would fold everything.
        if (!wrapper || !table?.offsetHeight) return

        const rows = [...table.querySelectorAll<HTMLElement>('tbody > tr')]
        const bottoms = rows.map((row) => row.offsetTop + row.offsetHeight)
        const fold = this.closest('.chat-table-no-fold') ? null : foldTable(bottoms)
        const expanded = expandedTables.has(tableKey(table))
        const clamped = fold !== null && !expanded

        // Borders and the horizontal scrollbar take their space out of the clipped height.
        const chrome = wrapper.offsetHeight - wrapper.clientHeight
        wrapper.style.maxHeight = clamped ? `${fold.height + chrome}px` : ''
        this.style.setProperty('--chat-table-chrome', `${chrome}px`)
        // Keeps Tab from landing on a link in a row that can't be seen.
        rows.forEach((row, i) => row.toggleAttribute('inert', clamped && i >= fold.visibleRows))

        this.classList.toggle('chat-table-clamp--has-toggle', fold !== null)
        this.classList.toggle('chat-table-clamp--cut', clamped && fold.cutsRow)
        if (!fold) {
          if (this.button) this.observer?.unobserve(this.button)
          this.button?.remove()
          this.button = undefined
          return
        }
        this.button ??= this.createButton(table)
        this.button.setAttribute('aria-expanded', String(expanded))
        this.button.textContent = expanded ? 'Show less' : fold.label
      }

      private createButton(table: HTMLTableElement): HTMLButtonElement {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'chat-table-toggle'
        button.addEventListener('click', (event) => {
          // Some hosts treat a click on the message as "open".
          event.stopPropagation()
          const key = tableKey(table)
          const collapsing = expandedTables.delete(key)
          if (!collapsing) expandedTables.add(key)
          this.update()
          // Folding a long table can leave the view far below it.
          if (collapsing) this.scrollIntoView({ block: 'nearest' })
        })
        this.append(button)
        // Tells when a narrower panel adds a horizontal scrollbar: the table itself stops shrinking.
        this.observer?.observe(button)
        return button
      }
    }
  )
}
