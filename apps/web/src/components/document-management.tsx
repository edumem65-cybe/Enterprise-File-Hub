'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { JalaliDatePicker } from '@/components/jalali-date-picker';

type FileChoice = { id: string; name: string };
type DocType = { id: string; code: string; name: string; requiresReview: boolean; numberingPrefix: string; numberingWidth: number; defaultValidityDays: number | null };
type Tag = { id: string; name: string; color: string };
type UserChoice = { id: string; email: string; firstName: string; lastName: string; role: string };
type OrgUnitChoice = { id: string; name: string; parentId: string | null };
type Definition = { id: string; fieldKey: string; label: string; valueType: string; isRequired: boolean; isSearchable?: boolean; options: string[] };
type Review = { fileName?: string; review: { id: string; fileId?: string; status: string; versionId: string; currentStep: number; submittedAt: number }; steps: { id: string; stepNo: number; reviewerId: string; decision: string; comment: string | null }[]; events: { action: string; comment: string | null; occurredAt: number }[] };
type Details = { documentTypeId: string | null; documentNumber: string | null; documentStatus: string; validUntil: number | null; metadata: Record<string, unknown> };
type SearchResult = { file: { id: string; name: string }; documentTypeName: string | null; documentNumber: string | null; documentStatus: string; validUntil: number | null; snippet: string; tagNames: string[] };
type SavedSearch = { id: string; name: string; querySpec: Record<string, unknown>; isShared: boolean };
type AISuggestion = { suggestedTypeId: string; confidence: number; explanation: string; model: string };

export function DocumentManagementPanel({ files, canManage, actorId }: { files: FileChoice[]; canManage: boolean; actorId: string }) {
  const [types, setTypes] = useState<DocType[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [users, setUsers] = useState<UserChoice[]>([]);
  const [orgUnits, setOrgUnits] = useState<OrgUnitChoice[]>([]);
  const [selectedFile, setSelectedFile] = useState('');
  const [selectedType, setSelectedType] = useState('');
  const [details, setDetails] = useState<Details | null>(null);
  const [definitions, setDefinitions] = useState<Definition[]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [inbox, setInbox] = useState<Review[]>([]);
  const [comments, setComments] = useState<{id:string;authorId:string;body:string;createdAt:number}[]>([]);
  const [aiSuggestion,setAiSuggestion]=useState<AISuggestion|null>(null);
  const [expiry, setExpiry] = useState<{fileId:string;name:string;validUntil:number}[]>([]);
  const [query, setQuery] = useState('');
  const [searchStatus, setSearchStatus] = useState('');
  const [searchType, setSearchType] = useState('');
  const [searchDefinitions, setSearchDefinitions] = useState<Definition[]>([]);
  const [searchMetadataKey, setSearchMetadataKey] = useState('');
  const [searchMetadataValue, setSearchMetadataValue] = useState('');
  const [searchTag, setSearchTag] = useState('');
  const [searchOwner, setSearchOwner] = useState('');
  const [searchOrgUnit, setSearchOrgUnit] = useState('');
  const [searchFrom, setSearchFrom] = useState('');
  const [searchTo, setSearchTo] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [typeName, setTypeName] = useState('');
  const [typeCode, setTypeCode] = useState('');
  const [manageTypeId, setManageTypeId] = useState('');
  const [manageTypeName, setManageTypeName] = useState('');
  const [manageTypePrefix, setManageTypePrefix] = useState('');
  const [manageTypeWidth, setManageTypeWidth] = useState('6');
  const [manageTypeRequiresReview, setManageTypeRequiresReview] = useState(false);
  const [manageTypeValidity, setManageTypeValidity] = useState('');
  const [tagName, setTagName] = useState('');
  const [fieldKey, setFieldKey] = useState('');
  const [fieldLabel, setFieldLabel] = useState('');
  const [fieldType, setFieldType] = useState('text');
  const [fieldOptions, setFieldOptions] = useState('');
  const [fieldRequired, setFieldRequired] = useState(false);
  const [fieldSearchable, setFieldSearchable] = useState(true);
  const [comment, setComment] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [reviewSteps,setReviewSteps]=useState<string[][]>([['']]);
  const [dueAt, setDueAt] = useState('');
  const [newComment, setNewComment] = useState('');
  const [inboxComment,setInboxComment]=useState('');

  const loadInbox = async () => setInbox(await api<Review[]>('/api/v1/reviews/inbox'));
  const loadCatalog = async () => {
    const [t, g] = await Promise.all([api<DocType[]>('/api/v1/document-types'), api<Tag[]>('/api/v1/document-tags')]);
    setTypes(t); setTags(g);
  };
  const loadFile = async (id: string) => {
    if (!id) { setDetails(null); setReviews([]); setTagIds([]); setAiSuggestion(null); return; }
    const [d, r] = await Promise.all([api<{details:Details|null;tags:Tag[];comments:unknown[];aiSuggestion:AISuggestion|null}>(`/api/v1/files/${id}/document`), api<Review[]>(`/api/v1/files/${id}/reviews`)]);
    setDetails(d.details ?? {documentTypeId:null,documentNumber:null,documentStatus:'draft',validUntil:null,metadata:{}});
    setTagIds(d.tags.map(x=>x.id)); setReviews(r); setComments(d.comments as {id:string;authorId:string;body:string;createdAt:number}[]); setAiSuggestion(d.aiSuggestion??null);
    setSelectedType(d.details?.documentTypeId ?? '');
    if (d.details?.documentTypeId) setDefinitions(await api<Definition[]>(`/api/v1/document-types/${d.details.documentTypeId}/metadata-definitions`));
    else setDefinitions([]);
  };
  useEffect(() => {
    void Promise.all([loadCatalog(), loadInbox(), api<UserChoice[]>(canManage?'/api/v1/users?limit=100':'/api/v1/document-reviewers').then(setUsers),
      canManage ? api<OrgUnitChoice[]>('/api/v1/org-units').then(setOrgUnits) : Promise.resolve(),
      canManage ? api<{fileId:string;name:string;validUntil:number}[]>('/api/v1/document-expiry?days=90').then(setExpiry) : Promise.resolve(), api<SavedSearch[]>('/api/v1/saved-searches').then(setSavedSearches)])
      .catch(e=>setError(e instanceof Error?e.message:'خطا در دریافت اطلاعات'));
  }, [canManage]);
  useEffect(() => { if (selectedFile) void loadFile(selectedFile).catch(e=>setError(e instanceof Error?e.message:'خطا')); }, [selectedFile]);
  useEffect(() => { if(!searchType){setSearchDefinitions([]);setSearchMetadataKey('');return;} void api<Definition[]>(`/api/v1/document-types/${searchType}/metadata-definitions`).then(setSearchDefinitions).catch(e=>setError(e instanceof Error?e.message:'دریافت فیلدهای جست‌وجو ناموفق بود')); }, [searchType]);

  const saveDetails = async () => {
    if (!selectedFile || !details) return;
    setBusy(true);setError('');setNotice('');
    try {
      await api(`/api/v1/files/${selectedFile}/document`,{method:'PUT',body:JSON.stringify({...details,documentTypeId:selectedType||null,validUntil:details.validUntil?new Date(details.validUntil).toISOString():null})});
      await api(`/api/v1/files/${selectedFile}/document/tags`,{method:'PUT',body:JSON.stringify({tagIds})});
      setNotice('اطلاعات سند ذخیره شد.');
    } catch(e){setError(e instanceof Error?e.message:'ذخیره ناموفق بود');} finally{setBusy(false);}
  };
  const createType = async (e:React.FormEvent) => {
    e.preventDefault();setBusy(true);setError('');
    try{await api('/api/v1/document-types',{method:'POST',body:JSON.stringify({name:typeName,code:typeCode,requiresReview:true,numberingPrefix:typeCode.toUpperCase()+'-',numberingWidth:6})});setTypeName('');setTypeCode('');await loadCatalog();setNotice('نوع سند ایجاد شد.');}
    catch(e){setError(e instanceof Error?e.message:'ایجاد ناموفق بود');}finally{setBusy(false);}
  };
  const updateType = async (e:React.FormEvent) => {
    e.preventDefault();if(!manageTypeId)return;
    try{await api(`/api/v1/document-types/${manageTypeId}`,{method:'PATCH',body:JSON.stringify({name:manageTypeName,numberingPrefix:manageTypePrefix,numberingWidth:Number(manageTypeWidth),requiresReview:manageTypeRequiresReview,defaultValidityDays:manageTypeValidity===''?null:Number(manageTypeValidity)})});await loadCatalog();setNotice('تنظیمات نوع سند ذخیره شد.');}
    catch(e){setError(e instanceof Error?e.message:'ویرایش نوع سند ناموفق بود');}
  };
  const selectManageType = (id:string) => {setManageTypeId(id);const t=types.find(x=>x.id===id);if(!t)return;setManageTypeName(t.name);setManageTypePrefix(t.numberingPrefix);setManageTypeWidth(String(t.numberingWidth));setManageTypeRequiresReview(t.requiresReview);setManageTypeValidity(t.defaultValidityDays===null?'':String(t.defaultValidityDays));};
  const createTag = async (e:React.FormEvent) => {
    e.preventDefault();try{await api('/api/v1/document-tags',{method:'POST',body:JSON.stringify({name:tagName})});setTagName('');await loadCatalog();setNotice('برچسب ایجاد شد.');}catch(e){setError(e instanceof Error?e.message:'خطا');}
  };
  const createDefinition = async (e:React.FormEvent) => {
    e.preventDefault();if(!selectedType)return;
    try{await api(`/api/v1/document-types/${selectedType}/metadata-definitions`,{method:'PUT',body:JSON.stringify({fieldKey,label:fieldLabel,valueType:fieldType,options:['select','multi_select'].includes(fieldType)?fieldOptions.split(',').map(x=>x.trim()).filter(Boolean):[],isRequired:fieldRequired,isSearchable:fieldSearchable})});setFieldKey('');setFieldLabel('');setFieldOptions('');setFieldType('text');setFieldRequired(false);setFieldSearchable(true);setDefinitions(await api<Definition[]>(`/api/v1/document-types/${selectedType}/metadata-definitions`));setNotice('فیلد متادیتا اضافه شد.');}
    catch(e){setError(e instanceof Error?e.message:'خطا');}
  };
  const assignNumber = async () => {
    if(!selectedFile||!selectedType)return;
    try{const x=await api<{documentNumber:string}>(`/api/v1/files/${selectedFile}/document/number`,{method:'POST',body:JSON.stringify({documentTypeId:selectedType})});setDetails(d=>d?{...d,documentTypeId:selectedType,documentNumber:x.documentNumber}:d);setNotice('شماره سند تخصیص یافت.');}
    catch(e){setError(e instanceof Error?e.message:'تخصیص شماره ناموفق بود');}
  };
  const submitReview = async () => {
    if(!selectedFile||reviewSteps.some(step=>!step.some(Boolean)))return;
    try{await api(`/api/v1/files/${selectedFile}/reviews`,{method:'POST',body:JSON.stringify({steps:reviewSteps.map(step=>step.filter(Boolean)),dueAt:dueAt?new Date(dueAt).toISOString():undefined,comment})});setComment('');setReviewSteps([['']]);setNotice('سند برای بررسی ارسال شد.');await loadFile(selectedFile);}
    catch(e){setError(e instanceof Error?e.message:'ارسال برای بررسی ناموفق بود');}
  };
  const decide = async (reviewId:string,decision:'approved'|'rejected') => {
    try{await api(`/api/v1/reviews/${reviewId}/decision`,{method:'POST',body:JSON.stringify({decision,comment})});setComment('');await loadFile(selectedFile);setNotice(decision==='approved'?'مرحله تأیید شد.':'سند رد شد.');}
    catch(e){setError(e instanceof Error?e.message:'ثبت تصمیم ناموفق بود');}
  };
  const addComment = async () => {
    if(!selectedFile||!newComment.trim())return;
    try{await api(`/api/v1/files/${selectedFile}/document/comments`,{method:'POST',body:JSON.stringify({body:newComment})});setNewComment('');const document=await api<{comments:{id:string;authorId:string;body:string;createdAt:number}[]}>(`/api/v1/files/${selectedFile}/document`);setComments(document.comments);setNotice('نظر ثبت شد.');}
    catch(e){setError(e instanceof Error?e.message:'ثبت نظر ناموفق بود');}
  };
  const runSearch = async (q=query, saved?:Record<string,unknown>) => {
    if(q.trim().length<2){setError('برای جست‌وجو حداقل دو نویسه وارد کنید.');return;}
    try{const params=new URLSearchParams({q:q.trim(),limit:'50'});const typeId=String(saved?.typeId??searchType);const status=String(saved?.status??searchStatus);const tagId=String(saved?.tagId??searchTag);const ownerId=String(saved?.ownerId??searchOwner);const orgUnitId=String(saved?.orgUnitId??searchOrgUnit);const from=String(saved?.from??searchFrom);const to=String(saved?.to??searchTo);const metadataKey=String(saved?.metadataKey??searchMetadataKey);const metadataValue=String(saved?.metadataValue??searchMetadataValue);if(typeId)params.set('typeId',typeId);if(status)params.set('status',status);if(tagId)params.set('tagId',tagId);if(ownerId)params.set('ownerId',ownerId);if(orgUnitId)params.set('orgUnitId',orgUnitId);if(from)params.set('from',from.includes('T')?from:new Date(from+'T00:00:00').toISOString());if(to)params.set('to',to.includes('T')?to:new Date(to+'T23:59:59').toISOString());if(metadataKey&&metadataValue){params.set('metadataKey',metadataKey);params.set('metadataValue',metadataValue);}setSearchResults(await api<SearchResult[]>(`/api/v1/search/documents?${params}`));}
    catch(e){setError(e instanceof Error?e.message:'جست‌وجو ناموفق بود');}
  };
  const saveCurrentSearch = async () => {
    const name=window.prompt('نام جست‌وجوی ذخیره‌شده:');if(!name?.trim()||query.trim().length<2)return;
    try{await api('/api/v1/saved-searches',{method:'POST',body:JSON.stringify({name,querySpec:{q:query.trim(),...(searchType?{typeId:searchType}:{}),...(searchStatus?{status:searchStatus}:{}),...(searchTag?{tagId:searchTag}:{}),...(searchOwner?{ownerId:searchOwner}:{}),...(searchOrgUnit?{orgUnitId:searchOrgUnit}:{}),...(searchFrom?{from:searchFrom}:{}),...(searchTo?{to:searchTo}:{}),...(searchMetadataKey?{metadataKey:searchMetadataKey}:{}),...(searchMetadataValue?{metadataValue:searchMetadataValue}:{})},isShared:canManage})});setSavedSearches(await api<SavedSearch[]>('/api/v1/saved-searches'));setNotice('جست‌وجو ذخیره شد.');}
    catch(e){setError(e instanceof Error?e.message:'ذخیره جست‌وجو ناموفق بود');}
  };
  const applySavedSearch = (s:SavedSearch) => {const q=String(s.querySpec.q??'');setQuery(q);setSearchType(String(s.querySpec.typeId??''));setSearchStatus(String(s.querySpec.status??''));setSearchMetadataKey(String(s.querySpec.metadataKey??''));setSearchMetadataValue(String(s.querySpec.metadataValue??''));setSearchTag(String(s.querySpec.tagId??''));setSearchOwner(String(s.querySpec.ownerId??''));setSearchOrgUnit(String(s.querySpec.orgUnitId??''));setSearchFrom(String(s.querySpec.from??''));setSearchTo(String(s.querySpec.to??''));void runSearch(q,s.querySpec);};

  return <section className="panel document-management-panel">
    <div className="panel-head"><div><h3>مدیریت اسناد</h3><div className="muted">نوع سند، متادیتا، برچسب، شماره‌گذاری و گردش بررسی</div></div><button className="btn" onClick={()=>void loadCatalog()}>بروزرسانی</button></div>
    {error&&<div className="notice error">{error}</div>}{notice&&<div className="notice success">{notice}</div>}
    {inbox.length>0&&<div style={{padding:16,borderBottom:'1px solid var(--line)'}}><strong>کارتابل بررسی اسناد</strong><label className="field">توضیح تصمیم<input className="input" value={inboxComment} onChange={e=>setInboxComment(e.target.value)} placeholder="توضیح اختیاری برای تأیید یا رد" /></label>
      {inbox.map(r=><div key={r.review.id} className="upload-row"><div><strong>{r.fileName}</strong><div className="muted">نسخه {r.review.versionId} · مرحله {r.review.currentStep} · {r.review.status}</div></div>
        <div className="actions"><button className="btn small" onClick={()=>void api<{url:string}>('/api/v1/versions/'+r.review.versionId+'/preview-url',{method:'POST'}).then(x=>window.open(x.url,'_blank','noopener,noreferrer')).catch(e=>setError(e instanceof Error?e.message:'پیش‌نمایش ناموفق بود'))}>پیش‌نمایش نسخه بررسی‌شده</button><button className="btn small primary" onClick={()=>void api('/api/v1/reviews/'+r.review.id+'/decision',{method:'POST',body:JSON.stringify({decision:'approved',comment:inboxComment})}).then(loadInbox).then(()=>{setInboxComment('');setNotice('مرحله تأیید شد.');}).catch(e=>setError(e instanceof Error?e.message:'خطا'))}>تأیید</button>
        <button className="btn small danger" onClick={()=>void api('/api/v1/reviews/'+r.review.id+'/decision',{method:'POST',body:JSON.stringify({decision:'rejected',comment:inboxComment})}).then(loadInbox).then(()=>{setInboxComment('');setNotice('سند رد شد.');}).catch(e=>setError(e instanceof Error?e.message:'خطا'))}>رد</button></div></div>)}
    </div>}
    {canManage&&<div className="form-grid" style={{padding:16,borderBottom:'1px solid var(--line)'}}>
      <form onSubmit={createType} className="panel" style={{padding:12,margin:0}}><strong>تعریف نوع سند</strong><label className="field">نام<input className="input" value={typeName} onChange={e=>setTypeName(e.target.value)} required /></label><label className="field">کد انگلیسی<input className="input" value={typeCode} onChange={e=>setTypeCode(e.target.value)} pattern="[a-zA-Z0-9_-]{2,40}" required /></label><button className="btn primary" disabled={busy}>ایجاد نوع سند</button></form>
      <form onSubmit={updateType} className="panel" style={{padding:12,margin:0}}><strong>ویرایش یا غیرفعال‌سازی نوع سند</strong><select className="input" value={manageTypeId} onChange={e=>selectManageType(e.target.value)}><option value="">انتخاب نوع سند</option>{types.map(t=><option key={t.id} value={t.id}>{t.name} · {t.code}</option>)}</select>{manageTypeId&&<><label className="field">نام<input className="input" value={manageTypeName} onChange={e=>setManageTypeName(e.target.value)} required /></label><label className="field">پیشوند شماره‌گذاری<input className="input" value={manageTypePrefix} onChange={e=>setManageTypePrefix(e.target.value)} /></label><label className="field">تعداد رقم<input className="input" type="number" min="1" max="18" value={manageTypeWidth} onChange={e=>setManageTypeWidth(e.target.value)} /></label><label className="field">اعتبار پیش‌فرض (روز)<input className="input" type="number" min="1" max="36500" value={manageTypeValidity} onChange={e=>setManageTypeValidity(e.target.value)} placeholder="بدون اعتبار پیش‌فرض" /></label><label><input type="checkbox" checked={manageTypeRequiresReview} onChange={e=>setManageTypeRequiresReview(e.target.checked)} />نیازمند گردش تأیید</label><button className="btn" type="submit">ذخیره تنظیمات</button><button className="btn danger" type="button" onClick={()=>void api(`/api/v1/document-types/${manageTypeId}`,{method:'PATCH',body:JSON.stringify({isActive:false})}).then(loadCatalog).then(()=>{setManageTypeId('');setNotice('نوع سند غیرفعال شد.');}).catch(e=>setError(e instanceof Error?e.message:'غیرفعال‌سازی ناموفق بود'))}>غیرفعال‌سازی</button></>}</form>
      <form onSubmit={createTag} className="panel" style={{padding:12,margin:0}}><strong>تعریف برچسب</strong><label className="field">نام برچسب<input className="input" value={tagName} onChange={e=>setTagName(e.target.value)} required /></label><button className="btn" disabled={busy}>افزودن برچسب</button></form>
    </div>}
    <div style={{padding:16}}>
      <div className="panel" style={{padding:12,marginBottom:14}}>
        <strong>جست‌وجوی پیشرفته اسناد</strong>
        <div className="toolbar" style={{marginTop:10}}>
          <input className="input" placeholder="عبارت داخل نام، متادیتا یا متن استخراج‌شده…" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>e.key==='Enter'&&void runSearch()} />
          <button className="btn primary" onClick={()=>void runSearch()}>جست‌وجو</button>
          <button className="btn" onClick={()=>void saveCurrentSearch()}>ذخیره جست‌وجو</button>
        </div>
        <div className="toolbar" style={{marginTop:10}}>
          <select className="input" value={searchType} onChange={e=>setSearchType(e.target.value)}><option value="">همه انواع سند</option>{types.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <select className="input" value={searchStatus} onChange={e=>setSearchStatus(e.target.value)}><option value="">همه وضعیت‌ها</option><option value="draft">پیش‌نویس</option><option value="in_review">در حال بررسی</option><option value="approved">تأییدشده</option><option value="rejected">ردشده</option><option value="expired">منقضی</option><option value="archived">بایگانی</option></select>
          <select className="input" value={searchMetadataKey} onChange={e=>setSearchMetadataKey(e.target.value)}><option value="">بدون فیلتر متادیتا</option>{searchDefinitions.filter(d=>d.isSearchable!==false).map(d=><option key={d.id} value={d.fieldKey}>{d.label}</option>)}</select>
          <input className="input" placeholder="مقدار متادیتا" value={searchMetadataValue} onChange={e=>setSearchMetadataValue(e.target.value)} />
          <select className="input" value={searchTag} onChange={e=>setSearchTag(e.target.value)}><option value="">همه برچسب‌ها</option>{tags.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
          {canManage&&<select className="input" value={searchOrgUnit} onChange={e=>setSearchOrgUnit(e.target.value)}><option value="">همه واحدهای مجاز</option>{orgUnits.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select>}
          {canManage&&<select className="input" value={searchOwner} onChange={e=>setSearchOwner(e.target.value)}><option value="">همه مالکان مجاز</option>{users.map(u=><option key={u.id} value={u.id}>{u.firstName} {u.lastName} · {u.email}</option>)}</select>}
          <label className="field">از تاریخ<JalaliDatePicker value={searchFrom} onChange={setSearchFrom} /></label>
          <label className="field">تا تاریخ<JalaliDatePicker value={searchTo} onChange={setSearchTo} /></label>
        </div>
        {savedSearches.length>0&&<div className="toolbar" style={{marginTop:10}}>{savedSearches.map(s=><button key={s.id} className="btn small" onClick={()=>applySavedSearch(s)}>{s.name}{s.isShared?' · مشترک':''}</button>)}</div>}
        {searchResults.map(r=><div key={r.file.id} className="upload-row"><div><strong>{r.file.name}</strong><div className="muted">{r.documentTypeName??'بدون نوع'} · {r.documentNumber??'بدون شماره'} · {r.documentStatus}</div>{r.snippet&&<div className="muted">{r.snippet}</div>}<div className="muted">{r.tagNames.join('، ')}</div></div><button className="btn small" onClick={()=>setSelectedFile(r.file.id)}>مدیریت سند</button></div>)}
        {searchResults.length===0&&query.trim().length>=2&&<div className="muted">نتیجه‌ای برای عبارت جست‌وجو پیدا نشد یا متن سند هنوز نمایه نشده است.</div>}
      </div>
      <label className="field">انتخاب فایل از پوشه جاری<select className="input" value={selectedFile} onChange={e=>setSelectedFile(e.target.value)}><option value="">انتخاب سند</option>{files.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      {details&&<div className="panel" style={{padding:14,marginTop:14}}>
        <div className="form-grid">
          <label className="field">نوع سند<select className="input" value={selectedType} onChange={async e=>{const id=e.target.value;setSelectedType(id);const defs=id?await api<Definition[]>(`/api/v1/document-types/${id}/metadata-definitions`):[];setDefinitions(defs);setDetails(d=>d?{...d,metadata:Object.fromEntries(Object.entries(d.metadata).filter(([key])=>defs.some(x=>x.fieldKey===key)))}:d);}}><option value="">بدون نوع</option>{types.map(t=><option key={t.id} value={t.id}>{t.name} ({t.code})</option>)}</select></label>
          <label className="field">شماره سند<div className="toolbar"><input className="input" value={details.documentNumber??''} readOnly placeholder="شماره تخصیص نیافته" /><button className="btn small" type="button" onClick={()=>void assignNumber()} disabled={!selectedType||!!details.documentNumber}>تخصیص خودکار</button></div></label>
          <label className="field">اعتبار تا<JalaliDatePicker value={details.validUntil?new Date(details.validUntil).toISOString().slice(0,10):''} onChange={value=>setDetails(d=>d?{...d,validUntil:value?new Date(value+'T23:59:59Z').getTime():null}:d)} /></label>
          <label className="field">وضعیت<select className="input" value={details.documentStatus} disabled={details.documentStatus==='in_review'} onChange={e=>setDetails(d=>d?{...d,documentStatus:e.target.value}:d)}><option value="draft">پیش‌نویس</option><option value="approved">تأییدشده</option><option value="archived">بایگانی</option></select></label>
        </div>
        {definitions.map(d=>{const value=details.metadata[d.fieldKey];const setValue=(next:unknown)=>setDetails(x=>x?{...x,metadata:{...x.metadata,[d.fieldKey]:next}}:x);return <div key={d.id}><label className="field">{d.label}{d.valueType==='boolean'?<input type="checkbox" checked={value===true} onChange={e=>setValue(e.target.checked)} />:d.valueType==='select'?<select className="input" value={typeof value==='string'?value:''} onChange={e=>setValue(e.target.value||null)}><option value="">انتخاب کنید</option>{d.options.map(option=><option key={option} value={option}>{option}</option>)}</select>:d.valueType==='multi_select'?<select className="input" multiple value={Array.isArray(value)?value as string[]:[]} onChange={e=>setValue(Array.from(e.currentTarget.selectedOptions).map(option=>option.value))}>{d.options.map(option=><option key={option} value={option}>{option}</option>)}</select>:d.valueType==='date'?<JalaliDatePicker value={value==null?'':String(value).slice(0,10)} onChange={setValue} />:<input className="input" type={d.valueType==='number'?'number':'text'} value={value==null?'':String(value)} onChange={e=>setValue(d.valueType==='number'?(e.target.value===''?null:Number(e.target.value)):e.target.value)} />}</label>{canManage&&<button className="btn small" type="button" onClick={()=>{setFieldKey(d.fieldKey);setFieldLabel(d.label);setFieldType(d.valueType);setFieldOptions(d.options.join(', '));setFieldRequired(d.isRequired);setFieldSearchable(d.isSearchable!==false);}}>ویرایش تعریف فیلد</button>}</div>})}
        {aiSuggestion&&<div className="notice" style={{marginTop:12}}><strong>پیشنهاد هوشمند دسته‌بندی</strong><div>{types.find(t=>t.id===aiSuggestion.suggestedTypeId)?.name??aiSuggestion.suggestedTypeId} · اطمینان {Math.round(aiSuggestion.confidence*100)}٪</div><div className="muted">{aiSuggestion.explanation}</div>{canManage&&<button className="btn small" onClick={()=>void api('/api/v1/files/'+selectedFile+'/document/ai-suggestion/apply',{method:'POST'}).then(()=>loadFile(selectedFile)).then(()=>setNotice('پیشنهاد دسته‌بندی اعمال شد.')).catch(e=>setError(e instanceof Error?e.message:'اعمال پیشنهاد ناموفق بود'))}>پذیرش پیشنهاد</button>}</div>}
        {canManage&&selectedType&&<form onSubmit={createDefinition} className="toolbar" style={{marginTop:12}}><input className="input" placeholder="کلید فیلد (مثلاً contract_no)" value={fieldKey} onChange={e=>setFieldKey(e.target.value)} required /><input className="input" placeholder="عنوان فیلد" value={fieldLabel} onChange={e=>setFieldLabel(e.target.value)} required /><select className="input" value={fieldType} onChange={e=>setFieldType(e.target.value)}><option value="text">متن</option><option value="number">عدد</option><option value="date">تاریخ</option><option value="boolean">بله/خیر</option><option value="select">انتخابی</option><option value="multi_select">چندانتخابی</option></select>{['select','multi_select'].includes(fieldType)&&<input className="input" placeholder="گزینه‌ها با ویرگول جدا شوند" value={fieldOptions} onChange={e=>setFieldOptions(e.target.value)} required />}<label><input type="checkbox" checked={fieldRequired} onChange={e=>setFieldRequired(e.target.checked)} />الزامی</label><label><input type="checkbox" checked={fieldSearchable} onChange={e=>setFieldSearchable(e.target.checked)} />قابل جست‌وجو</label><button className="btn small">افزودن فیلد متادیتا</button></form>}
        <div className="field"><strong>برچسب‌ها</strong><div className="toolbar">{tags.map(t=><div key={t.id}><label><input type="checkbox" checked={tagIds.includes(t.id)} onChange={e=>setTagIds(old=>e.target.checked?[...old,t.id]:old.filter(x=>x!==t.id))}/>{t.name}</label>{canManage&&<button className="btn small" type="button" onClick={()=>{const name=window.prompt('نام جدید برچسب',t.name);if(!name?.trim())return;void api('/api/v1/document-tags/'+t.id,{method:'PUT',body:JSON.stringify({name})}).then(loadCatalog).then(()=>setNotice('برچسب ویرایش شد.')).catch(e=>setError(e instanceof Error?e.message:'ویرایش برچسب ناموفق بود'));}}>ویرایش</button>}</div>)}</div></div>
        <button className="btn primary" disabled={busy} onClick={()=>void saveDetails()}>ذخیره مشخصات سند</button>
        <div className="divider" />
        <h4>گردش تأیید</h4>
        <div className="form-grid">
          <div className="field"><strong>مراحل بررسی</strong>{reviewSteps.map((step,index)=><div className="toolbar" key={index}><label className="field">مرحله {index+1}<select className="input" value={step[0]??''} onChange={e=>setReviewSteps(old=>old.map((x,i)=>i===index?[e.target.value]:x))}><option value="">انتخاب بررسی‌کننده</option>{users.map(u=><option key={u.id} value={u.id}>{u.firstName} {u.lastName} · {u.email}</option>)}</select></label>{reviewSteps.length>1&&<button className="btn small" type="button" onClick={()=>setReviewSteps(old=>old.filter((_,i)=>i!==index))}>حذف مرحله</button>}</div>)}<button className="btn small" type="button" disabled={reviewSteps.length>=10} onClick={()=>setReviewSteps(old=>[...old,['']])}>افزودن مرحله بعدی</button></div>
          <div className="field"><label>مهلت بررسی</label><div className="jalali-datetime"><JalaliDatePicker value={dueAt.slice(0,10)} onChange={value=>setDueAt(value?`${value}T${dueAt.slice(11,16)||'09:00'}:00`:'')} /><input className="input" type="time" aria-label="ساعت مهلت بررسی" disabled={!dueAt.slice(0,10)} value={dueAt.slice(11,16)} onChange={e=>setDueAt(`${dueAt.slice(0,10)}T${e.target.value}:00`)} /></div></div>
        </div>
        <label className="field">توضیح ارسال<input className="input" value={comment} onChange={e=>setComment(e.target.value)} /></label>
        <button className="btn" disabled={reviewSteps.some(step=>!step.some(Boolean))} onClick={()=>void submitReview()}>ارسال برای بررسی</button>
        {reviews.map(r=><div key={r.review.id} className="notice" style={{marginTop:10}}><strong>درخواست {r.review.status} · مرحله {r.review.currentStep}</strong><div className="muted">نسخه ثابت: {r.review.versionId}</div><div className="muted">{r.steps.map(s=>`مرحله ${s.stepNo}: ${s.reviewerId} (${s.decision})`).join('، ')}</div>{r.events.map((event,index)=><div key={index} className="muted">{event.action}: {event.comment??''}</div>)}{r.steps.some(s=>s.reviewerId===actorId&&s.stepNo===r.review.currentStep&&s.decision==='pending')&&r.review.status==='pending'&&<div className="actions"><button className="btn small primary" onClick={()=>void decide(r.review.id,'approved')}>تأیید</button><button className="btn small danger" onClick={()=>void decide(r.review.id,'rejected')}>رد</button></div>}{canManage&&r.review.status==='pending'&&<div className="actions"><select className="input" value={reviewer} onChange={e=>setReviewer(e.target.value)}><option value="">انتخاب مدیر/بررسی‌کننده جدید</option>{users.map(u=><option key={u.id} value={u.id}>{u.firstName} {u.lastName} · {u.email}</option>)}</select><button className="btn small" disabled={!reviewer} onClick={()=>void api('/api/v1/reviews/'+r.review.id+'/reassign',{method:'POST',body:JSON.stringify({stepNo:r.review.currentStep,reviewerId:reviewer,comment:'ارجاع برای بررسی مجدد'})}).then(()=>{setNotice('بررسی‌کننده تغییر کرد.');return loadFile(selectedFile);}).catch(e=>setError(e instanceof Error?e.message:'خطا'))}>ارجاع به مدیر</button></div>}</div>)}
        <h4 style={{marginTop:16}}>سوابق نظرها</h4>
        {comments.map(x=><div key={x.id} className="upload-row"><div><strong>{x.authorId}</strong><div>{x.body}</div><div className="muted">{new Intl.DateTimeFormat('fa-IR',{dateStyle:'medium',timeStyle:'short'}).format(x.createdAt)}</div></div></div>)}
        <h4 style={{marginTop:16}}>ثبت نظر</h4><div className="toolbar"><input className="input" value={newComment} onChange={e=>setNewComment(e.target.value)} placeholder="نظر یا توضیح..." /><button className="btn small" onClick={()=>void addComment()}>ثبت نظر</button></div>
      </div>}
      {canManage&&<div className="panel" style={{padding:14,marginTop:14}}><strong>اسناد نزدیک به انقضا (۹۰ روز آینده)</strong>{expiry.map(x=><div key={x.fileId} className="upload-row"><span>{x.name}</span><span>{new Intl.DateTimeFormat('fa-IR').format(x.validUntil)}</span></div>)}{!expiry.length&&<div className="muted">سند نزدیک به انقضایی یافت نشد.</div>}</div>}
    </div>
  </section>;
}
