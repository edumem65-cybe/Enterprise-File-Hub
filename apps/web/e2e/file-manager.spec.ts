import { test, expect } from '@playwright/test';

const json = (value: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });

async function openMobileNavigation(page: import('@playwright/test').Page) {
  const isMobileLayout = await page.evaluate(() => window.matchMedia('(max-width: 820px)').matches);
  if (isMobileLayout) await page.getByRole('button', { name: 'جمع یا باز کردن نوار کناری' }).click();
}

async function openFileVersions(page: import('@playwright/test').Page, fileName: string) {
  await page.getByRole('button', { name: `عملیات ${fileName}` }).click();
  await page.getByRole('menuitem', { name: 'نسخه‌ها' }).click();
}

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
  await expect(page.getByRole('heading', { name: 'فایل‌های من' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'پوشه‌ی جدید' })).toBeVisible();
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
  await openMobileNavigation(page);
  await expect(page.getByRole('link', { name: 'کاربران' })).toBeVisible();
});


test('administrator can permanently delete selected Trash items with an audit reason', async ({ page }) => {
  let meReads = 0;
  let trashPurged = false;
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
  await page.route('**/api/v1/trash', (route) => route.fulfill(json(trashPurged ? [] : [{ fileId: 'trash-file-1', name: 'old-report.pdf', sizeBytes: '123', trashedAt: 1_700_000_000_000, ownerId: 'admin-1' }])));
  await page.route('**/api/v1/trash/purge-batch', async (route) => {
    const body = route.request().postDataJSON() as { fileIds: string[]; reason: string };
    expect(body.fileIds).toEqual(['trash-file-1']);
    expect(body.reason).toBe('approved bulk cleanup');
    trashPurged = true;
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
  await openMobileNavigation(page);
  const menu = page.getByRole('button', { name: 'باز کردن منو' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('link', { name: 'سطل زباله' }).click();
  await page.getByRole('checkbox', { name: 'انتخاب old-report.pdf' }).check();
  await page.getByRole('button', { name: 'حذف دائمی انتخاب‌ها' }).click();
  await expect(page.getByText('سطل زباله خالی است')).toBeVisible();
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
  await openFileVersions(page, 'report.pdf');
  await page.getByRole('checkbox', { name: 'انتخاب نسخه ۱' }).check();
  await page.getByRole('checkbox', { name: 'انتخاب نسخه ۲' }).check();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /دریافت گروهی/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('file-versions.zip');
});


test('user can remove eligible historical versions while retaining the current version', async ({ page }) => {
  let meReads = 0;
  let versionsPurged = false;
  await page.route('**/api/v1/auth/me', (route) => {
    meReads++;
    if (meReads === 1) return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'unauthorized' }) });
    return route.fulfill(json({ user: { id: 'user-1', role: 'user', email: 'person@example.test', firstName: 'Ava', lastName: 'Example', status: 'active', quotaBytes: '1048576', maxFiles: 100, mustChangePassword: false }, usage: { usedBytes: '10', reservedBytes: '0', fileCount: 1, reservedFiles: 0 }, csrfToken: 'test-csrf-token' }));
  });
  await page.route('**/api/v1/auth/login', (route) => route.fulfill(json({ user: { id: 'user-1', role: 'user', email: 'person@example.test', firstName: 'Ava', lastName: 'Example', status: 'active', quotaBytes: '1048576', maxFiles: 100, mustChangePassword: false }, usage: { usedBytes: '18', reservedBytes: '0', fileCount: 1, reservedFiles: 0 }, csrfToken: 'test-csrf-token' })));
  await page.route('**/api/v1/folders', (route) => route.fulfill(json({ folder: null, breadcrumb: [], folders: [], files: [{ id: 'file-1', name: 'report.pdf', folderId: 'root', sizeBytes: '10', scanState: 'clean', versionCount: 2, currentVersionId: 'version-2', updatedAt: 1_700_000_000_000 }] })));
  await page.route('**/api/v1/files/file-1/versions', (route) => route.fulfill(json(versionsPurged ? [
    { id: 'version-2', versionNo: 2, sizeBytes: '10', scanState: 'clean', createdBy: 'user-1', current: true, createdAt: 1_700_000_000_000 },
  ] : [
    { id: 'version-1', versionNo: 1, sizeBytes: '8', scanState: 'clean', createdBy: 'user-1', current: false, createdAt: 1_699_000_000_000 },
    { id: 'version-2', versionNo: 2, sizeBytes: '10', scanState: 'clean', createdBy: 'user-1', current: true, createdAt: 1_700_000_000_000 },
  ])));
  await page.route('**/api/v1/files/file-1/versions/purge-batch', async (route) => {
    const body = route.request().postDataJSON() as { versionIds: string[]; reason: string };
    expect(body.versionIds).toEqual(['version-1']);
    expect(body.reason).toBe('approved old version cleanup');
    versionsPurged = true;
    await route.fulfill(json({ purged: ['version-1'], failed: [] }));
  });
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/');
  await page.getByLabel('ایمیل سازمانی').fill('person@example.test');
  await page.getByLabel('گذرواژه').fill('a-strong-test-password');
  await page.getByRole('button', { name: 'ورود امن' }).click();
  await openFileVersions(page, 'report.pdf');
  await page.getByRole('checkbox', { name: 'انتخاب نسخه ۱' }).check();
  await page.getByLabel('دلیل حذف نسخه‌های تاریخی').fill('approved old version cleanup');
  await page.getByRole('button', { name: 'حذف نسخه‌های انتخاب‌شده' }).click();
  await expect(page.getByRole('checkbox', { name: 'انتخاب نسخه ۱' })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'انتخاب نسخه ۲' })).toBeVisible();
});


test('real @real: PostgreSQL, filesystem storage and background scanner work through the browser', async ({ page }) => {
  test.setTimeout(90_000);
  test.skip(process.env.REAL_E2E !== 'true', 'Runs only in the real-stack CI job.');
  await page.goto('/');
  await page.getByLabel('ایمیل سازمانی').fill('e2e-admin@example.test');
  await page.getByLabel('گذرواژه').fill('Real-E2E-Password-2026!');
  await page.getByRole('button', { name: 'ورود امن' }).click();
  await expect(page.getByRole('heading', { name: 'فایل‌های من' })).toBeVisible();

  const eicar = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
  await page.getByLabel('انتخاب فایل').setInputFiles([
    { name: 'real-e2e.txt', mimeType: 'text/plain', buffer: Buffer.from('Persisted through PostgreSQL and filesystem storage.') },
    { name: 'eicar-test.txt', mimeType: 'text/plain', buffer: Buffer.from(eicar) },
  ]);

  await expect.poll(async () => page.evaluate(async () => {
    const root = await fetch('/api/v1/folders').then((r) => r.json());
    const folder = root.folders?.find((item: { name: string }) => item.name === 'بارگذاری‌ها');
    if (!folder) return 'folder-pending';
    const browse = await fetch('/api/v1/folders/' + folder.id).then((r) => r.json());
    const clean = browse.files?.find((item: { name: string }) => item.name === 'real-e2e.txt');
    const quarantine = await fetch('/api/v1/quarantine').then((r) => r.json());
    const infected = Array.isArray(quarantine) && quarantine.some((item: { fileName: string }) => item.fileName === 'eicar-test.txt');
    return (clean?.scanState ?? 'clean-pending') + ':' + String(infected);
  }), { timeout: 45_000, intervals: [500, 1000, 2000] }).toBe('clean:true');

  await page.reload();
  await page.getByRole('button', { name: 'بارگذاری‌ها', exact: true }).click();
  await expect(page.getByText('real-e2e.txt', { exact: true })).toBeVisible();
  await expect(page.getByText('eicar-test.txt', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'نسخه‌ها' }).click();
  await expect(page.getByText('نسخه 1', { exact: true })).toBeVisible();
});
