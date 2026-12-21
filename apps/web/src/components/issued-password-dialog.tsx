'use client';
import { useLocale } from '@/components/locale-provider';
import { translate } from '@/lib/i18n';


import { useState } from 'react';

export type IssuedPassword = { title: string; rows: { label: string; password: string }[] };

// Shows temporary passwords once. Replaces window.alert: the text can be selected or copied, a CSV can be saved,
// and the warning stays on screen until the manager closes the dialog.
export function IssuedPasswordDialog({ data, onClose }: { data: IssuedPassword; onClose: () => void }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [copied, setCopied] = useState(false);
  const plain = data.rows.map((r) => `${r.label}\t${r.password}`).join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plain);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const saveCsv = () => {
    const csv = 'email,temporary_password\n' + data.rows.map((r) => `${r.label},${r.password}`).join('\n') + '\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'temporary-passwords.csv';
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="issued-title">
        <div className="modal-head">
          <h3 id="issued-title">{t(data.title)}</h3>
        </div>
        <div className="modal-body">
          <div className="notice error">{t("این گذرواژه‌ها فقط همین یک بار نمایش داده می‌شوند. قبل از بستن پنجره، آن‌ها را ذخیره یا منتقل کنید. کاربر باید در اولین ورود گذرواژه را تغییر دهد.")}</div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>{t("کاربر")}</th><th>{t("گذرواژه موقت")}</th></tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.label}>
                    <td dir="ltr">{r.label}</td>
                    <td><span className="temp" dir="ltr">{r.password}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="modal-actions">
            <button className="btn" onClick={() => void copy()}>{t(copied ? 'کپی شد' : 'کپی')}</button>
            <button className="btn" onClick={saveCsv}>{t("ذخیره CSV")}</button>
            <button className="btn primary" onClick={onClose}>{t("متوجه شدم، بستن")}</button>
          </div>
        </div>
      </section>
    </div>
  );
}
