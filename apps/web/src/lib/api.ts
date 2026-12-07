'use client';

let csrfToken: string | null = null;

export type ApiProblem = { code?: string; title?: string; status?: number; errors?: { field: string; code: string }[] };

export class ApiError extends Error {
  status: number;
  code: string;
  details: ApiProblem;
  constructor(status: number, details: ApiProblem) {
    super(details.title ?? details.code ?? 'خطای ارتباط با سرور');
    this.status = status;
    this.code = details.code ?? 'request_failed';
    this.details = details;
  }
}

export function setCsrfToken(token: string | null) {
  csrfToken = token;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const method = (init.method ?? 'GET').toUpperCase();
  if (init.body !== undefined && !(init.body instanceof FormData) && !(init.body instanceof Blob) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrfToken) headers.set('X-CSRF-Token', csrfToken);
  const response = await fetch(path, { ...init, method, headers, credentials: 'same-origin', cache: 'no-store' });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({})) as T & ApiProblem;
  if (!response.ok) {
    if (response.status === 401) setCsrfToken(null);
    throw new ApiError(response.status, body);
  }
  return body;
}

export const json = (value: unknown) => JSON.stringify(value);

function base64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export type UploadProgress = { name: string; sent: number; total: number; state: 'uploading' | 'complete' | 'error'; message?: string };

export async function uploadTus(
  file: File,
  folderId: string,
  onProgress: (progress: UploadProgress) => void,
): Promise<void> {
  const headers = (extra: Record<string, string> = {}) => ({
    ...extra,
    ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
  });
  const uploads = await api<{ sessionId: string; fileName: string; offset: string; size: string; state: string }[]>('/api/v1/uploads');
  const fingerprint = `${file.name}:${file.size}:${file.lastModified}`;
  const rememberedId = localStorage.getItem(`filehub:tus:${fingerprint}`);
  let existing = uploads.find((u) => u.sessionId === rememberedId && u.fileName === file.name && Number(u.size) === file.size && ['created', 'uploading'].includes(u.state));
  let uploadUrl = '';
  let offset = 0;
  if (existing) {
    uploadUrl = `/files-upload/${encodeURIComponent(existing.sessionId)}`;
    const head = await fetch(uploadUrl, { method: 'HEAD', headers: headers({ 'Tus-Resumable': '1.0.0' }), credentials: 'same-origin', cache: 'no-store' });
    if (head.ok) offset = Number(head.headers.get('Upload-Offset') ?? existing.offset);
    else existing = undefined;
  }
  if (!existing) {
    const metadata = [
      `filename ${base64Utf8(file.name)}`,
      `folderId ${base64Utf8(folderId)}`,
    ].join(',');
    const created = await fetch('/files-upload', {
      method: 'POST',
      headers: headers({ 'Tus-Resumable': '1.0.0', 'Upload-Length': String(file.size), 'Upload-Metadata': metadata }),
      credentials: 'same-origin',
    });
    if (!created.ok) {
      const problem = await created.json().catch(() => ({}));
      throw new ApiError(created.status, problem);
    }
    const location = created.headers.get('Location');
    if (!location) throw new Error('سرور نشانی نشست آپلود را برنگرداند');
    uploadUrl = new URL(location, window.location.origin).pathname;
    localStorage.setItem(`filehub:tus:${fingerprint}`, decodeURIComponent(uploadUrl.split('/').pop() ?? ''));
  }
  const chunkSize = 8 * 1024 * 1024;
  onProgress({ name: file.name, sent: offset, total: file.size, state: 'uploading' });
  while (offset < file.size) {
    const end = Math.min(offset + chunkSize, file.size);
    let attempt = 0;
    while (true) {
      try {
        const response = await fetch(uploadUrl, {
          method: 'PATCH',
          headers: headers({
            'Tus-Resumable': '1.0.0',
            'Upload-Offset': String(offset),
            'Content-Type': 'application/offset+octet-stream',
          }),
          body: file.slice(offset, end),
          credentials: 'same-origin',
        });
        if (response.status === 204) {
          offset = Number(response.headers.get('Upload-Offset') ?? end);
          break;
        }
        if (response.status === 409) {
          const head = await fetch(uploadUrl, { method: 'HEAD', headers: headers({ 'Tus-Resumable': '1.0.0' }), credentials: 'same-origin' });
          if (head.ok) {
            offset = Number(head.headers.get('Upload-Offset') ?? offset);
            break;
          }
        }
        const problem = await response.json().catch(() => ({}));
        throw new ApiError(response.status, problem);
      } catch (error) {
        if (error instanceof ApiError && error.status < 500 && error.status !== 429) throw error;
        attempt += 1;
        if (attempt > 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** attempt, 8000)));
        const head = await fetch(uploadUrl, { method: 'HEAD', headers: headers({ 'Tus-Resumable': '1.0.0' }), credentials: 'same-origin' });
        if (head.ok) offset = Number(head.headers.get('Upload-Offset') ?? offset);
      }
    }
    onProgress({ name: file.name, sent: offset, total: file.size, state: 'uploading' });
  }
  onProgress({ name: file.name, sent: file.size, total: file.size, state: 'complete' });
  localStorage.removeItem(`filehub:tus:${fingerprint}`);\n  localStorage.removeItem(`filehub:tus:${fingerprint}`);
}
