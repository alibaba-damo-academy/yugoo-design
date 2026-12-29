import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('Companion uses the canonical reconstruction output contract and Worker evidence method', () => {
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    const selected = await import(process.argv[1]), canonical = await import(process.argv[2]);
    for (const name of ['reconstructionContractPrompt', 'RECONSTRUCTION_SOURCE_BOUNDARY', 'RECONSTRUCTION_WORKER_METHOD']) {
      assert.ok(canonical[name]);
      assert.equal(selected[name], canonical[name]);
    }
  `, new URL('../src/core-entry.ts', import.meta.url).href,
  new URL('../../core/src/reconstruction-prompt.ts', import.meta.url).href], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)), timeout: 20000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
})

test('Companion build-time Core entry retains the disposition-aware advisory read', () => {
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    const selected = await import(process.argv[1]), canonical = await import(process.argv[2]);
    const { DESIGN_REVIEW_SELECTION_DESCRIPTION } = await import(new URL('./design-advisory.ts', process.argv[2]));
    assert.equal(typeof selected.DESIGN_REVIEW_SELECTION_DESCRIPTION, 'string');
    assert.equal(selected.DESIGN_REVIEW_SELECTION_DESCRIPTION, DESIGN_REVIEW_SELECTION_DESCRIPTION);
    assert.equal(typeof selected.projectAdvisoryActionRead, 'function');
    assert.equal(selected.projectAdvisoryActionRead, canonical.projectAdvisoryActionRead);
    const entry = {status:'pending',advisory:{id:'advice',items:[{title:'Who can see drafts?'}],acceptanceInstruction:'The user accepted this advice.'}};
    const result = selected.projectAdvisoryActionRead(entry);
    assert.equal(result.entry.advisory.acceptanceInstruction, undefined);
    assert.deepEqual(result.entry.advisory.items, entry.advisory.items);
    assert.ok(entry.advisory.acceptanceInstruction);
    assert.deepEqual(selected.projectAdvisoryActionRead({...entry,status:'accepted'}).entry.advisory, entry.advisory);
  `, new URL('../src/core-entry.ts', import.meta.url).href,
  new URL('../../core/src/design-advisory-journal.ts', import.meta.url).href], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)), timeout: 20000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
})

test('packaged feedback retains canonical count-based review admission', () => {
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    const selected = await import(process.argv[1]), canonical = await import(process.argv[2]);
    assert.equal(typeof selected.computeAdvisoryReviewFeedback, 'function');
    assert.equal(selected.computeAdvisoryReviewFeedback, canonical.computeAdvisoryReviewFeedback);
    const result=selected.computeAdvisoryReviewFeedback({entries:[],now:1,policy:selected.DEFAULT_DESIGN_REVIEW_POLICY});
    assert.equal(result.reason,'ready');
    assert.equal(result.waitForChange,false);
    assert.equal(result.counts.pendingItems,0);
  `, new URL('../src/core-entry.ts', import.meta.url).href,
  new URL('../../core/src/advisory-review-feedback.ts', import.meta.url).href], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)), timeout: 20000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
})

test('Companion build-time Core entry retains the canonical scenario publisher', () => {
  const script = `
    import assert from 'node:assert/strict';
    const selected = await import(process.argv[1]);
    const canonical = await import(process.argv[2]);
    assert.equal(typeof selected.operateExperience, 'function');
    assert.equal(selected.operateExperience, canonical.operateExperience);
    await assert.rejects(selected.operateExperience({}, { action: 'unsupported', id: 'demo' }), /action/i);
    await assert.rejects(selected.operateExperience({ projectFiles: () => ({}) }, { action: 'prepare', id: 'demo', sources: [] }), /Choose 1–64 relevant source files/);
  `
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', script,
    new URL('../src/core-entry.ts', import.meta.url).href,
    new URL('../../core/src/experience-service.ts', import.meta.url).href], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
  })
})

test('Companion build-time Core selection retains canonical Kit resource projection', () => {
  const script = `
    import assert from 'node:assert/strict';
    const selected = await import(process.argv[1]);
    const canonical = await import(process.argv[2]);
    assert.equal(typeof selected.projectKitResource, 'function');
    assert.equal(selected.projectKitResource, canonical.projectKitResource);
    assert.deepEqual(selected.projectKitResource('notes.md', Buffer.from('Saved context')), {
      kind: 'text', content: 'Saved context'
    });
    const opaque = selected.projectKitResource('image.png', Buffer.from([255, 0, 128]));
    assert.equal(opaque.kind, 'opaque');
    assert.equal(opaque.byteLength, 3);
    assert.match(opaque.sha256, /^[a-f0-9]{64}$/);
    assert.throws(() => selected.projectKitResource('notes.md', Buffer.from([255])));
  `
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', script,
    new URL('../src/core-entry.ts', import.meta.url).href,
    new URL('../../core/src/kit-loader.ts', import.meta.url).href], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
  })
})

test('packaged Companion Core entry retains the canonical Panel save envelope parser', () => {
  const script = `
    import assert from 'node:assert/strict';
    const selected = await import(process.argv[1]);
    const canonical = await import(process.argv[2]);
    assert.equal(typeof selected.PANEL_ARTIFACT_MAX_BYTES, 'number');
    assert.equal(selected.PANEL_ARTIFACT_MAX_BYTES, canonical.PANEL_ARTIFACT_MAX_BYTES);
    assert.equal(typeof selected.parsePanelSaveInput, 'function');
    assert.equal(selected.parsePanelSaveInput, canonical.parsePanelSaveInput);
    assert.deepEqual(selected.parsePanelSaveInput('notes', []), { artifacts: {} });
    const beforeCheckpoint = 'a'.repeat(40);
    assert.deepEqual(selected.parsePanelSaveInput('notes', { before: null, beforeCheckpoint }), { before: null, beforeCheckpoint, artifacts: undefined });
  `
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', script,
    new URL('../src/core-entry.ts', import.meta.url).href,
    new URL('../../core/src/panel-save.ts', import.meta.url).href], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
  })
})

test('packaged Companion can compose a Studio Kit with the canonical Bundle loader', () => {
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import assert from 'node:assert/strict'
    const { composeDesignKitBundles } = await import(process.argv[1])
    const canonical = await import(process.argv[2])
    assert.equal(typeof composeDesignKitBundles, 'function')
    assert.equal(composeDesignKitBundles, canonical.composeDesignKitBundles)
  `, new URL('../src/core-entry.ts', import.meta.url).href,
    new URL('../../core/src/kit-loader.ts', import.meta.url).href], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
  })
})

test('packaged Companion exposes the shared Bundle outcome projection', () => {
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import assert from 'node:assert/strict'
    const selected = await import(process.argv[1])
    const canonical = await import(process.argv[2])
    assert.equal(typeof selected.projectBundleExecutionOutcome, 'function')
    assert.equal(selected.projectBundleExecutionOutcome, canonical.projectBundleExecutionOutcome)
  `, new URL('../src/core-entry.ts', import.meta.url).href,
    new URL('../../core/src/bundle-execution-projection.ts', import.meta.url).href], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
  })
})

test('packaged Companion exposes the current saved-continuation journal lookup', () => {
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import assert from 'node:assert/strict'
    const { latestRelevantChange } = await import(process.argv[1])
    const canonical = await import(process.argv[2])
    assert.equal(typeof latestRelevantChange, 'function')
    assert.equal(latestRelevantChange, canonical.latestRelevantChange)
  `, new URL('../src/core-entry.ts', import.meta.url).href,
    new URL('../../core/src/design-execution-derivation.ts', import.meta.url).href], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
  })
})
