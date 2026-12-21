import { test, expect } from '@playwright/test';

const json = (value: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });

test('login page switches locale before authentication and reports rejected credentials', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'unauthorized' }) }));
  await page.route('**/api/v1/auth/login', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'invalid_credentials' }) }));
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'ورود به حساب کاربری' })).toBeVisible();
  await page.getByRole('button', { name: 'Change language' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  await page.getByLabel('Work email').fill('person@example.test');
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await expect(page.getByText('Incorrect email or password.')).toBeVisible();
});

test('authenticated user reaches the empty file workspace', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'unauthorized' }) }));
  await page.route('**/api/v1/auth/login', (route) => route.fulfill(json({
    user: { id: 'user-1', role: 'user', email: 'person@example.test', firstName: 'Ava', lastName: 'Example', status: 'active', quotaBytes: '1048576', maxFiles: 100, mustChangePassword: false },
    usage: { usedBytes: '0', reservedBytes: '0', fileCount: 0, reservedFiles: 0 }, csrfToken: 'test-csrf-token',
  })));
  await page.route('**/api/v1/folders', (route) => route.fulfill(json({ folder: null, breadcrumb: [], folders: [], files: [] })));
  await page.goto('/');
  await page.getByLabel('ایمیل سازمانی').fill('person@example.test');
  await page.getByLabel('گذرواژه').fill('a-strong-test-password');
  await page.getByRole('button', { name: 'ورود امن' }).click();
  await expect(page.getByRole('heading', { name: 'مدیریت فایل‌ها' })).toBeVisible();
  await expect(page.getByText('فایل‌ها و پوشه‌های فضای کاری خود را مدیریت کنید.')).toBeVisible();
});


test('administrator role exposes user administration navigation', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'unauthorized' }) }));
  await page.route('**/api/v1/auth/login', (route) => route.fulfill(json({
    user: { id: 'admin-1', role: 'super_admin', email: 'admin@example.test', firstName: 'Alex', lastName: 'Admin', status: 'active', quotaBytes: '1048576', maxFiles: 100, mustChangePassword: false },
    usage: { usedBytes: '0', reservedBytes: '0', fileCount: 0, reservedFiles: 0 }, csrfToken: 'test-csrf-token',
  })));
  await page.route('**/api/v1/folders', (route) => route.fulfill(json({ folder: null, breadcrumb: [], folders: [], files: [] })));
  await page.goto('/');
  await page.getByLabel('ایمیل سازمانی').fill('admin@example.test');
  await page.getByLabel('گذرواژه').fill('a-strong-test-password');
  await page.getByRole('button', { name: 'ورود امن' }).click();
  await expect(page.getByRole('button', { name: 'مدیریت کاربران' })).toBeVisible();
});


test('administrator can permanently delete selected Trash items with an audit reason', async ({ page }) => {
  let meReads = 0;
  let trashReads = 0;
  await page.route('**/api/v1/auth/me', (route) => {
    meReads++;
    if (meReads === 1) return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'unauthorized' }) });
    return route.fulfill(json({
      user: { id: 'admin-1', role: 'super_admin', email: 'admin@example.test', firstName: 'Alex', lastName: 'Admin', status: 'active', quotaBytes: '1048576', maxFiles: 100, mustChangePassword: false },
      usage: { usedBytes: '0', reservedBytes: '0', fileCount: 0, reservedFiles: 0 }, csrfToken: 'test-csrf-token',
    }));
  });
  await page.route('**/api/v1/auth/login', (route) => route.fulfill(json({
    user: { id: 'admin-1', role: 'super_admin', email: 'admin@example.test', firstName: 'Alex', lastName: 'Admin', status: 'active', quotaBytes: '1048576', maxFiles: 100, mustChangePassword: false },
    usage: { usedBytes: '0', reservedBytes: '0', fileCount: 0, reservedFiles: 0 }, csrfToken: 'test-csrf-token',
  })));
  await page.route('**/api/v1/folders', (route) => route.fulfill(json({ folder: null, breadcrumb: [], folders: [], files: [] })));
  await page.route('**/api/v1/trash', (route) => {
    trashReads++;
    return route.fulfill(json(trashReads === 1 ? [{ fileId: 'trash-file-1', name: 'old-report.pdf', sizeBytes: '123', trashedAt: 1_700_000_000_000, ownerId: 'admin-1' }] : []));
  });
  await page.route('**/api/v1/trash/purge-batch', async (route) => {
    const body = route.request().postDataJSON() as { fileIds: string[]; reason: string };
    expect(body.fileIds).toEqual(['trash-file-1']);
    expect(body.reason).toBe('approved bulk cleanup');
    await route.fulfill(json({ purged: ['trash-file-1'], failed: [] }));
  });
  page.on('dialog', async (dialog) => {
    if (dialog.type() === 'prompt') await dialog.accept('approved bulk cleanup');
    else await dialog.accept();
  });
  await page.goto('/');
  await page.getByLabel('ایمیل سازمانی').fill('admin@example.test');
  await page.getByLabel('گذرواژه').fill('a-strong-test-password');
  await page.getByRole('button', { name: 'ورود امن' }).click();
  await page.getByRole('button', { name: 'سطل زباله' }).click();
  await page.getByRole('checkbox', { name: 'انتخاب old-report.pdf' }).check();
  await page.getByRole('button', { name: /حذف دائمی انتخاب‌شده‌ها/ }).click();
  await expect(page.getByText('سطل زباله خالی است.')).toBeVisible();
});


test('user can download selected historical versions as one ZIP', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'unauthorized' }) }));
  await page.route('**/api/v1/auth/login', (route) => route.fulfill(json({
    user: { id: 'user-1', role: 'user', email: 'person@example.test', firstName: 'Ava', lastName: 'Example', status: 'active', quotaBytes: '1048576', maxFiles: 100, mustChangePassword: false },
    usage: { usedBytes: '10', reservedBytes: '0', fileCount: 1, reservedFiles: 0 }, csrfToken: 'test-csrf-token',
  })));
  await page.route('**/api/v1/folders', (route) => route.fulfill(json({
    folder: null, breadcrumb: [], folders: [], files: [{ id: 'file-1', name: 'report.pdf', folderId: 'root', sizeBytes: '10', scanState: 'clean', versionCount: 2, currentVersionId: 'version-2', updatedAt: 1_700_000_000_000 }],
  })));
  await page.route('**/api/v1/files/file-1/versions', (route) => route.fulfill(json([
    { id: 'version-1', versionNo: 1, sizeBytes: '8', scanState: 'clean', createdBy: 'user-1', current: false, createdAt: 1_699_000_000_000 },
    { id: 'version-2', versionNo: 2, sizeBytes: '10', scanState: 'clean', createdBy: 'user-1', current: true, createdAt: 1_700_000_000_000 },
  ])));
  await page.route('**/files-versions-zip*', (route) => route.fulfill({ status: 200, headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="file-versions.zip"' }, body: 'zip-placeholder' }));
  await page.goto('/');
  await page.getByLabel('ایمیل سازمانی').fill('person@example.test');
  await page.getByLabel('گذرواژه').fill('a-strong-test-password');
  await page.getByRole('button', { name: 'ورود امن' }).click();
  await page.getByRole('button', { name: 'نسخه‌ها' }).click();
  await page.getByRole('checkbox', { name: 'انتخاب نسخه 1' }).check();
  await page.getByRole('checkbox', { name: 'انتخاب نسخه 2' }).check();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /دریافت گروهی نسخه‌های انتخاب‌شده/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('file-versions.zip');
});


test('user can permanently delete selected historical versions with an audit reason', async ({ page }) => {
  let versionReads = 0;
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'unauthorized' }) }));
  await page.route('**/api/v1/auth/login', (route) => route.fulfill(json({
    user: { id: 'user-1', role: 'user', email: 'person@example.test', firstName: 'Ava', lastName: 'Example', status: 'active', quotaBytes: '1048576', maxFiles: 100, mustChangePassword: false },
    usage: { usedBytes: '10', reservedBytes: '0', fileCount: 1, reservedFiles: 0 }, csrfToken: 'test-csrf-token',
  })));
  await page.route('**/api/v1/folders', (route) => route.fulfill(json({ folder: null, breadcrumb: [], folders: [], files: [{ id: 'file-1', name: 'report.pdf', folderId: 'root', sizeBytes: '10', scanState: 'clean', versionCount: 2, currentVersionId: 'version-2', updatedAt: 1_700_000_000_000 }] })));
  await page.route('**/api/v1/files/file-1/versions', (route) => {
    versionReads++;
    return route.fulfill(json(versionReads === 1 ? [
      { id: 'version-1', versionNo: 1, sizeBytes: '8', scanState: 'clean', createdBy: 'user-1', current: false, createdAt: 1_699_000_000_000 },
      { id: 'version-2', versionNo: 2, sizeBytes: '10', scanState: 'clean', createdBy: 'user-1', current: true, createdAt: 1_700_000_000_000 },
    ] : [
      { id: 'version-2', versionNo: 2, sizeBytes: '10', scanState: 'clean', createdBy: 'user-1', current: true, createdAt: 1_700_000_000_000 },
    ]));
  });
  await page.route('**/api/v1/files/file-1/versions/purge-batch', async (route) => {
    const body = route.request().postDataJSON() as { versionIds: string[]; reason: string };
    expect(body.versionIds).toEqual(['version-1']);
    expect(body.reason).toBe('approved old version cleanup');
    await route.fulfill(json({ purged: ['version-1'], failed: [] }));
  });
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/');
  await page.getByLabel('ایمیل سازمانی').fill('person@example.test');
  await page.getByLabel('گذرواژه').fill('a-strong-test-password');
  await page.getByRole('button', { name: 'ورود امن' }).click();
  await page.getByRole('button', { name: 'نسخه‌ها' }).click();
  await page.getByRole('checkbox', { name: 'انتخاب نسخه 1' }).check();
  await page.getByLabel('دلیل حذف دائمی نسخه‌های انتخاب‌شده').fill('approved old version cleanup');
  await page.getByRole('button', { name: 'حذف دائمی نسخه‌های انتخاب‌شده' }).click();
  await expect(page.getByRole('checkbox', { name: 'انتخاب نسخه 1' })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'انتخاب نسخه 2' })).toBeVisible();
});


test('user can remove an eligible historical version while preserving the current version', async ({ page }) => {
  let meReads = 0;
  let versionReads = 0;
  await page.route('**/api/v1/auth/me', (route) => {
    meReads++;
    if (meReads === 1) return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'unauthorized' }) });
    return route.fulfill(json({ user: { id: 'user-1', role: 'user', email: 'person@example.test', firstName: 'Ava', lastName: 'Example', status: 'active', quotaBytes: '1048576', maxFiles: 100, mustChangePassword: false }, usage: { usedBytes: '10', reservedBytes: '0', fileCount: 1, reservedFiles: 0 }, csrfToken: 'test-csrf-token' }));
  });
  await page.route('**/api/v1/auth/login', (route) => route.fulfill(json({ user: { id: 'user-1', role: 'user', email: 'person@example.test', firstName: 'Ava', lastName: 'Example', status: 'active', quotaBytes: '1048576', maxFiles: 100, mustChangePassword: false }, usage: { usedBytes: '18', reservedBytes: '0', fileCount: 1, reservedFiles: 0 }, csrfToken: 'test-csrf-token' })));
  await page.route('**/api/v1/folders', (route) => route.fulfill(json({ folder: null, breadcrumb: [], folders: [], files: [{ id: 'file-1', name: 'report.pdf', folderId: 'root', sizeBytes: '10', scanState: 'clean', versionCount: 2, currentVersionId: 'version-2', updatedAt: 1_700_000_000_000 }] })));
  await page.route('**/api/v1/files/file-1/versions', (route) => {
    versionReads++;
    return route.fulfill(json(versionReads === 1 ? [
      { id: 'version-1', versionNo: 1, sizeBytes: '8', scanState: 'clean', createdBy: 'user-1', current: false, createdAt: 1_699_000_000_000 },
      { id: 'version-2', versionNo: 2, sizeBytes: '10', scanState: 'clean', createdBy: 'user-1', current: true, createdAt: 1_700_000_000_000 },
    ] : [
      { id: 'version-2', versionNo: 2, sizeBytes: '10', scanState: 'clean', createdBy: 'user-1', current: true, createdAt: 1_700_000_000_000 },
    ]));
  });
  await page.route('**/api/v1/files/file-1/versions/purge-batch', async (route) => {
    const body = route.request().postDataJSON() as { versionIds: string[]; reason: string };
    expect(body.versionIds).toEqual(['version-1']);
    expect(body.reason).toBe('approved old version cleanup');
    await route.fulfill(json({ purged: ['version-1'], failed: [] }));
  });
  await page.goto('/');
  await page.getByLabel('ایمیل سازمانی').fill('person@example.test');
  await page.getByLabel('گذرواژه').fill('a-strong-test-password');
  await page.getByRole('button', { name: 'ورود امن' }).click();
  await page.getByRole('button', { name: 'نسخه‌ها' }).click();
  await page.getByRole('checkbox', { name: 'انتخاب نسخه 1' }).check();
  await page.getByLabel('دلیل حذف دائمی نسخه‌های انتخاب‌شده').fill('approved old version cleanup');
  await page.getByRole('button', { name: 'حذف دائمی نسخه‌های انتخاب‌شده' }).click();
  await expect(page.getByRole('checkbox', { name: 'انتخاب نسخه 1' })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'انتخاب نسخه 2' })).toBeVisible();
});
