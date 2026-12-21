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
