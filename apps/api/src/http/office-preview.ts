import { Buffer } from 'node:buffer';

export const OFFICE_PREVIEW_MAX_INPUT_BYTES = 25 * 1024 * 1024;
export const OFFICE_PREVIEW_MAX_OUTPUT_BYTES = 50 * 1024 * 1024;
const OFFICE_EXTENSIONS = new Set(['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp']);

export function isOfficePreviewCandidate(fileName: string, detectedMime: string): boolean {
  const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
  return detectedMime === 'application/zip' && OFFICE_EXTENSIONS.has(extension);
}

export class OfficePreviewError extends Error {
  readonly reason: 'busy' | 'too_large' | 'conversion_failed';
  constructor(reason: 'busy' | 'too_large' | 'conversion_failed') { super(reason); this.reason = reason; }
}

export async function convertOfficeToPdf(rendererUrl: string, fileName: string, source: Uint8Array, fetcher: typeof fetch = fetch): Promise<Buffer> {
  if (source.byteLength > OFFICE_PREVIEW_MAX_INPUT_BYTES) throw new OfficePreviewError('too_large');
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(source)]), fileName);
  const endpoint = new URL('/forms/libreoffice/convert', rendererUrl);
  const response = await fetcher(endpoint, { method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (response.status === 429 || response.status === 503) throw new OfficePreviewError('busy');
  if (response.status === 413) throw new OfficePreviewError('too_large');
  if (!response.ok || !(response.headers.get('content-type') ?? '').toLowerCase().startsWith('application/pdf') || response.body === null) throw new OfficePreviewError('conversion_failed');
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > OFFICE_PREVIEW_MAX_OUTPUT_BYTES) {
        await reader.cancel();
        throw new OfficePreviewError('too_large');
      }
      chunks.push(Buffer.from(part.value));
    }
  } finally { reader.releaseLock(); }
  const pdf = Buffer.concat(chunks, total);
  if (pdf.length < 5 || pdf.subarray(0, 5).toString('ascii') !== '%PDF-') throw new OfficePreviewError('conversion_failed');
  return pdf;
}
