import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import JSZip from 'jszip';

import { safeSegment, unpackZip, zipNote } from './zip-attachment.js';

async function withTarget(run: (target: string, root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), 'zip-attachment-'));
  try {
    await run(path.join(root, 'out'), root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const build = (files: Record<string, string>) => {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
};

const missing = (file: string) => assert.rejects(access(file));

test('unpackZip keeps folders and Czech names and drops macOS junk', async () => {
  await withTarget(async (target) => {
    const files = await unpackZip(
      await build({
        'návod/SKILL.md': 'příliš žluťoučký',
        'návod/data.csv': 'a,b',
        '__MACOSX/návod/._SKILL.md': 'x',
        'návod/.DS_Store': 'x',
      }),
      target,
    );
    assert.deepEqual(files.sort(), ['návod/SKILL.md', 'návod/data.csv']);
    assert.equal(await readFile(path.join(target, 'návod', 'SKILL.md'), 'utf8'), 'příliš žluťoučký');
  });
});

test('unpackZip never writes outside the target folder', async () => {
  await withTarget(async (target, root) => {
    const files = await unpackZip(
      await build({ '../../evil.txt': 'x', '/abs.txt': 'x', '..\\win.txt': 'x', 'C:\\w\\y.txt': 'x' }),
      target,
    );
    assert.equal(files.length, 4);
    for (const file of files) {
      const full = path.resolve(target, file);
      assert.ok(full.startsWith(target + path.sep), full);
      await access(full);
    }
    await missing(path.join(root, 'evil.txt'));
    await missing(path.join(root, 'win.txt'));
  });
});

test('names that collide or that Windows refuses still unpack', async () => {
  await withTarget(async (target) => {
    const files = await unpackZip(await build({ 'A.md': '1', 'a.md': '2', 'con.txt': '3', 'b?.md': '4' }), target);
    assert.deepEqual(files, ['A.md', 'a (2).md', '_con.txt', 'b_.md']);
  });
  assert.equal(safeSegment('..'), '');
  assert.equal(safeSegment(`${'x'.repeat(300)}.md`).length, 100);
});

test('unpackZip stops on size and count limits and leaves nothing behind', async () => {
  await withTarget(async (target) => {
    const bomb = await build({ 'ok.txt': 'ok', 'bomb.txt': '0'.repeat(3 * 1024 * 1024) });
    await assert.rejects(unpackZip(bomb, target, { files: 10, bytes: 1024 * 1024 }), /přes 1 MB/);
    await missing(target);
    await assert.rejects(unpackZip(bomb, target, { files: 1, bytes: 1e9 }), /limit je 1/);
  });
});

test('unpackZip explains a broken or empty archive', async () => {
  await withTarget(async (target) => {
    await assert.rejects(unpackZip(Buffer.from('not a zip'), target), /poškozený/);
    await assert.rejects(unpackZip(await build({}), target), /prázdný/);
  });
});

test('zipNote caps the list of files', () => {
  const note = zipNote('a.zip', '/x', Array.from({ length: 70 }, (_, i) => `${i}.md`));
  assert.match(note, /and 10 more/);
  assert.doesNotMatch(note, /- 60\.md/);
});
