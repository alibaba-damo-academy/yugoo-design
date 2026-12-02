import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { register } from 'tsx/esm/api'
const registration = register({ namespace: 'workspace-tree-lines' })
const tree = await registration.import('../src/panel-workspace.tsx', import.meta.url)
registration.unregister()
globalThis.React = React
const { PanelWorkspace: Workspace, PanelWorkspaceTree: Tree, PanelWorkspaceTreeGroup: Group, PanelWorkspaceTreeRecord: Record, PanelWorkspaceTreeSubgroup: Subgroup, PanelWorkspaceTreeItem: Item, PanelWorkspaceTreeAdd: Add } = tree
const css = await readFile(new URL('../src/visual-components.css', import.meta.url), 'utf8')
const treeCss = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(match => match[1].includes('dsh-panel-workspace-tree') || match[1].includes('.dsh-record-workspace button')).map(match => match[0]).join('\n')
const h = React.createElement
const noop = () => {}

test('workspace bounds long sidebars without clipping the canvas-edge entry', () => {
  for (const className of ['', 'dsh-record-workspace-frame is-canvas-switch', 'dsh-record-board']) {
    const sidebar = h(React.Fragment, null,
      h(Tree, { title: 'Long navigation' }, ...Array.from({ length: 30 }, (_, i) =>
        h(Item, { key: i, onSelect: noop }, `Record ${i + 1}`))),
      h('button', { className: 'dsh-panel-workspace-map-toggle' }, 'Canvas'))
    const dom = new JSDOM(`<div class="dsh-design-panel"><style>${css}</style>${renderToStaticMarkup(
      h(Workspace, { className, sidebar }, h('div', null, 'Independent details')))}`)
    try {
      const d = dom.window.document, style = e => dom.window.getComputedStyle(e)
      const workspace = d.querySelector('.dsh-panel-workspace')
      const aside = workspace.querySelector('aside')
      assert.equal(style(workspace).gridTemplateRows, 'minmax(0, 1fr)', 'the grid row must shrink below navigation content height')
      assert.equal(style(aside).minHeight, '0px', 'the sidebar must not impose its min-content height on the row')
      assert.equal(style(workspace.querySelector('main')).minHeight, '0px')
      assert.ok(aside.contains(d.querySelector('.dsh-panel-workspace-map-toggle')))
      if (className) {
        assert.equal(style(aside).overflow, 'visible', 'the canvas-edge entry remains outside the nav scroll owner')
        const nav = aside.querySelector('nav')
        assert.equal(style(nav).height, '100%')
        assert.equal(style(nav).overflow, 'auto', 'only the bounded navigation scrolls')
      } else {
        assert.equal(style(aside).overflow, 'auto', 'ordinary workspace sidebars retain their scroll owner')
      }
    } finally { dom.window.close() }
  }
})

test('structure headers use a neutral fallback, not inferred domain icons or per-node decoration', () => {
  for (const title of ['System integrations', '业务对象', 'Unfamiliar domain']) {
    const dom = new JSDOM(renderToStaticMarkup(h(Tree, { title }, h(Item, { onSelect: noop }, 'Record'))))
    try {
      const header = dom.window.document.querySelector('header')
      assert.equal(header.querySelectorAll('svg').length, 1)
      assert.ok(header.querySelector('svg').classList.contains('lucide-panels-top-left'))
      assert.equal(header.querySelector('svg').getAttribute('aria-hidden'), 'true')
      assert.equal(header.querySelector('svg').getAttribute('width'), '16')
      assert.equal(dom.window.document.querySelector('.dsh-panel-workspace-tree-item svg'), null)
    } finally { dom.window.close() }
  }
  const dom = new JSDOM(renderToStaticMarkup(h(Tree, { title: 'Explicit semantic icon', icon: h('svg', { 'data-explicit-icon': true }) }, 'Content')))
  try {
    assert.ok(dom.window.document.querySelector('[data-explicit-icon]'))
    assert.equal(dom.window.document.querySelector('.lucide-panels-top-left'), null, 'a trusted explicit icon is preserved')
  } finally { dom.window.close() }
})
function fixture(expanded = true) {
  return h('div', { className: 'dsh-record-workspace dsh-panel-workspace-tree' }, h('div', { className: 'dsh-panel-workspace-tree-body' },
    h(Item, { onSelect: noop }, 'Flat root'),
    h(Group, { label: 'Group', expanded, onToggle: noop },
      h(Item, { onSelect: noop }, 'Sibling'),
      h(Record, { label: 'Record', selected: true, expanded, onSelect: noop, onToggle: noop },
        h(Subgroup, { label: 'First collection', count: 1, expanded, onToggle: noop }, h(Item, { onSelect: noop }, 'First leaf')),
        h(Subgroup, { label: 'Last collection', count: 2, expanded, onToggle: noop },
          h(Item, { onSelect: noop }, 'Last leaf'), h(Add, { onAdd: noop }, 'Add'))))))
}
function matchingRules(document, element, pseudo) {
  return [...document.styleSheets[0].cssRules].filter(rule => rule.selectorText?.includes(pseudo))
    .filter(rule => element.matches(rule.selectorText.replaceAll(pseudo, '')))
}

test('real nested record structure uses native row geometry and first-row branch anchors', () => {
  const dom = new JSDOM(`<div class="dsh-design-panel"><style>${treeCss}</style>${renderToStaticMarkup(fixture())}`)
  try {
    const d = dom.window.document
    const root = d.querySelector('.dsh-panel-workspace-tree-body > .dsh-panel-workspace-tree-branch')
    assert.equal(matchingRules(d, root, '::before').length, 0, 'Flat root has no incoming line')
    assert.equal(matchingRules(d, root, '::after').length, 0)
    for (const selector of ['.dsh-panel-workspace-tree-children', '.dsh-panel-workspace-tree-record-children', '.dsh-panel-workspace-tree-subgroup-children']) {
      const container = d.querySelector(selector)
      const style = dom.window.getComputedStyle(container)
      assert.equal(style.paddingLeft, '0px', 'the structural gutter must not acquire a second indentation')
      assert.equal(style.marginLeft, 'var(--dsh-tree-indent)')
      const last = container.lastElementChild
      const before = matchingRules(d, last, '::before')
      const after = matchingRules(d, last, '::after')
      assert.ok(before.length >= 2)
      assert.equal(before.at(-1).style.height, 'calc(var(--dsh-tree-first-line) - var(--dsh-tree-bend))', 'the final spine stops where the terminal curve starts')
      assert.equal(before[0].style.top, '0px')
      assert.equal(before[0].style.getPropertyValue('pointer-events'), 'none')
      assert.match(before[0].style.background, /--ds-border-default/)
      assert.equal(before[0].style.width, '1px', 'Native spine width is retained')
      assert.match(after[0].style.getPropertyValue('border-bottom'), /1px solid var\(--ds-border-default/)
      assert.equal(after[0].style.left, 'var(--dsh-tree-parent-axis)', 'the incoming wire shares the parent disclosure axis')
      assert.equal(after[0].style.width, 'calc(var(--dsh-tree-indent) + 8px)')
      assert.equal(after[0].style.height, 'var(--dsh-tree-bend)')
      assert.equal(after[0].style.getPropertyValue('border-bottom-left-radius'), 'var(--dsh-tree-bend)')
      assert.equal(after[0].style.top, 'calc(var(--dsh-tree-first-line) - var(--dsh-tree-bend))', 'the arm still ends at the first line regardless of expanded descendants')
      assert.equal(after[0].style.getPropertyValue('pointer-events'), 'none')
      assert.equal(dom.window.getComputedStyle(last).getPropertyValue('--dsh-tree-row-height'), '36px')
    }
    for (const button of d.querySelectorAll('.dsh-panel-workspace-tree-group-toggle, .dsh-panel-workspace-tree-item, .dsh-panel-workspace-tree-add, .dsh-panel-workspace-tree-subgroup-toggle')) {
      const style = dom.window.getComputedStyle(button)
      assert.equal(style.height, 'auto', 'wrapped labels can grow the row')
      assert.equal(style.minHeight, '36px')
      assert.match(style.fontSize, /^(14px|var\(--ygd-panel-text-size, 14px\))$/, button.className)
      assert.equal(style.lineHeight, '20px')
      const separateContent = button.classList.contains('dsh-panel-workspace-tree-group-toggle')
        || button.classList.contains('dsh-panel-workspace-tree-subgroup-toggle')
        || button.closest('.dsh-panel-workspace-tree-leaf') !== null
      assert.equal(style.gap, separateContent ? '0px' : '8px')
      assert.equal(style.paddingTop, separateContent ? '0px' : '8px', 'content padding belongs to the label when the button also contains structure')
    }
    assert.equal(dom.window.getComputedStyle(d.querySelector('.dsh-panel-workspace-tree-record-toggle')).width, 'var(--dsh-tree-structure-width)')
    assert.equal(d.querySelectorAll('[aria-current=page]').length, 1, 'Selection stays on the record')
  } finally { dom.window.close() }
})

test('structure navigation shares labels and optional trailing slots across workspace shells', () => {
  const sample = shell => h('div', { className: shell }, h(Tree, { title: 'Records' },
    h(Item, { onSelect: noop, selected: true, trailing: h('span', { role: 'status' }, 'Working') }, 'Long record title'),
    h(Item, { onSelect: noop }, 'No status'),
    h(Record, { label: 'Parent', expanded: true, onSelect: noop, onToggle: noop }, h(Item, { onSelect: noop }, 'Child'))))
  const dom = new JSDOM(`<div class="dsh-design-panel"><style>${css}</style>${renderToStaticMarkup(h(React.Fragment, null,
    ...['dsh-record-workspace', 'dsh-record-board', 'dsh-artifact-workspace'].map(sample)))}`)
  try {
    const d = dom.window.document, style = e => dom.window.getComputedStyle(e)
    for (const nav of d.querySelectorAll('nav')) {
      assert.equal(style(nav.querySelector('h2')).fontWeight, '400')
      const rows = nav.querySelectorAll('.dsh-panel-workspace-tree-item')
      assert.equal(style(rows[0]).fontWeight, '500')
      const label = rows[0].querySelector('.dsh-panel-workspace-tree-label')
      assert.equal(style(label).whiteSpace, 'normal')
      assert.equal(style(label).overflowWrap, 'anywhere')
      assert.equal(style(label).minWidth, '0px')
      const trailing = rows[0].lastElementChild
      assert.ok(trailing.classList.contains('dsh-panel-workspace-tree-trailing'))
      assert.equal(style(trailing).flex, '0 0 auto')
      assert.equal(style(trailing).minHeight, '20px')
      assert.equal(rows[1].querySelector('.dsh-panel-workspace-tree-trailing'), null, 'absent status has no empty slot')
      const child = nav.querySelector('.dsh-panel-workspace-tree-record-children > .dsh-panel-workspace-tree-branch')
      assert.ok(matchingRules(d, child, '::before').length, 'direct children use the same branch spine as grouped children')
    }
  } finally { dom.window.close() }
})

test('folded collections unmount descendants and leave no orphan branches', () => {
  const dom = new JSDOM(`<div class="dsh-design-panel"><style>${treeCss}</style>${renderToStaticMarkup(fixture(false))}`)
  try {
    const d = dom.window.document
    assert.equal(d.querySelector('[aria-expanded]').getAttribute('aria-expanded'), 'false')
    assert.equal(d.querySelectorAll('.dsh-panel-workspace-tree-children, .dsh-panel-workspace-tree-record-children, .dsh-panel-workspace-tree-subgroup-children').length, 0)
    assert.equal(d.querySelectorAll('.dsh-panel-workspace-tree-branch').length, 1)
    assert.equal(matchingRules(d, d.querySelector('.dsh-panel-workspace-tree-branch'), '::before').length, 0)
  } finally { dom.window.close() }
})


test('selected records retain internal navigation padding with and without a disclosure column', () => {
  for (const expanded of [true, false, undefined]) {
    const content = h('div', { className: 'dsh-panel-workspace-tree' },
      h(Item, { onSelect: noop }, 'Flat root'),
      h(Record, { label: 'Selected record', selected: true, expanded, onSelect: noop, ...(expanded === undefined ? {} : { onToggle: noop }) },
        expanded === undefined ? undefined : h(Item, { onSelect: noop }, 'Child')))
    const dom = new JSDOM(`<div class="dsh-design-panel"><style>${treeCss}</style>${renderToStaticMarkup(content)}`)
    try {
      const items = dom.window.document.querySelectorAll('.dsh-panel-workspace-tree-item')
      assert.ok(items.length > 1)
      for (const item of items) {
        const style = dom.window.getComputedStyle(item)
        const content = item.querySelector('.dsh-panel-workspace-tree-item-structure')
          ? item.querySelector('.dsh-panel-workspace-tree-label') : item
        const contentStyle = dom.window.getComputedStyle(content)
        assert.equal(contentStyle.paddingLeft, '8px', item.textContent)
        assert.equal(contentStyle.paddingRight, '8px', item.textContent)
      }
      assert.ok(dom.window.document.querySelector('[aria-current="page"]'))
    } finally { dom.window.close() }
  }
})

test('reserved tree rows share one icon slot and only branches offer a disclosure button', () => {
  const content = h(Tree, { title: 'Records' },
    h(Record, { label: 'Branch', onSelect: noop, expanded: false, onToggle: noop }, h(Item, { onSelect: noop }, 'Child')),
    h(Record, { label: 'Leaf', reserveToggle: true, onSelect: noop }),
    h(Record, { label: 'Flat', onSelect: noop }))
  const dom = new JSDOM(`<div class="dsh-design-panel"><style>${treeCss}</style>${renderToStaticMarkup(content)}`)
  try {
    const [branch, leaf, flat] = dom.window.document.querySelectorAll('.dsh-panel-workspace-tree-record-row')
    for (const row of [branch, leaf]) {
      const slot = row.querySelector('.dsh-panel-workspace-tree-record-slot')
      const style = dom.window.getComputedStyle(slot)
      assert.equal(style.width, 'var(--dsh-tree-structure-width)')
      assert.equal(style.minHeight, '36px')
      assert.equal(style.height, 'auto', 'the gutter follows a wrapped row without centering the glyph over all lines')
      assert.equal(style.placeItems, 'start center')
    }
    assert.equal(branch.firstElementChild.getAttribute('aria-expanded'), 'false')
    assert.equal(leaf.firstElementChild.getAttribute('aria-hidden'), 'true')
    assert.equal(branch.querySelector('svg').getAttribute('viewBox'), '0 0 16 16')
    assert.equal(leaf.querySelector('svg'), null, 'a leaf has structural space, without a fake disclosure glyph')
    assert.equal(leaf.querySelectorAll('button').length, 1)
    assert.equal(flat.querySelector('.dsh-panel-workspace-tree-record-slot'), null)
  } finally { dom.window.close() }
})

// Real CSS layout is deliberately checked in Chromium: JSDOM preserves var()
// expressions and cannot establish text, disclosure or connector coordinates.
test('browser: structural gutters align mixed siblings and wrapped first lines', {
  skip: !process.env.PANEL_TEST_CDP_ENDPOINT,
}, async () => {
  const { chromium } = await import('playwright')
  const browser = await chromium.connectOverCDP(process.env.PANEL_TEST_CDP_ENDPOINT)
  const context = await browser.newContext()
  const page = await context.newPage()
  const long = 'A long parent title that wraps over several lines in a narrow sidebar'
  const sample = h(Tree, { title: 'Structure geometry' },
    h(Item, { ariaLabel: 'Flat root', onSelect: noop }, 'Flat root'),
    h(Record, { label: long, ariaLabel: 'Long parent', expanded: true, onToggle: noop, onSelect: noop },
      h(Record, { label: 'Branch sibling', ariaLabel: 'Branch sibling', expanded: true, onToggle: noop, onSelect: noop },
        h(Item, { onSelect: noop }, 'Deep leaf')),
      h(Record, { label: 'Leaf sibling', ariaLabel: 'Leaf sibling', reserveToggle: true, onSelect: noop }),
      h(Item, { ariaLabel: 'Plain sibling', onSelect: noop }, 'Plain sibling')),
    h(Group, { label: 'Collection', expanded: true, onToggle: noop },
      h(Item, { onSelect: noop }, 'Collection leaf'),
      h(Subgroup, { label: 'Nested collection', count: 1, expanded: true, onToggle: noop },
        h(Add, { onAdd: noop }, 'Add leaf'))))
  const markup = renderToStaticMarkup(sample)
  try {
    await page.setViewportSize({ width: 900, height: 800 })
    for (const width of [160, 220, 360]) for (const theme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: theme })
      await page.setContent(`<meta charset="utf-8"><style>${css}
        html { color-scheme: ${theme}; } body { margin:0; }
        .fixture { width:${width}px; font:14px/20px sans-serif; }
        </style><div class="dsh-design-panel fixture">${markup}</div>`)
      const result = await page.evaluate(() => {
        const nav = document.querySelector('nav')
        const text = button => {
          const label = button.querySelector('.dsh-panel-workspace-tree-label') ?? button.querySelector('span')
          const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT)
          const range = document.createRange(); range.selectNodeContents(walker.nextNode())
          return [...range.getClientRects()].filter(r => r.width > 0).map(r => ({ x:r.x, y:r.y, height:r.height }))
        }
        const button = label => nav.querySelector(`button[aria-label="${label}"]`)
        const parent = button('Long parent'), row = parent.closest('.dsh-panel-workspace-tree-record-row')
        const glyph = row.querySelector('svg').getBoundingClientRect(), first = text(parent)[0]
        return {
          siblings: ['Branch sibling','Leaf sibling','Plain sibling'].map(label => text(button(label))[0].x),
          longLines: text(parent).map(r => r.x), glyphCenter:glyph.y+glyph.height/2, textCenter:first.y+first.height/2,
          parentOrigin:parent.closest('.dsh-panel-workspace-tree-record').getBoundingClientRect().x,
          childOrigin:row.parentElement.querySelector(':scope > .dsh-panel-workspace-tree-level')?.getBoundingClientRect().x
            ?? parent.closest('.dsh-panel-workspace-tree-record').querySelector(':scope > .dsh-panel-workspace-tree-level').getBoundingClientRect().x,
          wires:[...nav.querySelectorAll('.dsh-panel-workspace-tree-level > .dsh-panel-workspace-tree-branch')].map(el => {
            const line=getComputedStyle(el,'::after'), spine=getComputedStyle(el,'::before')
            return { left:parseFloat(line.left), width:parseFloat(line.width), radius:parseFloat(line.borderBottomLeftRadius),
              curveTop:parseFloat(line.top), curveBottom:parseFloat(line.top)+parseFloat(line.height),
              last:el===el.parentElement.lastElementChild, spineHeight:parseFloat(spine.height) }
          }),
          disclosureAxes:[...nav.querySelectorAll('.dsh-panel-workspace-tree-group-toggle > svg, .dsh-panel-workspace-tree-subgroup-toggle > svg')].map(el=>{
            const icon=el.getBoundingClientRect(),row=el.parentElement.getBoundingClientRect()
            return icon.x+icon.width/2-row.x
          }),
          parentAxis:row.querySelector('.dsh-panel-workspace-tree-record-toggle').getBoundingClientRect().x+10,
          childSpine:parent.closest('.dsh-panel-workspace-tree-record').querySelector('.dsh-panel-workspace-tree-level > .dsh-panel-workspace-tree-branch').getBoundingClientRect().x-14,
          documentWidth:document.documentElement.clientWidth, scrollWidth:document.documentElement.scrollWidth,
        }
      })
      assert.equal(new Set(result.siblings).size, 1, `${width}/${theme}: mixed sibling text origins`)
      assert.equal(new Set(result.longLines).size, 1, 'wrapped lines retain the content origin')
      assert.ok(Math.abs(result.glyphCenter-result.textCenter) <= 1, 'disclosure follows the first line, not the whole row')
      assert.equal(result.childOrigin-result.parentOrigin, 24, 'exactly one indentation per level')
      assert.equal(result.parentAxis,result.childSpine,'parent disclosure and incoming child spine share one axis')
      assert.ok(result.disclosureAxes.every(x=>Math.abs(x-10)<.1),'group and subgroup glyphs stay centered in the same compact structural column')
      assert.ok(result.wires.every(w => w.left === -14 && [16,32].includes(w.width)), 'branch arms stop before the arrow; leaf arms reach the shared label gap')
      assert.ok(result.wires.every(w=>w.radius===8&&w.curveBottom===18),'all bends use the confirmed 8px radius and first-line anchor')
      assert.ok(result.wires.filter(w=>w.last).every(w=>w.spineHeight===w.curveTop),'terminal spines cannot protrude through a curve')
      const toggle=page.locator('.dsh-panel-workspace-tree-record-toggle').first()
      await toggle.hover()
      assert.equal(await toggle.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)','disclosure hover has no button surface')
      assert.equal(result.scrollWidth, result.documentWidth, 'no outer horizontal overflow')
      if (width === 220 && process.env.PANEL_TEST_EVIDENCE_DIR) {
        await page.screenshot({ path: `${process.env.PANEL_TEST_EVIDENCE_DIR}/mixed-tree-${theme}.png`, fullPage: true })
      }
    }
  } finally {
    await context.close()
    // The shared9222 browser belongs to the user. The --test-force-exit runner
    // releases this test's CDP connection without issuing Browser.close.
  }
})
