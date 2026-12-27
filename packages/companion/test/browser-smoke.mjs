/** Real shared editor, persistence and server. No native Agent or model runs. */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { GitVersioning, nodeDesignProjectSpawn } from '../../core/lib/index.js'
import { fixture } from './fixture.mjs'

const f = await fixture({ smartQuestionsMode: 'main', researchMode: 'main', serverOptions: {
  browserAccess: 'local', staticRoot: fileURLToPath(new URL('../dist', import.meta.url)),
  indexPath: fileURLToPath(new URL('../index.html', import.meta.url)),
} })
let browser
try {
  const relative = 'design_files/smart_questions/smart_questions.json'
  const path = join(f.options.projectRoot, relative)
  await mkdir(join(f.options.projectRoot, 'design_files/smart_questions'), { recursive: true })
  await writeFile(path, JSON.stringify({ questions: { overview: { prompt: '产品目标是什么？', kind: 'text', answer: '原始答案', detail: '' } } }))
  await new GitVersioning(nodeDesignProjectSpawn, f.options.projectRoot).commit('fixture', [relative])
  browser = await chromium.launch({ headless: true, channel: process.env.COMPANION_BROWSER_CHANNEL })
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1120, height: 820 } })
  const errors = [], sends = []
  let saves = 0
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (request.method() !== 'POST') return
    const { method, params } = request.postDataJSON()
    if (method === 'savePanel') saves++
    if (method === 'sendPrompt') sends.push(params.saved?.map(({ eventId, commit }) => ({ eventId, commit })))
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const retry = button('重试通知')
  const label = '浏览器保存后的答案'
  await page.goto(f.server.url + '?view=full')
  await page.getByText('原始答案', { exact: true }).waitFor()
  await button('编辑').click()
  const editor = page.getByRole('textbox', { name: '产品目标是什么？', exact: true })
  await editor.fill(label)
  await button('关闭对话区域').click()
  await button('展开对话').click()
  assert.equal(await editor.inputValue(), label)
  f.failNotification(true)
  await button('保存并继续').click()
  await retry.waitFor()
  assert.ok(await retry.evaluate(el => el.closest('.companion-feedback') && document.documentElement.scrollWidth <= innerWidth))
  assert.equal(JSON.parse(await readFile(path, 'utf8')).questions.overview.answer, label)
  const head = await f.server.project.store.head()
  assert.equal(sends[0][0].commit, head)
  f.failNotification(false)
  await page.goto(f.server.url + '?view=panel-only')
  await retry.waitFor()
  assert.equal(f.messages.length, 0, 'reopening never sends')
  const sent = () => page.waitForResponse(r => r.request().postData()?.includes('"sendPrompt"') === true)
  await page.getByTestId('chat-design-tabs-add').click()
  await Promise.all([sent(), page.getByTestId('skill-card-research').click()])
  assert.deepEqual(sends[1], [], 'choosing another Bundle must not consume the failed notification')
  assert.ok(!f.messages[0].includes(label))
  await Promise.all([sent(), retry.dblclick()])
  await page.reload()
  await page.getByText(label, { exact: true }).waitFor()
  await page.waitForResponse(r => r.request().postData()?.includes('"readWorkspace"') === true)
  assert.equal(await retry.count(), 0)
  assert.deepEqual(sends, [sends[0], [], sends[0]])
  assert.equal(f.messages.length, 2)
  assert.ok(f.messages[1].includes(label))
  assert.equal(saves, 1)
  assert.equal(await f.server.project.store.head(), head)
  assert.deepEqual(errors, [])
  // In full view a follow-up can carry an unsent save. Its accepted receipt
  // must retire the old notice without persisting the edit a second time.
  await page.goto(f.server.url + '?view=full')
  await page.getByText(label, { exact: true }).waitFor()
  await button('编辑').click()
  const correction = '更正后保存的答案'
  await editor.fill(correction)
  f.failNotification(true)
  await button('保存并继续').click()
  await retry.waitFor()
  const corrected = await f.server.project.store.head()
  assert.notEqual(corrected, head)
  assert.equal(sends[3][0].commit, corrected)
  const alert = page.locator('.companion-feedback [role=alert]')
  assert.equal(await alert.count(), 1)
  await page.getByTestId('chat-design-tabs-add').click()
  f.failNotification(false)
  await Promise.all([sent(), page.getByTestId('skill-card-research').click()])
  assert.equal(await alert.count(), 1, 'an unrelated action leaves the original failure visible')
  assert.ok(!f.messages.at(-1).includes(correction))
  const composer = page.locator('[data-composer-card] textarea')
  f.failNotification(true)
  await composer.fill('请用语构按已保存的答案继续。')
  await Promise.all([sent(), composer.press('Enter')])
  await page.waitForResponse(r => r.request().postData()?.includes('"readWorkspace"') === true)
  await retry.waitFor({ timeout: 4000 })
  assert.equal(saves, 2, 'a refused chat follow-up preserves retry without saving again')
  f.failNotification(false)
  await composer.fill('请用语构接着刚才保存的内容继续。')
  await Promise.all([sent(), composer.press('Enter')])
  await retry.waitFor({ state: 'detached' })
  await page.waitForResponse(r => r.request().postData()?.includes('"readWorkspace"') === true)
  assert.ok(f.messages.at(-1).includes(correction))
  assert.equal(f.messages.length, 4)
  assert.equal(saves, 2)
  assert.equal(await f.server.project.store.head(), corrected)
  assert.equal(await alert.count(), 0, 'a successfully delivered save must clear the failed notification in full view')
  assert.deepEqual(errors, [])
  // A newer explicit save still replaces the notice for this editor.
  await button('编辑').click()
  await editor.fill('再次编辑')
  f.failNotification(true)
  await button('保存并继续').click()
  await retry.waitFor()
  await button('编辑').click()
  const updated = '本次更正的新答案'
  await editor.fill(updated)
  f.failNotification(false)
  await Promise.all([sent(), button('保存并继续').click()])
  await alert.waitFor({ state: 'detached' })
  assert.equal(await retry.count(), 0)
  assert.equal(saves, 4)
  assert.equal(f.messages.length, 5)
  assert.ok(f.messages.at(-1).includes(updated))
  assert.deepEqual(errors, [])
  // An old snapshot must never lend its retry button to a newer failure.
  await button('编辑').click()
  await editor.fill('第一批已明确拒收')
  f.failNotification(true)
  await button('保存并继续').click()
  await retry.waitFor()
  const priorFailure = await alert.innerText()
  await page.evaluate(() => {
    const original = window.fetch
    const reads = Promise.withResolvers()
    window.fetch = async (url, options) => {
      if (options?.body && JSON.parse(options.body).method === 'readWorkspace') await reads.promise
      return original(url, options)
    }
    window.resumeReads = () => { window.fetch = original; reads.resolve() }
  })
  try {
    f.options.connection.send = async () => ({ accepted: false, status: 'unknown' })
    await button('编辑').click()
    await editor.fill('第二批送达未确认')
    await Promise.all([sent(), button('保存并继续').click()])
    await page.waitForFunction(old => {
      const alert = document.querySelector('.companion-feedback [role=alert]')
      return alert && alert.innerText !== old && !document.querySelector('[aria-label="产品目标是什么？"]')
    }, priorFailure, { timeout: 4000 })
    assert.equal(await retry.count(), 0, 'B is unconfirmed, A is not a valid retry for B')
  } finally {
    await page.evaluate(() => window.resumeReads())
  }
  await page.waitForResponse(r => r.request().postData()?.includes('"readWorkspace"') === true)
  assert.equal(await retry.count(), 0)
  assert.equal(saves, 6)
  assert.equal(f.messages.length, 5)
  assert.deepEqual(errors, [])
  console.log('PASS: no stale retry before or after the new unknown receipt.')
  console.log('PASS: save, refusal, panel-only reopen, unrelated Bundle, explicit retry, full-view follow-up, no repeated save, updated answer.')
} finally {
  await browser?.close()
  await f.close()
}
