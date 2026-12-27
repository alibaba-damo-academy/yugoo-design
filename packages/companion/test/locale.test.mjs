import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { register } = await import('tsx/esm/api')
register()
const { createCompanionLocale, loadCompanionPreferences, COMPANION_LANGUAGE_KEY, companionChromeText, companionDocumentLanguage } = await import('../src/locale.ts')

test('Studio inherits the saved Companion language without writing browser settings or applying panel appearance', async () => {
  const writes = []
  const storage = { getItem: () => 'en', setItem: (...args) => writes.push(args) }
  const studio = createCompanionLocale(storage, 'en-US')
  const panel = createCompanionLocale(storage, 'en-US')
  const settings = Promise.resolve({ language: 'zh', appearance: 'dark' })
  const selections = []
  loadCompanionPreferences(studio, settings)
  loadCompanionPreferences(panel, settings, { setLanguage: value => selections.push(value), setError: assert.fail })
  await settings
  assert.deepEqual(studio.getSnapshot(), { active: 'zh', appearance: 'system' })
  assert.deepEqual(panel.getSnapshot(), { active: 'zh', appearance: 'dark' })
  assert.deepEqual(selections, ['zh'])
  assert.deepEqual(writes, [])
})

test('a late initial settings read respects a Studio selection or a closed window', async () => {
  const studio = createCompanionLocale(undefined, 'en-US')
  const closed = createCompanionLocale(undefined, 'en-US')
  const settings = Promise.resolve({ language: 'zh' })
  loadCompanionPreferences(studio, settings)
  const dispose = loadCompanionPreferences(closed, settings)
  studio.setPreference('zh')
  studio.setPreference('en')
  dispose()
  await settings
  assert.equal(studio.getPreference(), 'en')
  assert.equal(closed.getPreference(), 'auto')
})

test('trial-bound locale updates UI without overwriting browser preference', () => {
  const writes = []
  const storage = { getItem: () => 'en', setItem: (...args) => writes.push(args) }
  const locale = createCompanionLocale(storage, 'en-US')
  locale.setPreference('zh', false)
  assert.equal(locale.getSnapshot().active, 'zh')
  assert.deepEqual(writes, [])
  assert.equal(createCompanionLocale(storage, 'en-US').getSnapshot().active, 'en')
})

test('Companion explicit language persists independently of browser and publishes reactive snapshots', () => {
  const data = new Map(), writes = []
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); writes.push(key) } }
  const locale = createCompanionLocale(storage, 'en-US')
  assert.equal(locale.getSnapshot().active, 'en')
  const before = locale.getSnapshot()
  assert.equal(locale.getSnapshot(), before)
  let changes = 0
  const unsubscribe = locale.subscribe(() => changes++)
  locale.setPreference('zh')
  assert.equal(locale.getSnapshot().active, 'zh')
  assert.notEqual(locale.getSnapshot(), before)
  assert.equal(createCompanionLocale(storage, 'en-US').getSnapshot().active, 'zh')
  locale.setPreference('en')
  assert.equal(createCompanionLocale(storage, 'zh-CN').getSnapshot().active, 'en')
  locale.setPreference('auto')
  assert.equal(createCompanionLocale(storage, 'zh-CN').getSnapshot().active, 'zh')
  assert.equal(changes, 3)
  assert.deepEqual(writes, [COMPANION_LANGUAGE_KEY, COMPANION_LANGUAGE_KEY, COMPANION_LANGUAGE_KEY])
  assert.throws(() => locale.setPreference('unsupported'), /Unsupported/)
  unsubscribe()
})

test('Companion can change language when browser storage is unavailable', () => {
  const denied = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } }
  const locale = createCompanionLocale(denied, 'en-US')
  locale.setPreference('zh')
  assert.equal(locale.getSnapshot().active, 'zh')
})

test('Companion chrome and document language follow the same live preference', () => {
  const locale = createCompanionLocale(undefined, 'en-US')
  const read = () => ({ settings: companionChromeText('settings', locale.getSnapshot().active),
    language: companionDocumentLanguage(locale.getSnapshot().active) })
  assert.deepEqual(read(), { settings: 'Settings', language: 'en' })
  const emissions = []
  const dispose = locale.subscribe(() => emissions.push(read()))
  locale.setPreference('zh')
  locale.setPreference('en')
  assert.deepEqual(emissions, [{ settings: '设置', language: 'zh-CN' }, { settings: 'Settings', language: 'en' }])
  assert.equal(companionChromeText('collapseConversation', 'zh_CN'), '收起对话')
  assert.equal(companionChromeText('backgroundReviews', 'en_US'), 'Background Reviews')
  assert.equal(companionChromeText('closeSettings', 'en'), 'Close settings')
  assert.equal(companionChromeText('expandSidebar', 'zh'), '展开侧边栏')
  dispose()
})

test('Settings and Studio text follows language changes and preserves the native host name', () => {
  const locale = createCompanionLocale(undefined, 'en-US')
  const read = () => {
    const active = locale.getSnapshot().active
    return {
      maximum: companionChromeText('maxSuggestions', active),
      save: companionChromeText('saveSettings', active),
      closeStudio: companionChromeText('closeStudio', active),
      connection: companionChromeText('nativeConnectionDescription', active, { host: 'Claude Code' }),
    }
  }
  const english = read()
  assert.equal(english.maximum, 'Maximum suggestions')
  assert.equal(english.save, 'Save settings')
  assert.equal(english.closeStudio, 'Close Studio')
  assert.match(english.connection, /permission approvals and questions in Claude Code/)
  const changes = []
  const unsubscribe = locale.subscribe(() => changes.push(read()))
  locale.setPreference('zh')
  assert.equal(changes[0].maximum, '最大建议数')
  assert.equal(changes[0].save, '保存设置')
  assert.equal(changes[0].closeStudio, '关闭 Studio')
  assert.match(changes[0].connection, /仍在 Claude Code 中处理/)
  locale.setPreference('en')
  assert.deepEqual(changes[1], english)
  assert.equal(companionChromeText('language', 'zh'), '语言')
  assert.equal(companionChromeText('browserDefault', 'zh_CN'), '跟随浏览器')
  assert.doesNotMatch(companionChromeText('studioDescription', 'en'), /Read.only|\p{Script=Han}/u)
  assert.equal(companionChromeText('connecting', 'en'), 'Connecting')
  assert.equal(companionChromeText('settingsSaved', 'en'), 'Settings saved')
  unsubscribe()
})

test('Companion appearance changes do not rewrite the selected interface language', () => {
  const locale = createCompanionLocale(undefined, 'zh-CN')
  locale.setAppearance('dark')
  assert.equal(locale.getSnapshot().appearance, 'dark')
  assert.equal(locale.getSnapshot().active, 'zh')
  locale.setPreference('en', false)
  assert.equal(locale.getSnapshot().appearance, 'dark')
  assert.equal(locale.getSnapshot().active, 'en')
  assert.throws(() => locale.setAppearance('unsupported'), /Unsupported/)
})

test('Companion system appearance follows media and releases only its document presentation', async () => {
  const { JSDOM } = createRequire(new URL('../../panel/package.json', import.meta.url))('jsdom')
  const { applyCompanionAppearance, resolveCompanionAppearance } = await import('../src/locale.ts')
  assert.equal(resolveCompanionAppearance('system', true), 'dark')
  assert.equal(resolveCompanionAppearance('light', true), 'light')
  assert.equal(resolveCompanionAppearance('dark', false), 'dark')
  const doc = new JSDOM('<!doctype html><body></body>').window.document
  doc.documentElement.style.colorScheme = 'light dark'
  const listeners = new Set()
  let dark = false
  const media = { get matches() { return dark }, addEventListener: (_name, fn) => listeners.add(fn), removeEventListener: (_name, fn) => listeners.delete(fn) }
  const resolved = []
  const onResolved = value => {
    assert.equal(doc.documentElement.style.colorScheme, value, 'the reported scheme must match the actual applied document')
    resolved.push(value)
  }
  const release = applyCompanionAppearance(doc, 'system', media, onResolved)
  assert.equal(doc.documentElement.style.colorScheme, 'light')
  dark = true
  for (const notify of listeners) notify()
  assert.equal(doc.documentElement.style.colorScheme, 'dark')
  assert.equal(doc.body.hasAttribute('data-ds-dark-theme'), true)
  assert.deepEqual(resolved, ['light', 'dark'])
  release()
  assert.equal(listeners.size, 0)
  assert.equal(doc.documentElement.style.colorScheme, 'light dark')
  assert.equal(doc.body.hasAttribute('data-ds-dark-theme'), false)
  const releaseLight = applyCompanionAppearance(doc, 'light', media, onResolved)
  assert.equal(doc.documentElement.style.colorScheme, 'light')
  for (const notify of listeners) notify()
  assert.equal(doc.documentElement.style.colorScheme, 'light')
  assert.equal(resolved.at(-1), 'light', 'an explicit light preference overrides a dark system theme')
  releaseLight()
})
