import { open, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';

export type ArchivePolicyResult =
  | { kind: 'safe' }
  | { kind: 'reject'; reason: 'archive_limit' | 'archive_policy_violation' };

const MAX_ENTRIES = 10_000;
const MAX_CENTRAL_DIRECTORY_BYTES = 16 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 20n * 1024n * 1024n * 1024n;
const MAX_COMPRESSION_RATIO = 1_000n;

function u16(b: Buffer, o: number): number { return b.readUInt16LE(o); }
function u32(b: Buffer, o: number): number { return b.readUInt32LE(o); }

function unsafeArchiveName(name: string): boolean {
  const normalized = name.replace(/\\/g, '/');
  return normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized) ||
    normalized.split('/').some((part) => part === '..') || name.includes('\0');
}

async function inspectZip(path: string, size: bigint): Promise<ArchivePolicyResult> {
  const fh = await open(path, 'r');
  try {
    const tailSize = Number(size < 65_557n ? size : 65_557n);
    if (tailSize < 22) return { kind: 'reject', reason: 'archive_policy_violation' };
    const tail = Buffer.alloc(tailSize);
    await fh.read(tail, 0, tailSize, Number(size) - tailSize);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return { kind: 'reject', reason: 'archive_policy_violation' };
    const disk = u16(tail, eocd + 4);
    const centralDisk = u16(tail, eocd + 6);
    const entriesOnDisk = u16(tail, eocd + 8);
    const entries = u16(tail, eocd + 10);
    const centralBytes = u32(tail, eocd + 12);
    const centralOffset = u32(tail, eocd + 16);
    const commentLength = u16(tail, eocd + 20);
    if (disk !== 0 || centralDisk !== 0 || entriesOnDisk !== entries || eocd + 22 + commentLength > tail.length) {
      return { kind: 'reject', reason: 'archive_policy_violation' };
    }
    if (entries === 0xffff || centralBytes === 0xffffffff || centralOffset === 0xffffffff) {
      return { kind: 'reject', reason: 'archive_limit' }; // ZIP64 is not inspected by this bounded parser
    }
    if (entries > MAX_ENTRIES || centralBytes > MAX_CENTRAL_DIRECTORY_BYTES ||
        BigInt(centralOffset) + BigInt(centralBytes) > size) {
      return { kind: 'reject', reason: 'archive_limit' };
    }
    const central = Buffer.alloc(centralBytes);
    await fh.read(central, 0, centralBytes, centralOffset);
    let cursor = 0;
    let expanded = 0n;
    let parsed = 0;
    while (cursor < central.length) {
      if (cursor + 46 > central.length || u32(central, cursor) !== 0x02014b50) {
        return { kind: 'reject', reason: 'archive_policy_violation' };
      }
      const flags = u16(central, cursor + 8);
      const compressed = u32(central, cursor + 20);
      const uncompressed = u32(central, cursor + 24);
      const nameLength = u16(central, cursor + 28);
      const extraLength = u16(central, cursor + 30);
      const entryCommentLength = u16(central, cursor + 32);
      const externalAttrs = u32(central, cursor + 38);
      const recordLength = 46 + nameLength + extraLength + entryCommentLength;
      if (cursor + recordLength > central.length) return { kind: 'reject', reason: 'archive_policy_violation' };
      const name = central.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
      if (unsafeArchiveName(name)) return { kind: 'reject', reason: 'archive_policy_violation' };
      if ((flags & 0x1) !== 0) return { kind: 'reject', reason: 'archive_policy_violation' }; // encrypted entries cannot be inspected
      const unixMode = externalAttrs >>> 16;
      if ((unixMode & 0xf000) === 0xa000) return { kind: 'reject', reason: 'archive_policy_violation' }; // symlink
      if (compressed === 0xffffffff || uncompressed === 0xffffffff) return { kind: 'reject', reason: 'archive_limit' };
      expanded += BigInt(uncompressed);
      if (expanded > MAX_EXPANDED_BYTES) return { kind: 'reject', reason: 'archive_limit' };
      if (uncompressed > 0 && (compressed === 0 || BigInt(uncompressed) > BigInt(compressed) * MAX_COMPRESSION_RATIO)) {
        return { kind: 'reject', reason: 'archive_limit' };
      }
      cursor += recordLength;
      parsed++;
    }
    if (parsed !== entries) return { kind: 'reject', reason: 'archive_policy_violation' };
    return { kind: 'safe' };
  } finally {
    await fh.close();
  }
}

async function inspectGzip(path: string, size: bigint): Promise<ArchivePolicyResult> {
  if (size < 18n) return { kind: 'reject', reason: 'archive_policy_violation' };
  let expanded = 0n;
  const stream = createReadStream(path).pipe(createGunzip());
  try {
    for await (const chunk of stream) {
      expanded += BigInt((chunk as Buffer).length);
      if (expanded > MAX_EXPANDED_BYTES || expanded > size * MAX_COMPRESSION_RATIO) {
        stream.destroy();
        return { kind: 'reject', reason: 'archive_limit' };
      }
    }
    return { kind: 'safe' };
  } catch {
    return { kind: 'reject', reason: 'archive_policy_violation' };
  }
}

// Bounded metadata-only archive inspection: never extracts untrusted paths to disk.
export async function inspectArchive(path: string, mime: string | null | undefined): Promise<ArchivePolicyResult> {
  if (mime !== 'application/zip' && mime !== 'application/gzip') return { kind: 'safe' };
  try {
    const info = await stat(path);
    return mime === 'application/zip' ? inspectZip(path, BigInt(info.size)) : inspectGzip(path, BigInt(info.size));
  } catch {
    return { kind: 'reject', reason: 'archive_policy_violation' };
  }
}
