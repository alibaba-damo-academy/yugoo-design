import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AutoPanelReconcileFence } from '../src/auto-panel-reconcile-fence.ts'

test('newer project event wins when two workspace reads finish in reverse order', async () => {
  const fence = new AutoPanelReconcileFence()
  let releaseOld
  const oldRead = new Promise(resolve => { releaseOld = resolve })
  const admitted = []
  const reconcile = async (sequence, read) => {
    fence.event('agent-a', sequence, 'design-changed')
    if (!fence.begin('project-a', sequence)) return
    const target = await read
    if (fence.currentAgent('agent-a', sequence) && fence.current('project-a', sequence)) admitted.push(target)
  }
  const older = reconcile(1, oldRead)
  await reconcile(2, Promise.resolve('new revision'))
  releaseOld('old revision')
  await older
  assert.deepEqual(admitted, ['new revision'])
  assert.equal(fence.begin('project-a', 1), false)
  assert.equal(fence.begin('project-b', 1), true, 'other projects are independent')
  fence.dispose()
})

test('close invalidates an old read and reopening the same target has a new attempt owner', async () => {
  const fence = new AutoPanelReconcileFence()
  const initialOwner = fence.event('agent-a', 1, 'selection-changed')
  assert.equal(fence.begin('project-a', 1), true)
  fence.event('agent-a', 2, 'selection-changed')
  assert.equal(initialOwner.signal.aborted, true)
  assert.equal(fence.currentAgent('agent-a', 1), false)
  const reopenedOwner = fence.event('agent-a', 3, 'selection-changed')
  assert.notEqual(reopenedOwner.id, initialOwner.id)
  assert.equal(fence.currentAgent('agent-a', 3), true)
  assert.equal(fence.begin('project-a', 3), true)
  fence.dispose()
  assert.equal(reopenedOwner.signal.aborted, true)
})

test('a fresh read in one binding preserves active work and independent sessions', () => {
  const fence = new AutoPanelReconcileFence()
  const initial = fence.event('a', 1, 'workspace-restored')
  const other = fence.event('b', 2, 'selection-changed')
  const settled = fence.event('a', 3, 'workspace-restored')
  assert.equal(fence.currentAgent('a', 1), false)
  assert.equal(initial.id, settled.id)
  assert.equal(initial.signal, settled.signal)
  assert.equal(initial.signal.aborted, false)
  fence.event('a', 4, 'selection-changed')
  assert.equal(settled.signal.aborted, true)
  assert.equal(other.signal.aborted, false)
  fence.dispose()
})
