import { createReadStream } from 'node:fs';

export interface ZipInput { name: string; path: string; }
interface CentralEntry { header: Buffer; offset: number; }

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function updateCrc(crc: number, chunk: Buffer): number {
  let value = crc;
  for (const byte of chunk) value = (crcTable[(value ^ byte) & 0xff] as number) ^ (value >>> 8);
  return value >>> 0;
}

function safeZipName(name: string): Buffer {
  const safe = name.replace(/[\\/]+/g, '_').replace(/[\r\n\0]/g, '_').slice(0, 240) || 'file';
  return Buffer.from(safe, 'utf8');
}

export async function* createZipStream(entries: ZipInput[]): AsyncGenerator<Buffer> {
  const central: CentralEntry[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = safeZipName(entry.name);
    const localOffset = offset;
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0808, 6); // UTF-8 names and trailing data descriptor
    local.writeUInt16LE(0, 8); // stored; no CPU-heavy compression in the API process
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12); // deterministic DOS date: 1980-01-01
    local.writeUInt32LE(0, 14); local.writeUInt32LE(0, 18); local.writeUInt32LE(0, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    offset += local.length;
    yield local;

    let crc = 0xffffffff;
    let size = 0;
    for await (const raw of createReadStream(entry.path)) {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      size += chunk.length;
      if (size > 0xffffffff) throw new Error('ZIP64 entry size is not supported');
      crc = updateCrc(crc, chunk);
      offset += chunk.length;
      yield chunk;
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc, 4);
    descriptor.writeUInt32LE(size, 8);
    descriptor.writeUInt32LE(size, 12);
    offset += descriptor.length;
    yield descriptor;

    const header = Buffer.alloc(46 + name.length);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4); header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0808, 8); header.writeUInt16LE(0, 10);
    header.writeUInt16LE(0, 12); header.writeUInt16LE(0x21, 14);
    header.writeUInt32LE(crc, 16); header.writeUInt32LE(size, 20); header.writeUInt32LE(size, 24);
    header.writeUInt16LE(name.length, 28); header.writeUInt16LE(0, 30); header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34); header.writeUInt16LE(0, 36); header.writeUInt32LE(0, 38);
    header.writeUInt32LE(localOffset, 42); name.copy(header, 46);
    central.push({ header, offset: localOffset });
  }

  const centralOffset = offset;
  for (const item of central) { offset += item.header.length; yield item.header; }
  const centralSize = offset - centralOffset;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
  end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(centralOffset, 16); end.writeUInt16LE(0, 20);
  yield end;
}
