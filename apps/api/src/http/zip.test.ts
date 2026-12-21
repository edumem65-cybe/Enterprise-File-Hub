import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createZipStream } from './zip.ts';

test('ZIP stream emits a valid stored archive with safe UTF-8 entry names', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'filehub-zip-'));
  try {
    const file = path.join(dir, 'source.txt');
    await writeFile(file, 'hello zip');
    const chunks: Buffer[] = [];
    for await (const chunk of createZipStream([{ name: '../گزارش.txt', path: file }])) chunks.push(chunk);
    const archive = Buffer.concat(chunks);
    assert.equal(archive.readUInt32LE(0), 0x04034b50);
    assert.equal(archive.readUInt32LE(archive.length - 22), 0x06054b50);
    assert.ok(archive.includes(Buffer.from('.._گزارش.txt', 'utf8')));
    assert.ok(!archive.includes(Buffer.from('../گزارش.txt', 'utf8')));
    assert.ok(archive.includes(Buffer.from('hello zip')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
