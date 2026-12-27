import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, call, stop } from './fixtures/authoring-sdk.mjs'

test('native model reads source and one diff while the UI receives the complete save request', { timeout: 15000 }, async t => {
  const changes = [{ path: 'panel.yaml', content: 'new board' }]
  const f = await fixture(t, { step: n => [
    call('studio_authoring_read', { paths: ['panel.yaml'] }),
    call('studio_authoring_prepare', { changes }),
    stop(),
  ][n] })
  const full = await f.request.ports.prepare({ changes })
  full.candidate.diff = [{ path: 'panel.yaml', before: 'old board', after: 'new board' }]
  full.candidate.diagnostics = [{ code: 'preview.definition', message: 'ui.board: board detail sections must share the owner records and bind nested fields without creation' }]
  full.candidate.valid = false
  const receipts = [], prepared = []
  f.ctx.on('tools/result', (exec, result) => {
    if (!result.isError) receipts.push(JSON.parse(result.content.find(block => block.type === 'text').text))
  })
  const run = await f.adapter.start({ ...f.request, ports: { ...f.request.ports, prepare: async () => full },
    onPrepared: receipt => prepared.push(receipt) })
  assert.equal((await run.result).status, 'completed')
  assert.equal(receipts.length, 2)
  assert.deepEqual(receipts[0].files, [{ path: 'panel.yaml', content: 'old source' }])
  assert.equal(receipts[0].components, undefined)
  assert.equal(receipts[1].components, undefined)
  assert.match(receipts[1].repairHint, /board.detail_fields/)
  assert.equal(receipts[0].repairHint, undefined)
  assert.equal(full.repairHint, undefined)
  assert.deepEqual(receipts[1].candidate, full.candidate)
  assert.deepEqual(receipts[1].request, { id: full.request.id, expectedRevision: 1, changedPaths: ['panel.yaml'] })
  assert.deepEqual(run.readPrepared(), full)
  assert.deepEqual(prepared, [full])
})
