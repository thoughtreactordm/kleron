import {
  addCompanionNote,
  draftStandupInChat,
  loadPulseSnapshot,
  runPulseDigest,
  wirePulseCommands
} from './logic.js'

const spaceEl = document.getElementById('space')
const cardSummaryEl = document.getElementById('card-summary')
const backendBadgeEl = document.getElementById('backend-badge')
const usageListEl = document.getElementById('usage-list')
const noteCountEl = document.getElementById('note-count')
const noteFormEl = document.getElementById('note-form')
const noteInputEl = document.getElementById('note-input')
const noteListEl = document.getElementById('note-list')
const digestOutputEl = document.getElementById('digest-output')
const refreshBtn = document.getElementById('btn-refresh')
const digestBtn = document.getElementById('btn-digest')
const draftBtn = document.getElementById('btn-draft')

let currentSnapshot = null
let lastDigest = ''

function badgeColorForState(state) {
  if (state === 'running') return 'k-success'
  if (state === 'starting') return 'k-warning'
  if (state === 'crashed') return 'k-error'
  return 'k-neutral'
}

function renderBackendStatus(status) {
  backendBadgeEl.className = `k-badge k-subtle ${badgeColorForState(status.state)}`
  backendBadgeEl.textContent = status.state
  backendBadgeEl.title = status.error || ''
}

function renderSnapshot(snapshot) {
  currentSnapshot = snapshot
  spaceEl.textContent = snapshot.space ? snapshot.space.name : 'No active space'
  const parts = Object.entries(snapshot.byStatus).map(([k, v]) => `${k}: ${v}`)
  cardSummaryEl.textContent = parts.length
    ? `${snapshot.cardTotal} cards (${parts.join(' · ')})`
    : `${snapshot.cardTotal} cards`
  renderBackendStatus(snapshot.backendStatus)

  usageListEl.replaceChildren(
    ...(snapshot.providers.length
      ? snapshot.providers.map((p) => {
          const li = document.createElement('li')
          li.className = 'k-row usage-row'
          const name = document.createElement('span')
          name.textContent = p.planName ? `${p.brand} (${p.planName})` : p.brand
          const value = document.createElement('span')
          value.className = 'k-badge k-xs k-soft'
          value.textContent =
            p.peakPercent != null
              ? `${p.peakLabel || 'Peak'} ${Math.round(p.peakPercent)}%`
              : p.creditSummary || 'available'
          li.append(name, value)
          return li
        })
      : [
          (() => {
            const li = document.createElement('li')
            li.className = 'k-muted'
            li.textContent = 'No metered provider snapshots yet.'
            return li
          })()
        ])
  )

  noteCountEl.textContent = `${snapshot.notes.length} ${snapshot.notes.length === 1 ? 'note' : 'notes'}`
  noteListEl.replaceChildren(
    ...(snapshot.notes.length
      ? snapshot.notes.map((n) => {
          const li = document.createElement('li')
          li.textContent = n.text
          return li
        })
      : [
          (() => {
            const li = document.createElement('li')
            li.className = 'k-muted'
            li.textContent = 'No companion notes yet.'
            return li
          })()
        ])
  )
}

async function refresh() {
  try {
    renderSnapshot(await loadPulseSnapshot())
  } catch (err) {
    cardSummaryEl.textContent = err instanceof Error ? err.message : String(err)
    kleron.log('refresh failed', err)
  }
}

async function summarize() {
  if (!currentSnapshot) await refresh()
  if (!currentSnapshot) return
  digestBtn.disabled = true
  digestOutputEl.textContent = 'Running read-only delegate…'
  try {
    const res = await runPulseDigest(currentSnapshot)
    lastDigest = res.result
    digestOutputEl.textContent = res.result || '(empty digest)'
  } catch (err) {
    digestOutputEl.textContent = err instanceof Error ? err.message : String(err)
  } finally {
    digestBtn.disabled = false
  }
}

async function draftStandup() {
  if (!currentSnapshot) await refresh()
  if (!currentSnapshot) return
  try {
    await draftStandupInChat(currentSnapshot, lastDigest)
  } catch (err) {
    digestOutputEl.textContent = err instanceof Error ? err.message : String(err)
    kleron.log('chat.draft failed', err)
  }
}

refreshBtn.addEventListener('click', () => void refresh())
digestBtn.addEventListener('click', () => void summarize())
draftBtn.addEventListener('click', () => void draftStandup())
noteFormEl.addEventListener('submit', (event) => {
  event.preventDefault()
  const text = noteInputEl.value
  noteInputEl.value = ''
  void addCompanionNote(text)
    .then(() => refresh())
    .catch((err) => {
      if (!noteInputEl.value) noteInputEl.value = text
      noteCountEl.textContent = err instanceof Error ? err.message : String(err)
      kleron.log('addNote failed', err)
    })
})

wirePulseCommands({
  onRefresh: refresh,
  onDraftStandup: draftStandup,
  onBackendEvent: () => void refresh(),
  onBackendStatus: (status) => {
    renderBackendStatus(status)
    if (status.state === 'running') void refresh()
  }
})

kleron.onSpace(() => void refresh())
kleron.model.subscribe('kleron.card', () => void refresh())
void refresh()
