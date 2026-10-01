---
taskId: 01M3VYWKV85S3D7CAME3B8EGY8
title: 'Prose: Promote to Wiki'
status: in-review
priority: low
labels:
  - renderer
  - prose
  - wiki
workstream: WS27
workstreamId: WS27-15
dependsOn:
  - 01M3VYVP3EVG566RQQHH596WZK
effort: medium
order: 1
created: '2026-10-01T14:46:25.381Z'
updated: '2026-10-01T20:59:45.991Z'
---
**Agent:** _tbd_ (effort: medium) · A bridge from free-form writing into the project wiki. Spec: [[spec-prose-panel]] (D7, Promote to Wiki).

**Goal:** A "Promote to Wiki" action on a Prose doc moves it into `.kleron/wiki/`, sets up wiki frontmatter, and opens it in the Wiki panel.

### Scope
- Entry points: the navigator context menu, the Prose toolbar overflow menu, and the palette ("Prose: Promote to Wiki").
- A confirm `UModal`: the target vault name (editable slug, collision check against the vault), the frontmatter that will be added or merged (title plus the keys the wiki writer expects; reuse the wiki create path and don't hand-roll vault conventions), and any relative links or images that will break.
- Move images referenced from a sibling `assets/` along with the doc, or warn about them; pick one and document it.
- After the move: close the Prose tab, remove the doc from `prose.json` order and favorites, and open it in Wiki.

### Acceptance
- A promoted doc appears in `kleron_wiki_list` and opens in the Wiki with its title and properties intact.
