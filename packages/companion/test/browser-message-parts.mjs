import assert from 'node:assert/strict'
import { appendFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'

const f = await fixture({ withTranscript: true, serverOptions: {
  staticRoot: fileURLToPath(new URL('../dist', import.meta.url)),
  indexPath: fileURLToPath(new URL('../index.html', import.meta.url)),
} })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
try {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: {width: 1280, height: 800} })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const append = payload => appendFile(f.options.transcriptPath, JSON.stringify({type:'event_msg', payload}) + '\n')
  const item = payload => append({type:'item_completed',turn_id:'mixed',item:payload})
  await append({type:'task_started',turn_id:'mixed'})
  await item({type:'Reasoning',id:'summary',summary_text:['公开摘要'],content:['private-reasoning-sentinel']})
  await item({type:'AgentMessage',id:'answer',content:[
    {type:'Text', text:'## 结果\n\n| Bundle | 检查结果 |\n| --- | --- |\n| Page | 通过 |'},
    {type:'resource',name:'验收记录',resource:{uri:'urn:receipt',mimeType:'text/markdown',text:'**已验收**'}},
    {type:'Text',text:'后续步骤'},
  ]})
  await item({type:'CommandExecution',id:'tool',status:'failed'})
  await page.goto(f.server.url)
  const table = page.locator('.companion-prose table').first()
  await table.waitFor({timeout:30000})
  assert.equal(await table.locator('th').first().innerText(),'Bundle')
  assert.equal(await page.locator('.companion-document strong').last().innerText(),'已验收')
  await page.locator('details.companion-part summary').filter({hasText:/摘要|reasoning/i}).click()
  assert.equal(await page.getByText('公开摘要',{exact:true}).isVisible(),true)
  assert.equal(await page.getByText('private-reasoning-sentinel').count(),0)
  await page.locator('.companion-activity [data-outcome="failed"]').waitFor()
  if (process.env.COMPANION_SCREENSHOT) await page.locator('.companion-conversation').screenshot({path:process.env.COMPANION_SCREENSHOT})
  const group = page.locator('.companion-activity')
  await group.locator('summary').first().click()
  const composer = page.locator('.companion-conversation textarea').first()
  await composer.fill('保留草稿')
  await item({type:'CommandExecution',id:'tool-2',status:'completed'})
  await group.locator('[data-outcome="completed"]').waitFor({state:'attached'})
  assert.equal(await group.getAttribute('open'),null)
  assert.equal(await composer.inputValue(),'保留草稿')
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  // Native history is a moving window. Replace every visible index with a mix of different part types.
  const events = Array.from({length: 205}, (_, i) => ({
    type:'event_msg', payload:{type:'item_completed',turn_id:'mixed',item:i % 2
      ? {type:'CommandExecution',id:'later-tool-'+i,status:'completed'}
      : {type:'AgentMessage',id:'later-message-'+i,content:[{type:'Text',text:'消息 '+i}]}}
  }))
  await appendFile(f.options.transcriptPath, events.map(e=>JSON.stringify(e)).join('\n')+'\n')
  await page.getByText('消息 204',{exact:true}).waitFor()
  assert.equal(await composer.inputValue(),'保留草稿')
  assert.deepEqual(errors,[])
  console.log('Mixed message parts, work disclosure and composer draft passed')
} finally {
  await browser.close()
  await f.close()
}
