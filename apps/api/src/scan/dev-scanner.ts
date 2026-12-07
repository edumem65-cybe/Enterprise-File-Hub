import { open } from 'node:fs/promises';
import type { ScanResult } from '../upload/state-machine.ts';
import type { Scanner } from './clamd.ts';

// NOT FOR PRODUCTION. Lets the whole flow run on a laptop without ClamAV: only recognises the standard EICAR test file.
export class DevScanner implements Scanner {
  async scan(path: string): Promise<ScanResult> {
    const fh = await open(path, 'r');
    try {
      const buf = Buffer.alloc(1_000_000);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      return buf.subarray(0, bytesRead).includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? { kind: 'infected', signature: 'Eicar-Test-Signature (dev scanner)' } : { kind: 'clean' };
    } finally {
      await fh.close();
    }
  }
}
