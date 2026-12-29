---
title: 'Spec: Layered files in the Media panel (PSD and AI)'
created: '2026-12-29T07:58:00.000Z'
updated: '2026-12-29T07:58:00.000Z'
---
# Spec: Layered files in the Media panel (PSD and AI)

Workstream: not assigned. Card ids below are placeholders (`LYR-n`).
Status: **draft 2026-12-29**, from a feasibility check in chat. Not yet reviewed, cards not cut, no code written.

## 1. Why

Repos hold design sources: a logo `.ai`, a mockup `.psd`. Today Kleron treats both as unknown binaries, so checking what is in one, or pulling a single icon out of it, means leaving for Photoshop or Illustrator.

The Media panel should open them like any other image, list their layers, let you hide and show layers, and export layers as PNG. It is a viewer with an export button, not an editor.

## 2. What was tested

Both libraries were run in the pre-installed Chromium, outside Kleron, on files from public npm packages.

| Library | License | Result |
|---|---|---|
| `ag-psd` 34.4.1 | MIT | Read a 3100×5500, 202-layer PSD in 0.4 s with every layer decoded up front. In a worker with `useRawData` it took about 10 ms, with layers decoded as they were drawn. |
| `pdfjs-dist` 6.5.438 | Apache-2.0 | Rendered all four `.ai` files. |

Findings that shape the design:

- **Compositing works for the simple case.** Drawing the 202 PSD layers onto a canvas matched the flattened image stored in the file exactly (0 pixels different, about 250 ms). That file has only `normal` layers and no effects, so blend modes, masks, clipping, groups, effects and adjustment layers are **untested**.
- **AI layers depend on how the file was saved.** Three of the four files list their layers as PDF optional content groups (OCGs). The fourth is PDF 1.4, which has no OCGs, although Illustrator's private data inside it does name a layer.
- **AI files can list stale layers.** One file has 18 OCGs, but its page draws only 3. Those 3 matched the ones named in Illustrator's private data. The OCG ids used in the page's operator list tell the live ones apart.
- **Isolating an AI layer works.** With one OCG visible at a time, the pixel counts of that file's layers add up to the full render exactly.
- **pdf.js draws on an opaque canvas by default.** Passing `canvas` gives an opaque result even with a transparent `background`. Passing a `canvasContext` created with `alpha: true` keeps transparency, which export needs.
- **Artboards are PDF pages.** Two of the files have 122 pages each.

## 3. What exists today

| Piece | Where | Notes |
|---|---|---|
| Format routing | `src/renderer/src/composables/useMediaPanel.ts` | `mediaKindForExt` and `isMediaPath` feed Explorer opens (`useFileOpen.ts`), drops, recents and the Scope Deck. Adding an extension covers all of them, and takes the file out of the Editor's deck. |
| Loading | same file, `readMedia` | Reads bytes over `fs:readFileBytes` into a blob URL. `MediaEntry` holds one `url`. |
| Image view | `src/renderer/src/components/panels/MediaPanel.vue` | Zoom and pan are a CSS transform on an `<img>`, so vector art would blur when zoomed. |
| Empty and error states | `PanelEmpty` | Used for unreadable files and unsupported codecs. |
| Tree UI | `UTree`, as in `files/FileNavTree.vue` | `FileNavTree` is built around file rows. Use `UTree` directly for layers. |
| Side pane | `USplitter` with `panelSashClass`, as in `ProsePanel.vue` | Use the same for the layer list. |
| Save dialog | `showSave` and `slugify` in `src/main/ipc/artifactHandlers.ts` | The pattern to share. `fs:writeFile` takes only text and only writes inside the workspace. |
| Workers | none in the renderer | The CSP in `src/renderer/index.html` already allows `worker-src blob: 'self'`. Packaged builds load over `file://` (`WindowManager.ts`), which was not tested. |

## 4. Decisions

| # | Decision | Why |
|---|---|---|
| L1 | **Extend the Media panel.** A new `MediaKind`, `'layered'`, for `psd`, `psb` and `ai`. No new panel or store. | Opening, recents, drops, tabs and layout restore already work there. |
| L2 | **`ag-psd` for PSD, `pdfjs-dist` for AI, both loaded on first use.** | Permissive licenses that suit an MIT app. MuPDF was ruled out because it is AGPL. pdf.js is about 1.7 MB minified with its worker, so it must stay out of the startup bundle. |
| L3 | **One document interface, two adapters** (§6). The panel, layer list and export code never check the format. | Keeps format quirks in one place each. |
| L4 | **PSDs open on the flattened image stored in the file.** Kleron composites only after a layer is toggled, and goes back to the stored image when visibility is reset. | The stored image is Photoshop's own output, so the first view is right even for files Kleron can't composite well. |
| L5 | **Say when the view is approximate.** If a composited PSD uses something Kleron can't reproduce, show an "Approximate" badge whose tooltip names what is missing. | A silently wrong image is worse than a labelled one. |
| L6 | **AI layers are top-level only, and live only.** List an OCG only if a page draws it. | It is all the PDF part of the file exposes. Reading Illustrator's private data means supporting an undocumented format. |
| L7 | **Export is PNG only, with transparency.** | Covers the main use. SVG would need a different renderer. |
| L8 | **Read-only.** Nothing writes to the source file, and visibility changes last only while the tab is open. | Avoids any chance of damaging a design source. |

## 5. Behaviour

### 5.1 Viewing

- The file opens with the usual header (Scope Deck, zoom, Fit) plus a **Layers** button. The button is hidden when there are no layers.
- AI files re-render at the new scale once zooming settles, so they stay sharp. PSDs scale their pixels.
- AI files with several pages get an artboard picker in the header: previous, next and a menu. Artboards are numbered, since names weren't found in the test files' PDF data.

### 5.2 Layers

- A side list inside the panel, closed by default. It sits beside the image and moves below it when the panel is narrow. Whether it is open is saved in the panel params, as `imageZoom` is.
- Each row has the name and an eye toggle. PSD groups nest and expand. Hiding a group hides its children without losing their own state.
- Row menu: **Show only this**, **Export layer…**. List header: **Reset visibility**, **Export visible layers…**.
- Starting visibility comes from the file.
- Rows are keyboard accessible: arrows move, Space toggles.

### 5.3 Export

- **One layer** opens a save dialog, with `<file>-<layer>.png` suggested.
- **Visible layers** asks for a folder, then writes one PNG per visible leaf layer. Repeated names get a number, and existing files are never overwritten.
- **Current view** exports the whole page or document with the current layer visibility, ignoring zoom. PSDs export at native size and AI files at `media.exportScale`.
- PSD layers export at their own bounds and native size. AI layers are cropped to their drawn pixels, at the scale in `media.exportScale`.
- A layer exports with its own mask and opacity. Blend mode has no meaning without the layers below, so it is ignored.
- Empty layers are skipped, and the finishing toast says how many.

### 5.4 When a file can't be fully shown

| Case | What the user sees |
|---|---|
| AI with no OCGs | The artwork, and a note in place of the layer list: "This file was saved without layers Kleron can read." |
| AI saved without PDF compatibility | "Re-save it in Illustrator with Create PDF Compatible File turned on." |
| `.ai` that isn't a PDF (old PostScript files, or another format) | "Kleron can't read this kind of .ai file", with a **Reveal in file manager** action |
| PSD with no usable flattened image (`hasRealMergedData` is false) | Kleron's own composite, with the L5 badge when it applies |
| Unsupported PSD color mode (Lab, Duotone, Multichannel) | An error that names the mode |
| Over the size limit (§7) | The flattened image only, with layers turned off and a note saying why |

CMYK colors are converted without the embedded profile, so they are close rather than exact. The file info tooltip says so for CMYK files.

## 6. Data shapes (draft)

```ts
// src/renderer/src/utils/layered/types.ts
export interface LayerNode {
  id: string
  name: string
  /** The file's own state; the panel keeps the user's overrides. */
  visible: boolean
  children?: LayerNode[]
}

export interface LayeredDocument {
  format: 'psd' | 'ai'
  pageCount: number
  pageSize(page: number): { width: number; height: number }
  /** Empty when the file exposes none. */
  layers(page: number): Promise<LayerNode[]>
  /** `hidden` holds layer ids. Undefined means the file's own state. */
  render(opts: { page: number; scale: number; hidden?: ReadonlySet<string> }): Promise<{
    bitmap: ImageBitmap
    /** Features this render could not reproduce. Empty when exact. */
    missing: string[]
  }>
  /** Null when the layer draws nothing. */
  exportLayer(id: string, opts: { page: number; scale: number }): Promise<Blob | null>
  dispose(): void
}

// src/shared/ipc/contract.ts
'media:exportImage': (suggestedName: string, bytes: Uint8Array) => { path: string | null }
'media:exportImages': (images: { name: string; bytes: Uint8Array }[]) => {
  dir: string | null
  written: number
}
```

## 7. Implementation notes

- **PSD worker.** Parse with `useRawData`, decode a layer only when it is drawn or exported, and composite on an `OffscreenCanvas`. pdf.js brings its own worker.
- **Blend modes.** Canvas 2D supports 15 besides `normal`: multiply, screen, overlay, darken, lighten, color dodge, color burn, hard light, soft light, difference, exclusion, hue, saturation, color and luminosity. The rest (dissolve, linear burn, vivid light and so on) draw as `normal` and are added to `missing`.
- **Also reported in `missing`:** layer effects, adjustment layers and fill opacity. Groups composite in isolation unless set to `pass through`. Clipping layers draw through the layer they clip to.
- **Memory.** A decoded full-size layer costs width × height × 4 bytes, about 68 MB at 3100×5500. Keep decoded layers in a cache with a byte limit and set a document size limit. LYR-1 picks both numbers.
- **Closing or replacing a file** calls `dispose()`, which ends the worker and closes bitmaps. `disposeMediaInstance` and `commit` are the places to do it.
- **Untrusted input.** Parsing stays in the sandboxed renderer. Layer names come from the file, so main strips path separators and reserved names before using them as filenames. The renderer never supplies a full path: main shows the dialog and picks the final name.
- **Shared save helper.** Move `showSave` out of `artifactHandlers.ts` and use it in both places. Don't add another copy.
- **pdf.js assets.** Character maps, standard fonts and WASM decoders add about 4 MB on disk. LYR-1 checks which ones AI files need and how they load over `file://`.

## 8. Palette, shortcuts, settings, modes

| Surface | Entry |
|---|---|
| Palette | **Media: Toggle Layers**, **Media: Export Current View…**, **Media: Export Visible Layers…** |
| Shortcut | `media.toggleLayers`, default `L`, scoped to the Media panel like `media.openScopeDeck` (`G`) |
| Setting | `media.exportScale`: `1`, `2` or `4`, default `2`, AI only. Goes in the Media Viewer section of `SettingsFilesGit.vue`. |
| Experience modes | Follows the Media panel (`lite`). No new feature flag. |

## 9. Cards (proposed)

| Card | Scope | Depends on |
|---|---|---|
| LYR-1 | **Probe.** Try real PSDs with effects, adjustment layers, masks, clipping, blend modes and CMYK, and AI files from recent Illustrator versions. Check both workers and the pdf.js assets in a packaged build. Set the size and memory limits. | none |
| LYR-2 | **View.** The `'layered'` kind, `LayeredDocument`, both adapters without layers, the canvas view with zoom and pan, the artboard picker and the §5.4 error states. | LYR-1 |
| LYR-3 | **PSD layers.** The layer list, toggling, compositing, the Approximate badge, and the palette entry and shortcut for the list. | LYR-2 |
| LYR-4 | **Export.** The two IPC channels, the shared save helper, PSD layer export, current view for both formats, `media.exportScale`, and their palette entries. | LYR-3 |
| LYR-5 | **AI layers.** Live-OCG filtering, toggling through the same list, and layer export. | LYR-4 |

LYR-2 is useful alone and can ship first. If LYR-1 shows the PSD composite is too far off on real files, LYR-3 narrows to **Show only this** and export, which don't depend on compositing layers together.

**Tests.** Unit: blend-mode mapping, `missing` detection, stale-OCG filtering, filename cleaning and duplicate names. Fixtures: small PSD and AI files made for the repo, so there is no third-party art to license. PSD fixtures can be written with `ag-psd`. One composite test compares against the stored image.

## 10. Open questions

1. **How close is close enough?** Should Kleron draw common effects such as drop shadow, stroke and color overlay, or only flag them? Proposed: flag only, then decide from the LYR-1 files.
2. **PSD layer export size.** Trimmed to the layer (proposed), or the full document size so exported layers line up when stacked?
3. **Plain PDFs.** The AI adapter could open `.pdf` with little extra work. Include it, or keep this to design files?
4. **Agents.** Should agents be able to list and export layers through a Kleron tool, such as "export every icon in this PSD"? It fits later, but parsing would need to run outside the panel.

## 11. Out of scope

- Editing, or saving back to PSD or AI.
- Illustrator sublayers, and any reading of its private data.
- SVG, JPEG or WebP export.
- Sketch, Figma, XD, Affinity, InDesign and EPS files.
- Thumbnails in the Explorer.

## Related

[[spec-experience-modes]] · [[spec-artifacts]] · [[spec-explorer-overhaul]]
