# Phases 4-6 implementation contract

This document defines the persisted model and the API/UI acceptance boundary for Document Management, Document Intelligence and Management Reporting.

## Phase 4 — Document Management

- Document types are scoped to an organization unit (or global when the scope is null), carry a stable code and configure numbering, review requirement and default validity.
- A file can carry a type, unique document number, lifecycle state, validity deadline, archive timestamp and JSON metadata.
- Metadata definitions are typed (text, number, date, boolean, select, multi-select); validation must happen in the API, not by trusting arbitrary JSON.
- Tags are organization-scoped and attached to files through a many-to-many relation.
- Review requests pin the exact file version submitted. Only assigned reviewers or authorized managers may decide; approval/rejection and comments must be audited. A newer file version must not silently replace the reviewed version.
- Legal Hold and immutable retention remain stronger than archive/purge actions. Archiving must not be treated as deletion.
- Expiry reminders must be delivered by a worker and must be deduplicated per file/deadline.

## Phase 5 — Search and document intelligence

- Search must begin with the caller's authorized owner/org-unit scope; filtering after a global query is not acceptable.
- Structured filters: name, owner, org unit, created/updated/validity date, type, status, tags and typed metadata.
- Full-text indexing stores extracted text only, linked to the exact immutable version. A worker claims extraction jobs with a lease and retries failures.
- OCR and format extraction are pluggable adapters. Unsupported, encrypted, oversized and failed documents must be explicit states, not silently indexed as empty text.
- Search results must re-check current access before returning snippets or opening content. Snippets must not reveal text from inaccessible files.
- Related-document suggestions must be based only on documents the caller can access. AI classification is opt-in, auditable, and never changes access permissions or document lifecycle automatically.
- Saved searches are private by default. Shared searches require an explicit permission check.

## Phase 6 — Management reporting

- Reports are server-side aggregates, not counts computed from the current browser page.
- Every report query is scoped to the requesting manager's organization/branch and role. Cross-organization aggregation is reserved for explicitly authorized top-level administrators.
- Initial report dimensions: time range, organizational unit, actor, document type, lifecycle/review/scan status.
- Metrics: active users, active documents, storage bytes, uploads/downloads, shares, audit activity, quota usage, quarantined/rejected/failed versions, review backlog and expiring documents.
- Excel and PDF exports must reuse the same scoped query and filters as the on-screen report. Export jobs must be bounded and audited.
- Metrics and reports must not expose file names, extracted text, or user-level details to a role that cannot access those records.

## Security and operational acceptance

- PostgreSQL and MemoryRepo behavior must agree for domain behavior.
- Every state-changing operation writes an append-only audit event.
- Database migrations run in CI against PostgreSQL 16.
- API policy tests cover cross-org IDOR, reviewer impersonation, version pinning, Legal Hold, expired share access and search-snippet leakage.
- OCR/AI integrations are disabled unless an operator configures a supported provider and resource limits.
