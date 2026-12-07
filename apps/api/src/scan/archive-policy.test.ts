import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { inspectArchive } from './archive-policy.ts';

function zipEntry(name:string,compressed:number,uncompressed:number,mode=0o100644):Buffer{
  const n=Buffer.from(name);
  const h=Buffer.alloc(46);
  h.writeUInt32LE(0x02014b50,0);h.writeUInt16LE(0x0314,4);h.writeUInt16LE(20,6);
  h.writeUInt32LE(compressed,20);h.writeUInt32LE(uncompressed,24);
  h.writeUInt16LE(n.length,28);h.writeUInt32LE((mode*0x10000)>>>0,38);
  return Buffer.concat([h,n]);
}
function zip(entries:Array<{name:string;compressed:number;uncompressed:number;mode?:number}>):Buffer{
  const cd=Buffer.concat(entries.map(e=>zipEntry(e.name,e.compressed,e.uncompressed,e.mode)));
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(cd.length,12);end.writeUInt32LE(0,16);
  return Buffer.concat([cd,end]);
}
function withFile(bytes:Buffer,fn:(p:string)=>Promise<void>):Promise<void>{
  const dir=mkdtempSync(path.join(tmpdir(),'archive-policy-'));
  const p=path.join(dir,'payload');writeFileSync(p,bytes);
  return fn(p).finally(()=>rmSync(dir,{recursive:true,force:true}));
}

test('safe ZIP metadata is accepted without extracting entries',async()=>{
  await withFile(zip([{name:'docs/readme.txt',compressed:80,uncompressed:100}]),async p=>{
    assert.deepEqual(await inspectArchive(p,'application/zip'),{kind:'safe'});
  });
});

test('ZIP path traversal and symlink entries are rejected',async()=>{
  await withFile(zip([{name:'../../outside.txt',compressed:20,uncompressed:20}]),async p=>{
    assert.deepEqual(await inspectArchive(p,'application/zip'),{kind:'reject',reason:'archive_policy_violation'});
  });
  await withFile(zip([{name:'link',compressed:20,uncompressed:20,mode:0o120777}]),async p=>{
    assert.deepEqual(await inspectArchive(p,'application/zip'),{kind:'reject',reason:'archive_policy_violation'});
  });
});

test('ZIP expansion bombs and ZIP64 archives are rejected by bounded limits',async()=>{
  await withFile(zip([{name:'bomb.bin',compressed:1,uncompressed:5000}]),async p=>{
    assert.deepEqual(await inspectArchive(p,'application/zip'),{kind:'reject',reason:'archive_limit'});
  });
  const z=zip([{name:'large.bin',compressed:0xffffffff,uncompressed:0xffffffff}]);
  await withFile(z,async p=>{
    assert.deepEqual(await inspectArchive(p,'application/zip'),{kind:'reject',reason:'archive_limit'});
  });
});

test('malformed ZIP and oversized entry counts fail closed',async()=>{
  await withFile(Buffer.from('PK\\x03\\x04not-a-zip'),async p=>{
    assert.deepEqual(await inspectArchive(p,'application/zip'),{kind:'reject',reason:'archive_policy_violation'});
  });
  await withFile(zip(Array.from({length:10001},(_,i)=>({name:'f'+i,compressed:1,uncompressed:1}))),async p=>{
    assert.deepEqual(await inspectArchive(p,'application/zip'),{kind:'reject',reason:'archive_limit'});
  });
});

test('gzip metadata is bounded and ordinary gzip remains eligible for antivirus scanning',async()=>{
  await withFile(gzipSync(Buffer.from('ordinary archive payload')),async p=>{
    assert.deepEqual(await inspectArchive(p,'application/gzip'),{kind:'safe'});
  });
});
