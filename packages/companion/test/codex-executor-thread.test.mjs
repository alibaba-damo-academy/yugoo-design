import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const entry = fileURLToPath(new URL('../src/plugin-cli.mjs', import.meta.url))
const kit = fileURLToPath(new URL('../../skills-web-app/', import.meta.url))
const sender = '00000000-0000-4000-8000-000000000001'
const executor = '00000000-0000-4000-8000-000000000002'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'codex thread '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const state = join(home, 'state'), projects = join(home, 'projects')
  const run = (args, id = executor, desktop = true) => {
    // Keep inherited working credentials, real profiles and desktop pipes out of the child.
    const env = { PATH: process.env.PATH, HOME: home, TMPDIR: home, CODEX_HOME: home,
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(home, 'no-gitconfig') }
    if (id !== null) env.CODEX_THREAD_ID = id
    if (desktop) env.CODEX_APP_TOOLS_PIPE_PATH = join(home, 'unused')
    const result = spawnSync(process.execPath, [entry, ...args, '--kit', kit,
      '--state-root', state, '--projects-root', projects], { cwd: home, env, encoding: 'utf8', timeout: 30000 })
    assert.ifError(result.error)
    return result
  }
  const ok = (...args) => {
    const result = run(...args)
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  const command = (input, ...extra) => ['command', '--input', input, '--host', 'codex', ...extra]
  const snapshot = () => readdirSync(join(state, 'project-management')).filter(k => k.endsWith('.json'))
    .sort().map(k => [k, readFileSync(join(state, 'project-management', k), 'utf8')])
  return { home, projects, state, run, ok, command, snapshot }
}

test('Codex takes the executor, including first new and kit, without copying a thread ID', t => {
  const { ok, command } = fixture(t)
  const a = ok(command('new Original', '--thread', sender), sender).selected
  const b = ok(command('new Intended')).selected
  assert.notEqual(a.projectId, b.projectId)
  assert.equal(ok(command('kit web_app')).selected.kit.name, 'web_app')
  assert.equal(ok(command('status', '--thread', executor)).selected.projectId, b.projectId)
  assert.equal(ok(command('status'), sender).selected.projectId, a.projectId)
  ok(command('close'))
  assert.equal(ok(command('status')).selected, undefined)
  assert.equal(ok(command('status'), sender).selected.projectId, a.projectId)
})

test('a forwarded sender ID cannot create a project, read or mutate another selection', t => {
  const { ok, command, run, snapshot, projects, state } = fixture(t)
  const rejected = input => {
    const res = run(command(input, '--thread', sender))
    assert.notEqual(res.status, 0)
    assert.match(res.stderr, /CODEX_EXECUTOR_THREAD_MISMATCH/)
    assert.equal(res.stdout, '')
    assert(!res.stderr.includes(sender) && !res.stderr.includes(executor))
  }
  rejected('new Wrong')
  assert(!existsSync(state) && !existsSync(projects))
  ok(command('new Prior', '--thread', sender), sender)
  const before = snapshot()
  for (const input of ['status','mindset web_app','new Wrong','close']) rejected(input)
  assert.deepEqual(snapshot(), before)
  assert.equal(readdirSync(projects).length, 1)
})

test('Codex desktop requires the current executor even with an explicit ID', t => {
  const { command, run, projects, state } = fixture(t)
  for (const [id, pipe] of [[null,true],['',true],['invalid',true],[null,false]]) {
    const result = run(command('new Wrong', '--thread', sender, ...(!pipe ? ['--codex-desktop'] : [])), id, pipe)
    assert.match(result.stderr, /CODEX_EXECUTOR_THREAD_REQUIRED/)
    assert.notEqual(result.status, 0)
    assert(!existsSync(state) && !existsSync(projects))
  }
})

test('desktop serve resolves the executor before any transcript access', t => {
  const { home, projects, state, run } = fixture(t)
  const transcript = join(home, 'header.jsonl')
  writeFileSync(transcript, JSON.stringify({type:'session_meta',payload:{id:sender, cwd:home}})+'\n')
  const args = ['serve','--project',projects,'--codex-desktop','--browser-access','local','--transcript',transcript]
  assert.match(run([...args, '--thread', sender]).stderr, /CODEX_EXECUTOR_THREAD_MISMATCH/)
  assert.match(run(args, null).stderr, /CODEX_EXECUTOR_THREAD_REQUIRED/)
  assert.match(run(args).stderr, /Codex transcript UUID does not match the bound conversation/)
  assert.match(run([...args, '--thread', executor]).stderr, /Codex transcript UUID does not match the bound conversation/)
  assert(!existsSync(state) && !existsSync(projects))
})

test('plain CLI accepts explicit IDs and other hosts retain their own session bindings', t => {
  const { ok, run, command } = fixture(t)
  const manual = command('new Offline', '--thread', sender)
  const saved = ok(manual, null, false).selected
  assert.equal(ok(command('status', '--thread', sender), null, false).selected.projectId, saved.projectId)
  assert.notEqual(run(command('status'), null, false).status, 0)
  assert.equal(ok(command('status'), executor, false).selected, undefined)
  const args = ['command','--host','qoder','--thread',sender,'--input']
  const q = ok([...args,'new Qoder']).selected
  assert.equal(ok([...args,'status']).selected.projectId, q.projectId)
  assert.notEqual(q.projectId, saved.projectId)
})
