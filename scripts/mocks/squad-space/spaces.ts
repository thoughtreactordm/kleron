// Two spaces in the registry, so the job lines' chips have names (WS37 thread fix).
const now = new Date().toISOString()
const entry = (id: string, name: string): Record<string, unknown> => ({
  id,
  kind: 'folder',
  name,
  location: { kind: 'local', path: `/home/me/${name}` },
  pinned: false,
  lastOpenedAt: now
})
const api = window.api as unknown as Record<string, unknown>
api.spacesList = async () => [entry('sp-kleron', 'kleron'), entry('sp-site', 'kleron-site')]
api.onSpacesChanged = () => () => {}
api.onKanbanChanged = () => () => {}
