// A pure ESM module, so it runs in the iframe and can be unit-tested with @kleron/widget-testing.

const CARD_TYPE = 'kleron.card'

/** Every card, a page (200) at a time. */
async function loadCards() {
  const cards = []
  let cursor
  do {
    const page = await kleron.model.query({ typeId: CARD_TYPE, limit: 200, cursor })
    cards.push(...page.records)
    cursor = page.nextCursor
  } while (cursor)
  return cards
}

/** Load kanban cards, provider usage snapshots, and companion backend state. */
export async function loadPulseSnapshot() {
  const [cards, allUsage, backendStatus] = await Promise.all([
    loadCards(),
    kleron.usage.getAll(),
    kleron.backend.status()
  ])

  const byStatus = {}
  for (const card of cards) {
    const status = String(card.data.status || 'unknown')
    byStatus[status] = (byStatus[status] || 0) + 1
  }

  const providers = Object.values(allUsage)
    .filter((snap) => snap && snap.available && !snap.unmetered)
    .map((snap) => {
      const peakWindow = snap.windows.reduce(
        (best, win) => (!best || win.percentUsed > best.percentUsed ? win : best),
        null
      )
      return {
        brand: snap.brand,
        planName: snap.planName,
        peakPercent: peakWindow ? peakWindow.percentUsed : null,
        peakLabel: peakWindow ? peakWindow.label : null,
        creditSummary:
          snap.credits.length > 0 && snap.credits[0].balance != null
            ? `${snap.credits[0].balance} ${snap.credits[0].unit}`
            : null
      }
    })
    .sort((a, b) => a.brand.localeCompare(b.brand))

  let notes = []
  if (backendStatus.state === 'running') {
    const snapshot = await kleron.backend.call('pulse.snapshot', {
      spaceName: kleron.space ? kleron.space.name : null
    })
    notes = Array.isArray(snapshot?.notes) ? snapshot.notes : []
  }

  kleron.setData({
    cardCount: cards.length,
    noteCount: notes.length,
    backendState: backendStatus.state
  })

  return {
    space: kleron.space,
    cardTotal: cards.length,
    byStatus,
    providers,
    backendStatus,
    notes
  }
}

export async function addCompanionNote(text) {
  const trimmed = String(text || '').trim()
  if (!trimmed) return null
  return kleron.backend.call('pulse.addNote', { text: trimmed })
}

/**
 * Run a bounded read-only delegate (`kleron.delegate.run` + `await`) to digest
 * the current workspace snapshot into a concise standup summary.
 */
export async function runPulseDigest(snapshot) {
  const statusSummary = Object.entries(snapshot.byStatus)
    .map(([status, count]) => `${status}: ${count}`)
    .join(', ')
  const providerSummary = snapshot.providers
    .map(
      (p) => `${p.brand} (${p.peakPercent != null ? `${p.peakPercent}%` : p.creditSummary || 'ok'})`
    )
    .join(', ')
  const notesSummary = snapshot.notes.map((n) => `- ${n.text}`).join('\n')

  const prompt = [
    `Space: ${snapshot.space ? snapshot.space.name : 'Unknown'}`,
    `Cards (${snapshot.cardTotal}): ${statusSummary || 'none'}`,
    `Provider usage: ${providerSummary || 'none reported'}`,
    notesSummary ? `Recent notes:\n${notesSummary}` : 'Recent notes: none',
    'Write a crisp 3-bullet status digest and highlight any risks.'
  ].join('\n')

  const { jobId } = await kleron.delegate.run({
    prompt,
    taskClass: 'read-digest',
    maxTier: 'cheap',
    timeoutSeconds: 45
  })
  const result = await kleron.delegate.await(jobId)
  if (!result.success) {
    throw new Error(result.error || 'Delegate job failed')
  }
  return result
}

/**
 * Hand a standup prompt and context card to Kleron's chat composer for human
 * review (`kleron.chat.draft`). Never auto-sends.
 */
export async function draftStandupInChat(snapshot, digestText) {
  const summaryLines = Object.entries(snapshot.byStatus)
    .map(([status, count]) => `- ${status}: ${count}`)
    .join('\n')
  const cardContent = [
    `# Workspace Pulse (${snapshot.space ? snapshot.space.name : 'Current Space'})`,
    '',
    '## Board Breakdown',
    summaryLines || '- No cards',
    '',
    '## Companion Notes',
    ...(snapshot.notes.length > 0 ? snapshot.notes.map((n) => `- ${n.text}`) : ['- None']),
    ...(digestText ? ['', '## AI Digest', digestText] : [])
  ].join('\n')

  await kleron.chat.draft({
    prompt: digestText
      ? 'Review this workspace pulse digest and suggest the highest-priority next step.'
      : 'Help me plan my next focus block based on this workspace pulse snapshot.',
    contextCards: [
      {
        title: 'Workspace Pulse Snapshot',
        summary: `${snapshot.cardTotal} cards · ${snapshot.notes.length} notes`,
        content: cardContent,
        metadata: {
          cardTotal: snapshot.cardTotal,
          noteCount: snapshot.notes.length
        }
      }
    ]
  })
}

/**
 * Register manifest palette command handlers (`refresh-pulse`, `draft-standup`)
 * and companion backend listeners. Returns a single cleanup function.
 */
export function wirePulseCommands({ onRefresh, onDraftStandup, onBackendEvent, onBackendStatus }) {
  const offs = [
    kleron.onCommand('refresh-pulse', () => {
      void onRefresh()
    }),
    kleron.onCommand('draft-standup', () => {
      void onDraftStandup()
    }),
    kleron.backend.onEvent('pulse:note-added', (payload) => {
      onBackendEvent?.('pulse:note-added', payload)
    }),
    kleron.backend.onStatus((status) => {
      onBackendStatus?.(status)
    })
  ]
  return () => {
    for (const off of offs) off()
  }
}
