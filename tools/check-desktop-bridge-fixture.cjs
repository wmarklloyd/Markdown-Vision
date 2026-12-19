const assert = require('node:assert/strict');
const { createDesktopBridgeFixture } = require('./desktop-bridge-fixture.cjs');

async function main() {
  const initial = createDesktopBridgeFixture('initial-open');
  assert.deepEqual(await initial.getInitialDocument(), {
    content: '# Fixture document\n', name: 'fixture.md', documentId: 'fixture-1',
    imageBase: 'mvimage://localhost/fixture-1/',
  });
  assert.equal(await createDesktopBridgeFixture('initial-empty').getInitialDocument(), null);
  assert.equal(await createDesktopBridgeFixture('open-cancel').openMarkdownFile(), null);

  const save = async (scenario, documentId, text, saveAs) => {
    const fixture = createDesktopBridgeFixture(scenario);
    const begun = await fixture[saveAs ? 'beginSaveAs' : 'beginSave']({ documentId });
    if (begun.status !== 'ready') return begun;
    assert.equal(await fixture.writeSaveChunk(begun.saveId, 0, new TextEncoder().encode(text)), true);
    assert.equal(await fixture.writeSaveChunk(begun.saveId, 0, new Uint8Array(1)), false, 'chunks arrive in order');
    const result = await fixture.commitSave(begun.saveId);
    assert.deepEqual(fixture.calls.at(-1), ['save', documentId, text, saveAs, []]);
    return result;
  };
  const created = await save('default', null, '# New\n', true);
  assert.equal(created.status, 'saved');
  assert.equal(created.documentId, 'fixture-new', 'the first save gives a new document its id');
  assert.equal(created.name, 'saved-as.md');
  assert.equal(new TextDecoder().decode(await created.fileSession.readRange(0)), '# New\n');
  assert.equal((await save('default', 'fixture-1', '# Saved\n', false)).documentId, 'fixture-1');
  assert.deepEqual(await save('save-cancel', 'fixture-1', 'draft', false), { status: 'canceled' });
  assert.deepEqual(await save('save-error-result', 'fixture-1', 'draft', false), {
    status: 'error', message: 'Fixture save failure',
  });
  await assert.rejects(save('save-error', 'fixture-1', 'draft', false), /Fixture save failure/);
  await assert.rejects(createDesktopBridgeFixture('open-error').openMarkdownFile(), /Fixture open failure/);

  const optional = createDesktopBridgeFixture('optional-capabilities');
  for (const capability of ['listSystemFonts', 'printMarkdown', 'savePreferences', 'installUpdate', 'updateArchitecture']) {
    assert.equal(Object.hasOwn(optional, capability), false, `${capability} should be absent when unsupported`);
  }
  const subscription = createDesktopBridgeFixture();
  let opened;
  subscription.onOpenDocument((value) => { opened = value; });
  subscription.emitOpen();
  assert.equal(opened.documentId, 'fixture-1');
  assert.ok(subscription.calls.some(([name]) => name === 'onOpenDocument'));
  console.log('Desktop bridge fixtures passed: initial open/empty, canceled open/save, Save As, rejected/error results, and optional capabilities.');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
