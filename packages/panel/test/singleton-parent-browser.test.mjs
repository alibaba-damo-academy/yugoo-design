/** Chromium pixels, focus and overflow for shared source-rendered markup.
 * React navigation is covered separately; this is not installed-native proof. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { renderToStaticMarkup } from 'react-dom/server'
import { chromium } from 'playwright'
import { contextManifest, contextData } from './fixtures/singleton-parent.mjs'
import { renderManifest } from '../src/interpreter.ts'

test('shared header overview and collection Add remain readable and focusable in narrow/long EN/ZH layouts', async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.SINGLETON_CHROMIUM_EXECUTABLE ? { executablePath: process.env.SINGLETON_CHROMIUM_EXECUTABLE } : {}) })
  try {
    const page = await browser.newPage()
    const css = await readFile(new URL('../src/client/generated/design.tw.css', import.meta.url), 'utf8')
      + await readFile(new URL('../src/visual-components.css', import.meta.url), 'utf8')
    const errors = []; page.on('pageerror', error => errors.push(error.message))
    for (const width of [1100, 620]) for (const locale of ['en-US', 'zh-CN']) {
      const data = contextData(), manifest = contextManifest()
      data.owners.actual.title = locale === 'en-US' ? 'One fixed project with a long readable overall production title' : '唯一项目：需要持续核对的完整制作总纲与段落上下文'
      const markup = renderToStaticMarkup(renderManifest(manifest, data, { editable: true, locale, onPanelUpdate() {} }))
      await page.setViewportSize({ width, height: 600 })
      await page.setContent(`<style>${css}html,body{margin:0;height:100%}#fixture{height:100%;display:flex;flex-direction:column;min-height:0}</style><div id="fixture" class="dsh-design-root dsh-design-panel">${markup}</div>`)
      const result = await page.evaluate(() => {
        const overview = document.querySelector('[data-parent-overview]'), add = document.querySelector('.dsh-panel-workspace-tree-add')
        const header = overview.closest('.dsh-design-record-title'), title = header.querySelector('input')
        const box = element => { const b = element.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height, right: b.right, bottom: b.bottom } }
        return { overview: box(overview), add: box(add), header: box(header), title: box(title),
          documentWidth: document.documentElement.scrollWidth, innerWidth,
          parentsInTree: [...document.querySelectorAll('nav button')].some(button => button.textContent.includes('One fixed project') || button.textContent.includes('唯一项目')) }
      })
      assert.equal(result.parentsInTree, false)
      assert.ok(result.overview.width >= 32 && result.overview.height >= 32, JSON.stringify(result))
      assert.ok(result.title.width > 40, `title must retain readable space: ${JSON.stringify(result)}`)
      assert.ok(result.overview.right <= result.header.right + 1, `overview stays inside its shared header: ${JSON.stringify(result)}`)
      assert.ok(result.overview.y >= result.title.bottom - 1 || result.overview.x >= result.title.right - 1, `overview cannot overlap the editable title: ${JSON.stringify(result)}`)
      assert.ok(result.documentWidth <= result.innerWidth + 1, `workspace owns narrow overflow: ${JSON.stringify(result)}`)
      await page.locator('[data-parent-overview]').focus()
      assert.equal(await page.locator('[data-parent-overview]').evaluate(element => document.activeElement === element), true)
      await page.locator('.dsh-panel-workspace-tree-add').focus()
      assert.equal(await page.locator('.dsh-panel-workspace-tree-add').evaluate(element => document.activeElement === element), true)
      if (process.env.SINGLETON_SCREENSHOT_DIR) {
        await mkdir(process.env.SINGLETON_SCREENSHOT_DIR, { recursive: true })
        await page.screenshot({ path: `${process.env.SINGLETON_SCREENSHOT_DIR}/${locale}-${width}.png` })
      }
    }
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
