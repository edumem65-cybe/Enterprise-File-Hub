import { Buffer } from 'node:buffer';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertOfficeToPdf, isOfficePreviewCandidate, OFFICE_PREVIEW_MAX_OUTPUT_BYTES, OfficePreviewError } from './office-preview.ts';

test('Office preview only accepts ZIP-backed non-macro OOXML and OpenDocument extensions', () => {
  assert.equal(isOfficePreviewCandidate('report.docx', 'application/zip'), true);
  assert.equal(isOfficePreviewCandidate('book.xlsx', 'application/zip'), true);
  assert.equal(isOfficePreviewCandidate('slides.pptx', 'application/zip'), true);
  assert.equal(isOfficePreviewCandidate('notes.odt', 'application/zip'), true);
  assert.equal(isOfficePreviewCandidate('macro.docm', 'application/zip'), false);
  assert.equal(isOfficePreviewCandidate('legacy.doc', 'application/x-ole-storage'), false);
  assert.equal(isOfficePreviewCandidate('archive.zip', 'application/zip'), false);
});

test('Office conversion uploads one file and validates the resulting PDF', async () => {
  let called = false;
  const fetcher: typeof fetch = async (input, init) => {
    called = true;
    assert.equal(String(input), 'http://127.0.0.1:3001/forms/libreoffice/convert');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.ok(init?.body instanceof FormData);
    const file = (init.body as FormData).get('files') as File;
    assert.equal(file.name, 'report.docx');
    return new Response(Buffer.from('%PDF-1.7\\npreview'), { status: 200, headers: { 'content-type': 'application/pdf' } });
  };
  const result = await convertOfficeToPdf('http://127.0.0.1:3001', 'report.docx', new Uint8Array([0x50, 0x4b, 0x03, 0x04]), fetcher);
  assert.equal(called, true);
  assert.equal(result.subarray(0, 5).toString('ascii'), '%PDF-');
});

test('Office conversion fails closed for renderer overload and oversized output', async () => {
  const busy: typeof fetch = async () => new Response('busy', { status: 429 });
  await assert.rejects(convertOfficeToPdf('http://renderer', 'report.docx', new Uint8Array([1]), busy), (e: unknown) => e instanceof OfficePreviewError && e.reason === 'busy');
  const large = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(OFFICE_PREVIEW_MAX_OUTPUT_BYTES + 1)); controller.close(); } });
  const tooLarge: typeof fetch = async () => new Response(large, { status: 200, headers: { 'content-type': 'application/pdf' } });
  await assert.rejects(convertOfficeToPdf('http://renderer', 'report.docx', new Uint8Array([1]), tooLarge), (e: unknown) => e instanceof OfficePreviewError && e.reason === 'too_large');
});
