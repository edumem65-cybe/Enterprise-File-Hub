'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './documents-page.css';

// Documents in the new design: review inbox, search with filters, a detail panel for the selected document
// (type, number, validity, tags, metadata, review flow, comments), and a catalog and expiry panel for managers.
// Same endpoints as the existing document panel.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type DocType = { id: string; code: string; name: string; requiresReview: boolean };
type Tag = { id: string; name: string; color?: string };
type Definition = { id: string; fieldKey: string; label: string; valueType: string; isRequired: boolean; isSearchable?: boolean; options: string[] };
type Details = { documentTypeId: string | null; documentNumber: string | null; documentStatus: string; validUntil: number | null; metadata: Record<string, unknown> };
type DocComment = { id: string; authorId: string; body: string; createdAt: number };
type AISuggestion = { suggestedTypeId: string; confidence: number; explanation: string };
type ReviewRow = {
  review: { id: string; fileId?: string; status: string; versionId: string; currentStep: number; submittedAt: number };
  fileName?: string;
  steps: { id: string; stepNo: number; reviewerId: string; decision: string; comment: string | null }[];
  events: { action: string; comment: string | null; occurredAt: number }[];
};
type SearchResult = {
  file: { id: string; name: string };
  documentTypeName: string | null;
  documentNumber: string | null;
  documentStatus: string;
  validUntil: number | null;
  snippet: string;
  tagNames: string[];
};
type Expiring = { fileId: string; name: string; validUntil: number };
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };

const STATUS_TEXT: Record<string, string> = {
  draft: 'پیش‌نویس',
  in_review: 'در حال بررسی',
  approved: 'تأییدشده',
  rejected: 'ردشده',
  expired: 'منقضی',
  archived: 'بایگانی',
};
const STATUS_TONE: Record<string, string> = {
  draft: 'idle',
  in_review: 'wait',
  approved: 'ok',
  rejected: 'bad',
  expired: 'bad',
  archived: 'idle',
};
const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const day = (ms: number | null | undefined) => (ms ? new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(ms)) : '—');
const dayTime = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));
const toInputDate = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');

export default function DocumentsPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [types, setTypes] = useState<DocType[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [inbox, setInbox] = useState<ReviewRow[]>([]);
  const [expiring, setExpiring] = useState<Expiring[]>([]);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [definitions, setDefinitions] = useState<Definition[]>([]);
  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [comments, setComments] = useState<DocComment[]>([]);
  const [aiSuggestion, setAiSuggestion] = useState<AISuggestion | null>(null);
  const [newComment, setNewComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const loadCatalog = useCallback(async () => {
    const [t, g] = await Promise.all([api<DocType[]>('/api/v1/document-types'), api<Tag[]>('/api/v1/document-tags')]);
    setTypes(t);
    setTags(g);
  }, []);

  const loadInbox = useCallback(async () => {
    setInbox(await api<ReviewRow[]>('/api/v1/reviews/inbox'));
  }, []);

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      await Promise.all([loadCatalog(), loadInbox()]);
      if (me.user.role !== 'user') {
        setExpiring(await api<Expiring[]>('/api/v1/document-expiry?days=90').catch(() => [] as Expiring[]));
      }
      setView({ kind: 'ready', me });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری اسناد انجام نشد.' });
    }
  }, [loadCatalog, loadInbox]);

  useEffect(() => { void load(); }, [load]);

  const runSearch = async () => {
    if (query.trim().length < 2) { setNotice({ kind: 'error', text: 'برای جست‌وجو حداقل دو نویسه وارد کنید.' }); return; }
    setSearching(true); setNotice(null);
    try {
      const params = new URLSearchParams({ q: query.trim(), limit: '50' });
      if (typeFilter) params.set('typeId', typeFilter);
      if (statusFilter) params.set('status', statusFilter);
      setResults(await api<SearchResult[]>(`/api/v1/search/documents?${params}`));
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'جست‌وجو انجام نشد.' });
    } finally {
      setSearching(false);
    }
  };

  const openDocument = async (fileId: string) => {
    setSelectedId(fileId); setNotice(null);
    try {
      const [doc, revs] = await Promise.all([
        api<{ details: Details | null; tags: Tag[]; comments: DocComment[]; aiSuggestion: AISuggestion | null }>(`/api/v1/files/${fileId}/document`),
        api<ReviewRow[]>(`/api/v1/files/${fileId}/reviews`),
      ]);
      const d = doc.details ?? { documentTypeId: null, documentNumber: null, documentStatus: 'draft', validUntil: null, metadata: {} };
      setDetails(d);
      setSelectedTags(doc.tags.map((t) => t.id));
      setComments(doc.comments);
      setAiSuggestion(doc.aiSuggestion);
      setReviews(revs);
      setDefinitions(d.documentTypeId ? await api<Definition[]>(`/api/v1/document-types/${d.documentTypeId}/metadata-definitions`) : []);
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'بارگذاری سند انجام نشد.' });
    }
  };

  const changeType = async (typeId: string) => {
    setDetails((d) => (d ? { ...d, documentTypeId: typeId || null } : d));
    setDefinitions(typeId ? await api<Definition[]>(`/api/v1/document-types/${typeId}/metadata-definitions`) : []);
  };

  const saveDocument = async () => {
    if (!selectedId || !details) return;
    setBusy(true); setNotice(null);
    try {
      await api(`/api/v1/files/${selectedId}/document`, { method: 'PUT', body: JSON.stringify({ ...details, validUntil: details.validUntil ? new Date(details.validUntil).toISOString() : null }) });
      await api(`/api/v1/files/${selectedId}/document/tags`, { method: 'PUT', body: JSON.stringify({ tagIds: selectedTags }) });
      setNotice({ kind: 'success', text: 'مشخصات سند ذخیره شد.' });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'ذخیره سند انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  const assignNumber = async () => {
    if (!selectedId || !details?.documentTypeId) return;
    setBusy(true); setNotice(null);
    try {
      const r = await api<{ documentNumber: string }>(`/api/v1/files/${selectedId}/document/number`, { method: 'POST', body: JSON.stringify({ documentTypeId: details.documentTypeId }) });
      setDetails((d) => (d ? { ...d, documentNumber: r.documentNumber } : d));
      setNotice({ kind: 'success', text: 'شماره سند تخصیص یافت.' });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'تخصیص شماره انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  const decide = async (reviewId: string, decision: 'approved' | 'rejected') => {
    setBusy(true); setNotice(null);
    try {
      await api(`/api/v1/reviews/${reviewId}/decision`, { method: 'POST', body: JSON.stringify({ decision, comment: '' }) });
      await loadInbox();
      if (selectedId) await openDocument(selectedId);
      setNotice({ kind: 'success', text: decision === 'approved' ? 'مرحله تأیید شد.' : 'سند رد شد.' });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'ثبت تصمیم انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  const addComment = async () => {
    if (!selectedId || !newComment.trim()) return;
    setBusy(true);
    try {
      await api(`/api/v1/files/${selectedId}/document/comments`, { method: 'POST', body: JSON.stringify({ body: newComment.trim() }) });
      setNewComment('');
      const doc = await api<{ comments: DocComment[] }>(`/api/v1/files/${selectedId}/document`);
      setComments(doc.comments);
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'ثبت نظر انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  const setField = (key: string, value: unknown) =>
    setDetails((d) => (d ? { ...d, metadata: { ...d.metadata, [key]: value } } : d));

  const selectedResult = useMemo(() => results.find((r) => r.file.id === selectedId), [results, selectedId]);

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری اسناد…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن اسناد وارد حساب خود شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me } = view;
  const canManage = me.user.role !== 'user';

  return (
    <AppShell
      active="documents"
      title="اسناد"
      description="جست‌وجو، اطلاعات، گردش تأیید و نظرهای اسناد سازمانی."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      {inbox.length > 0 && (
        <section className="doc-card doc-inbox">
          <div className="doc-card-head"><h3>کارتابل بررسی</h3><span className="doc-count">{fa(inbox.length)} مورد منتظر شما</span></div>
          <ul className="doc-list">
            {inbox.map((r) => (
              <li key={r.review.id} className="doc-row">
                <div className="doc-row-body"><strong>{r.fileName ?? 'سند'}</strong><small>مرحله {fa(r.review.currentStep)} · ارسال‌شده {dayTime(r.review.submittedAt)}</small></div>
                <div className="doc-row-actions">
                  <button className="btn small" disabled={busy} onClick={() => void decide(r.review.id, 'rejected')}>رد</button>
                  <button className="btn small primary" disabled={busy} onClick={() => void decide(r.review.id, 'approved')}>تأیید</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="doc-layout">
        <section className="doc-card doc-search">
          <div className="doc-card-head"><h3>جست‌وجو</h3></div>
          <div className="doc-search-bar">
            <input className="doc-input" placeholder="نام سند، شماره، متادیتا یا متن" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void runSearch()} aria-label="جست‌وجوی اسناد" />
            <button className="btn primary" disabled={searching} onClick={() => void runSearch()}>جست‌وجو</button>
          </div>
          <div className="doc-filters">
            <select className="doc-input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="نوع سند">
              <option value="">همه‌ی انواع</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <select className="doc-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="وضعیت">
              <option value="">همه‌ی وضعیت‌ها</option>
              {Object.entries(STATUS_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>

          <ul className="doc-list">
            {results.map((r) => (
              <li key={r.file.id}>
                <button className={r.file.id === selectedId ? 'doc-result is-active' : 'doc-result'} onClick={() => void openDocument(r.file.id)}>
                  <span className="doc-result-main">
                    <strong>{r.file.name}</strong>
                    <small>{r.documentTypeName ?? 'بدون نوع'} · {r.documentNumber ?? 'بدون شماره'}</small>
                  </span>
                  <span className={`doc-pill tone-${STATUS_TONE[r.documentStatus] ?? 'idle'}`}>{STATUS_TEXT[r.documentStatus] ?? r.documentStatus}</span>
                </button>
              </li>
            ))}
          </ul>
          {results.length === 0 && <div className="doc-empty-line">برای شروع عبارتی را جست‌وجو کنید.</div>}
          {selectedResult?.snippet && <div className="doc-snippet">{selectedResult.snippet}</div>}
        </section>

        <section className="doc-card doc-detail">
          {!details && (
            <div className="doc-empty">
              <span className="doc-empty-icon" aria-hidden="true">▧</span>
              <strong>سندی انتخاب نشده است</strong>
              <p>یک نتیجه‌ی جست‌وجو را انتخاب کنید تا مشخصات و گردش آن را ببینید.</p>
            </div>
          )}

          {details && (
            <>
              <div className="doc-card-head">
                <h3>مشخصات سند</h3>
                <span className={`doc-pill tone-${STATUS_TONE[details.documentStatus] ?? 'idle'}`}>{STATUS_TEXT[details.documentStatus] ?? details.documentStatus}</span>
              </div>

              <div className="doc-fields">
                <label className="doc-field">
                  <span>نوع سند</span>
                  <select className="doc-input" value={details.documentTypeId ?? ''} onChange={(e) => void changeType(e.target.value)}>
                    <option value="">بدون نوع</option>
                    {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </label>
                <label className="doc-field">
                  <span>شماره سند</span>
                  <div className="doc-inline">
                    <input className="doc-input" value={details.documentNumber ?? ''} readOnly placeholder="هنوز تخصیص نیافته" />
                    <button className="btn small" disabled={busy || !details.documentTypeId || !!details.documentNumber} onClick={() => void assignNumber()}>تخصیص</button>
                  </div>
                </label>
                <label className="doc-field">
                  <span>اعتبار تا</span>
                  <input className="doc-input" type="date" value={toInputDate(details.validUntil)} onChange={(e) => setDetails((d) => (d ? { ...d, validUntil: e.target.value ? new Date(e.target.value + 'T23:59:59Z').getTime() : null } : d))} />
                </label>
                <label className="doc-field">
                  <span>وضعیت</span>
                  <select className="doc-input" value={details.documentStatus} disabled={details.documentStatus === 'in_review'} onChange={(e) => setDetails((d) => (d ? { ...d, documentStatus: e.target.value } : d))}>
                    <option value="draft">پیش‌نویس</option>
                    <option value="approved">تأییدشده</option>
                    <option value="archived">بایگانی</option>
                  </select>
                </label>
              </div>

              {definitions.length > 0 && (
                <div className="doc-section">
                  <h4>اطلاعات تکمیلی</h4>
                  <div className="doc-fields">
                    {definitions.map((d) => {
                      const value = details.metadata[d.fieldKey];
                      return (
                        <label className="doc-field" key={d.id}>
                          <span>{d.label}{d.isRequired ? ' *' : ''}</span>
                          {d.valueType === 'boolean' ? (
                            <input type="checkbox" checked={value === true} onChange={(e) => setField(d.fieldKey, e.target.checked)} />
                          ) : d.valueType === 'select' ? (
                            <select className="doc-input" value={typeof value === 'string' ? value : ''} onChange={(e) => setField(d.fieldKey, e.target.value || null)}>
                              <option value="">انتخاب کنید</option>
                              {d.options.map((o) => <option key={o} value={o}>{o}</option>)}
                            </select>
                          ) : (
                            <input
                              className="doc-input"
                              type={d.valueType === 'number' ? 'number' : d.valueType === 'date' ? 'date' : 'text'}
                              value={value == null ? '' : d.valueType === 'date' ? String(value).slice(0, 10) : String(value)}
                              onChange={(e) => setField(d.fieldKey, d.valueType === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)}
                            />
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {aiSuggestion && (
                <div className="doc-suggest">
                  <strong>پیشنهاد دسته‌بندی</strong>
                  <span>{types.find((t) => t.id === aiSuggestion.suggestedTypeId)?.name ?? 'نوع پیشنهادی'} · اطمینان {fa(Math.round(aiSuggestion.confidence * 100))}٪</span>
                  <small>{aiSuggestion.explanation}</small>
                </div>
              )}

              <div className="doc-section">
                <h4>برچسب‌ها</h4>
                <div className="doc-tags">
                  {tags.map((t) => (
                    <label key={t.id} className={selectedTags.includes(t.id) ? 'doc-tag is-on' : 'doc-tag'}>
                      <input type="checkbox" checked={selectedTags.includes(t.id)} onChange={(e) => setSelectedTags((old) => (e.target.checked ? [...old, t.id] : old.filter((x) => x !== t.id)))} />
                      {t.name}
                    </label>
                  ))}
                  {tags.length === 0 && <span className="doc-empty-line">برچسبی تعریف نشده است.</span>}
                </div>
              </div>

              <div className="doc-actions">
                <button className="btn primary" disabled={busy} onClick={() => void saveDocument()}>ذخیره مشخصات</button>
              </div>

              <div className="doc-section">
                <h4>گردش تأیید</h4>
                {reviews.length === 0 && <div className="doc-empty-line">برای این سند درخواست بررسی ثبت نشده است.</div>}
                {reviews.map((r) => (
                  <div key={r.review.id} className="doc-review">
                    <div className="doc-review-head">
                      <strong>درخواست {STATUS_TEXT[r.review.status] ?? r.review.status}</strong>
                      <small>مرحله {fa(r.review.currentStep)} از {fa(r.steps.length)}</small>
                    </div>
                    <ol className="doc-steps">
                      {r.steps.map((s) => (
                        <li key={s.id} className={`step-${s.decision}`}>
                          <span>مرحله {fa(s.stepNo)}</span>
                          <small>{s.decision === 'pending' ? 'در انتظار' : s.decision === 'approved' ? 'تأییدشده' : 'ردشده'}</small>
                        </li>
                      ))}
                    </ol>
                    {r.review.status === 'pending' && (
                      <div className="doc-actions">
                        <button className="btn small danger" disabled={busy} onClick={() => void decide(r.review.id, 'rejected')}>رد</button>
                        <button className="btn small primary" disabled={busy} onClick={() => void decide(r.review.id, 'approved')}>تأیید مرحله</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="doc-section">
                <h4>نظرها</h4>
                <ul className="doc-comments">
                  {comments.map((c) => (
                    <li key={c.id}><strong>{c.authorId.slice(0, 8)}</strong><p>{c.body}</p><small>{dayTime(c.createdAt)}</small></li>
                  ))}
                </ul>
                {comments.length === 0 && <div className="doc-empty-line">نظری ثبت نشده است.</div>}
                <div className="doc-inline">
                  <input className="doc-input" value={newComment} onChange={(e) => setNewComment(e.target.value)} placeholder="نظر خود را بنویسید" aria-label="متن نظر" />
                  <button className="btn small" disabled={busy || !newComment.trim()} onClick={() => void addComment()}>ثبت</button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {canManage && (
        <div className="doc-layout doc-manage">
          <section className="doc-card">
            <div className="doc-card-head"><h3>انواع سند</h3></div>
            <ul className="doc-list">
              {types.map((t) => (
                <li key={t.id} className="doc-row">
                  <div className="doc-row-body"><strong>{t.name}</strong><small dir="ltr">{t.code}</small></div>
                  <span className={t.requiresReview ? 'doc-pill tone-wait' : 'doc-pill tone-idle'}>{t.requiresReview ? 'نیازمند تأیید' : 'بدون تأیید'}</span>
                </li>
              ))}
            </ul>
            {types.length === 0 && <div className="doc-empty-line">هنوز نوع سندی تعریف نشده است.</div>}
          </section>

          <section className="doc-card">
            <div className="doc-card-head"><h3>اسناد نزدیک به انقضا</h3><span className="doc-count">۹۰ روز آینده</span></div>
            <ul className="doc-list">
              {expiring.map((x) => (
                <li key={x.fileId} className="doc-row">
                  <div className="doc-row-body"><strong>{x.name}</strong></div>
                  <span className="doc-pill tone-wait">{day(x.validUntil)}</span>
                </li>
              ))}
            </ul>
            {expiring.length === 0 && <div className="doc-empty-line">سندی نزدیک به انقضا نیست.</div>}
          </section>
        </div>
      )}
    </AppShell>
  );
}
