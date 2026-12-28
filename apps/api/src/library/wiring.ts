import type { LibraryService } from './library-routes.ts';

// Holds the library service once the composition root has connected it to the database.
// Routes read it on each request. Until it is set (for example in the in-memory mode) the library answers 503.

let current: LibraryService | null = null;

export function setLibraryService(service: LibraryService | null): void {
  current = service;
}

export function libraryService(): LibraryService {
  if (current === null) {
    throw Object.assign(new Error('library_unavailable'), { code: 'library_unavailable' });
  }
  return current;
}
