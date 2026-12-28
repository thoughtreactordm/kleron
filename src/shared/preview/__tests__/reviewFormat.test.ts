import { describe, expect, it } from 'vitest'
import type { BrowserAnnotationItem } from '../annotations'
import {
  buildAnnotationOverlayPins,
  deriveReviewKanbanPriority,
  deriveReviewKanbanTitle,
  formatReviewBundleMarkdown
} from '../reviewFormat'

const domItemSingle: BrowserAnnotationItem = {
  id: 'i1',
  index: 1,
  kind: 'dom-nodes',
  note: 'Increase contrast on CTA button',
  nodes: [
    {
      selector: '#cta-btn',
      tag: 'button',
      rect: { x: 10, y: 20, w: 140, h: 42 },
      htmlSnippet: '<button id="cta-btn">Get started</button>',
      sourceBinding: {
        file: 'src/Hero.vue',
        line: 18,
        column: 5,
        componentName: 'Hero'
      }
    }
  ],
  pageUrl: 'http://localhost:5173/pricing',
  tabId: 'tab-1',
  a11y: {
    ruleId: 'color-contrast',
    impact: 'serious',
    summary: 'Elements must meet minimum color contrast',
    helpUrl: 'https://dequeuniversity.com/rules/axe/4.10/color-contrast'
  },
  createdAt: 1
}

const domItemMulti: BrowserAnnotationItem = {
  id: 'i2',
  index: 2,
  kind: 'dom-nodes',
  note: 'Align these two cards horizontally',
  nodes: [
    {
      selector: '.card-a',
      tag: 'div',
      rect: { x: 10, y: 100, w: 200, h: 120 },
      htmlSnippet: '<div class="card-a">A</div>',
      sourceBinding: { file: 'src/Grid.vue', line: 12, column: 3 }
    },
    {
      selector: '.card-b',
      tag: 'div',
      rect: { x: 220, y: 104, w: 200, h: 120 },
      htmlSnippet: '<div class="card-b">B</div>'
    }
  ],
  pageUrl: 'http://localhost:5173/pricing',
  tabId: 'tab-1',
  createdAt: 2
}

const textItem: BrowserAnnotationItem = {
  id: 'i3',
  index: 3,
  kind: 'text-highlight',
  note: 'Fix typo in headline',
  quote: 'Ship faster with\nzero friction',
  selector: 'main > h1',
  sourceBinding: { file: 'src/Hero.vue', line: 6, column: 2 },
  pageUrl: 'http://localhost:5173/about',
  tabId: 'tab-2',
  createdAt: 3
}

const recordingItem: BrowserAnnotationItem = {
  id: 'i4',
  index: 4,
  kind: 'micro-recording',
  note: 'Jitter when opening drawer',
  fps: 10,
  durationMs: 2500,
  scope: 'region',
  cropRect: { x: 10, y: 20, w: 320, h: 180 },
  annotatedFrames: [
    { frameIndex: 3, timestampMs: 300, imagePath: '/tmp/frame-3.png', caption: 'Jump start' }
  ],
  correlatedEvents: [{ timestampMs: 320, source: 'console', summary: 'Resize loop warning' }],
  pageUrl: 'http://localhost:5173/pricing',
  tabId: 'tab-1',
  createdAt: 4
}

describe('reviewFormat', () => {
  it('formats single DOM, multi-DOM, text highlight, and micro-recording bundles', () => {
    const md = formatReviewBundleMarkdown([domItemSingle, domItemMulti, textItem, recordingItem], {
      pageUrl: 'http://localhost:5173/pricing'
    })

    expect(md).toContain('## Browser Review (4 items)')
    expect(md).toContain('Page: http://localhost:5173/pricing')
    expect(md).toContain('### 1. DOM Pin — `#cta-btn`')
    expect(md).toContain('`src/Hero.vue:18:5 (Hero)`')
    expect(md).toContain('[SERIOUS] `color-contrast`')
    expect(md).toContain('### 2. Multi-Node DOM Pin (2 elements)')
    expect(md).toContain('**Pin 2.1:** `.card-a`')
    expect(md).toContain('**Pin 2.2:** `.card-b`')
    expect(md).toContain('### 3. Highlighted Text')
    expect(md).toContain('> Ship faster with\n> zero friction')
    expect(md).toContain('**URL:** http://localhost:5173/about')
    expect(md).toContain('### 4. Micro-Recording (2.5s @ 10 fps, region)')
    expect(md).toContain('- **Region:** x: 10, y: 20, 320×180')
    expect(md).toContain('/tmp/frame-3.png')
    expect(md).toContain('[console] 320ms: Resize loop warning')
  })

  it('applies imagePathOverrides for promoted micro-recording frame paths', () => {
    const md = formatReviewBundleMarkdown([recordingItem], {
      pageUrl: 'http://localhost:5173/pricing',
      imagePathOverrides: { '/tmp/frame-3.png': '/tmp/kleron-attachments/durable-3.jpg' }
    })
    expect(md).toContain('/tmp/kleron-attachments/durable-3.jpg')
    expect(md).not.toContain('/tmp/frame-3.png')
  })

  it('derives concise Kanban titles and priority', () => {
    expect(deriveReviewKanbanTitle([domItemSingle])).toBe('Increase contrast on CTA button')
    expect(deriveReviewKanbanTitle([domItemSingle, domItemMulti])).toBe(
      'Browser review (2 annotations) — /pricing'
    )
    expect(deriveReviewKanbanPriority([domItemSingle])).toBe('high')
    expect(deriveReviewKanbanPriority([domItemMulti, textItem])).toBe('medium')
  })

  it('builds on-page overlay pins filtered by active tab and normalized URL', () => {
    const pins = buildAnnotationOverlayPins(
      [domItemSingle, domItemMulti, textItem, recordingItem],
      {
        activeTabId: 'tab-1',
        activePageUrl: 'http://localhost:5173/pricing/',
        activeItemId: 'i2'
      }
    )

    expect(pins).toHaveLength(2)
    expect(pins[0]).toEqual({
      itemId: 'i1',
      index: 1,
      kind: 'dom-nodes',
      active: false,
      targets: [{ label: '1', selector: '#cta-btn' }]
    })
    expect(pins[1]).toEqual({
      itemId: 'i2',
      index: 2,
      kind: 'dom-nodes',
      active: true,
      targets: [
        { label: '2.1', selector: '.card-a' },
        { label: '2.2', selector: '.card-b' }
      ]
    })
  })
})
