'use client';

import { useState, type FormEvent } from 'react';
import { api, ApiError, json } from '@/lib/api';
import { Dialog } from '@/components/ui-primitives';
import { PasswordInput } from '@/components/password-input';

// Change the signed-in user's own password. Same endpoint and rules as before: the current password is required,
// the new one must be at least 12 characters, and the server ends the other sessions.

export function ChangePasswordDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      await api('/api/v1/auth/change-password', {
        method: 'POST',
        body: json({ currentPassword: data.get('currentPassword'), newPassword: data.get('newPassword') }),
      });
      onChanged();
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'تغییر گذرواژه انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <Dialog title="تغییر گذرواژه" onClose={onClose}>
        <form className="modal-body" onSubmit={submit}>
          {error && <div className="notice error">{error}</div>}
          <label className="field">گذرواژه فعلی<PasswordInput name="currentPassword" required /></label>
          <label className="field" style={{ marginTop: 12 }}>گذرواژه جدید (حداقل ۱۲ نویسه)<PasswordInput name="newPassword" minLength={12} required /></label>
          <div className="modal-actions"><button className="btn primary" disabled={busy}>ذخیره گذرواژه جدید</button><button type="button" className="btn" onClick={onClose}>انصراف</button></div>
        </form>
      </Dialog>
    </div>
  );
}
